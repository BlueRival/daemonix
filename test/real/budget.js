'use strict';

// A real run that measures what Daemonix itself costs. The app does nothing in app.init()
// and app.dinit(), so every millisecond and byte measured here is Daemonix and Node.js.
//
//   node test/real/budget.js <folder of the built daemonix package>
//
// With two workers, the primary process measures:
//
//   readyMs:        from run() until both workers have finished app.init();
//   restartMs:      from the exit of a worker it kills until the start of the next, which
//                   Daemonix waits workers.restartTimeout for, 1000 ms by default;
//   rssMiB:         its own resident memory once the workers run;
//   idleCpuPercent: the CPU it uses, in percent of one core, while nothing happens for
//                   IDLE_MS;
//   stopMs:         from the SIGTERM it sends itself until its exit.
//
// It prints them as one line of JSON as it exits. Every log line goes to the error stream.

const cluster = require('cluster');
const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');

const [packageFolder] = process.argv.slice(2);
const { Daemonix } = require(path.resolve(packageFolder));

const WORKERS = 2;
// Long enough to hold a memory profile from each worker, which they send every 2 seconds.
const IDLE_MS = 5000;
// Ends a run that nothing stops.
const HANG_GUARD_MS = 60000;
const MIB = 1024 * 1024;
const PERCENT = 100;
const MICROSECONDS_PER_MS = 1000;
// The message the README gives: the worker has finished app.init().
const INIT_FINISHED = JSON.stringify({ daemonix: 'app.init() finished' });

class App {
  init(done) {
    done();
  }

  dinit(done) {
    done();
  }
}

function log(level, message) {
  fs.writeSync(2, `${level} ${message}\n`);
}

const daemonix = new Daemonix(new App(), {
  log,
  workers: { count: WORKERS },
});

function round(value) {
  return Math.round(value * 10) / 10;
}

// The CPU this process uses while nothing happens, in percent of one core.
function measureIdle(then) {
  const startCpu = process.cpuUsage();
  const start = performance.now();
  setTimeout(() => {
    const used = process.cpuUsage(startCpu);
    const elapsedMs = performance.now() - start;
    const cpuMs = (used.user + used.system) / MICROSECONDS_PER_MS;
    then((cpuMs / elapsedMs) * PERCENT);
  }, IDLE_MS);
}

function runPrimary() {
  const measured = {};
  const started = performance.now();
  let ready = 0;
  let killedExit = -1;
  let stopAsked = -1;

  cluster.on('exit', () => {
    if (killedExit < 0 && stopAsked < 0) {
      killedExit = performance.now();
    }
  });
  cluster.on('fork', () => {
    if (killedExit >= 0 && !('restartMs' in measured)) {
      measured.restartMs = round(performance.now() - killedExit);
    }
  });
  cluster.on('message', (worker, message) => {
    if (JSON.stringify(message) !== INIT_FINISHED) {
      return;
    }
    ready += 1;
    if (ready === WORKERS) {
      measured.readyMs = round(performance.now() - started);
      measured.rssMiB = round(process.memoryUsage().rss / MIB);
      measureIdle(idle => {
        measured.idleCpuPercent = round(idle);
        worker.process.kill('SIGKILL');
      });
    } else if (ready === WORKERS + 1) {
      stopAsked = performance.now();
      process.kill(process.pid, 'SIGTERM');
    }
  });
  process.on('exit', () => {
    measured.stopMs = round(performance.now() - stopAsked);
    fs.writeSync(1, `${JSON.stringify(measured)}\n`);
  });
  setTimeout(() => process.exit(2), HANG_GUARD_MS).unref();
}

if (cluster.isPrimary) {
  runPrimary();
}

daemonix.run().catch(error => {
  console.error(error);
  process.exit(1);
});
