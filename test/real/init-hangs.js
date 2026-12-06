'use strict';

// A real run of an app whose init() never finishes, in one of two ways:
//
//   waits   init() is given done and never calls it. The event loop of the worker runs on.
//   blocks  init() never returns, so the event loop of the worker never runs again. No
//           timer inside the worker can end it, which is why the primary process holds
//           the time limit of init().
//
// In both, the primary process kills the worker with SIGKILL when workers.initTimeout is up.
//
//   node test/real/init-hangs.js <folder of the built daemonix package> waits|blocks
//
// Daemonix is given no log function, so it writes each line to the error stream as one JSON
// object. When the first worker has exited, the primary process prints one line of JSON,
//
//   {"workerExitCode": <its exit code, or null>, "workerSignal": <the signal that ended it, or null>}
//
// and shuts down the way a service manager would, with SIGTERM.

const cluster = require('cluster');
const path = require('path');

const { Daemonix } = require(path.resolve(process.argv[2]));
const how = process.argv[3];

const HANG_GUARD_MS = 60000;
const INIT_TIMEOUT_MS = 100;

class App {
  init() {
    if (how === 'blocks') {
      for (;;) {
        // Never returns, and never lets the event loop run.
      }
    }
  }

  dinit(done) {
    done();
  }
}

function watchFirstWorker() {
  cluster.once('exit', (worker, code, signal) => {
    console.log(JSON.stringify({ workerExitCode: code, workerSignal: signal }));
    process.kill(process.pid, 'SIGTERM');
  });
  // Only ends a primary process that hangs, so a failed run leaves no process behind.
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), HANG_GUARD_MS).unref();
}

if (cluster.isPrimary) {
  if (how !== 'waits' && how !== 'blocks') {
    console.error(`expected waits or blocks, got ${String(how)}`);
    process.exit(2);
  }
  watchFirstWorker();
}

const workers = { count: 1, initTimeout: INIT_TIMEOUT_MS };

new Daemonix(new App(), { workers }).run().catch(error => {
  console.error(error);
  process.exit(1);
});
