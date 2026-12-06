'use strict';

// A real run of an app whose heap grows after app.init() has finished, about 1 MiB a second,
// in a worker whose old space limit is small: --max-old-space-size=64. With
// workers.memory.restartAtPercent at 50, the primary process must start a replacement once
// the old space is projected to reach 32 MiB, then stop the worker with SIGTERM, so that its
// app.dinit() runs. The old space runs out at 64 MiB, so the run fails if the worker
// crashes or is killed instead.
//
//   node test/real/memory-grows.js <folder of the built daemonix package>
//
// Daemonix is given no log function, so it writes each line to the error stream as one JSON
// object. When the first worker has exited, the primary process prints one line of JSON,
//
//   {"workersStarted": <workers started by then>, "workerExitCode": <exit code of the first
//    worker, or null>, "workerSignal": <the signal that ended it, or null>}
//
// and shuts down the way a service manager would, with SIGTERM.

const cluster = require('cluster');
const path = require('path');

const { Daemonix } = require(path.resolve(process.argv[2]));

const HANG_GUARD_MS = 90000;
const GROW_EVERY_MS = 100;
// 13,000 numbers in an array of doubles: about 0.1 MiB, so about 1 MiB a second.
const NUMBERS_PER_STEP = 13000;

class App {
  init(done) {
    const kept = [];
    this.timer = setInterval(() => {
      kept.push(Array.from({ length: NUMBERS_PER_STEP }, () => Math.random()));
    }, GROW_EVERY_MS);
    done();
  }

  dinit(done) {
    clearInterval(this.timer);
    done();
  }
}

function watchFirstWorker() {
  let started = 0;
  cluster.on('fork', () => {
    started += 1;
  });
  cluster.once('exit', (worker, code, signal) => {
    console.log(
      JSON.stringify({
        workersStarted: started,
        workerExitCode: code,
        workerSignal: signal,
      }),
    );
    process.kill(process.pid, 'SIGTERM');
  });
  // Only ends a primary process that hangs, so a failed run leaves no process behind.
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), HANG_GUARD_MS).unref();
}

if (cluster.isPrimary) {
  // The workers get the small heap limit; the primary process keeps its own.
  cluster.setupPrimary({ execArgv: ['--max-old-space-size=64'] });
  watchFirstWorker();
}

// Daemonix's own log function writes only the lines of level error. This run is judged by
// its lines of level warning and info too, so it writes every line, in the form of
// Daemonix's own: one JSON object per line on the error stream.
function log(level, message, meta) {
  const pid = meta?.pid ?? process.pid;
  const stack = typeof meta === 'string' ? { stack: meta } : {};
  console.error(
    JSON.stringify({ source: 'daemonix', level, pid, message, ...stack }),
  );
}

const workers = { count: 1, memory: { restartAtPercent: 50 } };

new Daemonix(new App(), { log, workers }).run().catch(error => {
  console.error(error);
  process.exit(1);
});
