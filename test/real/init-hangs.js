'use strict';

// A real run of an app whose init() never reports. When workers.initTimeout is up, the
// worker logs that init() did not finish and exits with code 1.
//
//   node test/real/init-hangs.js <folder of the built daemonix package>
//
// Daemonix is given no log function, so it writes each line to the error stream as one JSON
// object. When the first worker has exited, the primary process prints one line of JSON,
//
//   {"workerExitCode": <the exit code of that worker>}
//
// and shuts down the way a service manager would, with SIGTERM.

const cluster = require('cluster');
const path = require('path');

const { Daemonix } = require(path.resolve(process.argv[2]));

const HANG_GUARD_MS = 60000;
const INIT_TIMEOUT_MS = 100;

class App {
  // Is given done and never calls it.
  init() {}

  dinit(done) {
    done();
  }
}

function watchFirstWorker() {
  cluster.once('exit', (worker, code) => {
    console.log(JSON.stringify({ workerExitCode: code }));
    process.kill(process.pid, 'SIGTERM');
  });
  // Only ends a primary process that hangs, so a failed run leaves no process behind.
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), HANG_GUARD_MS).unref();
}

if (cluster.isPrimary) {
  watchFirstWorker();
}

const workers = { count: 1, initTimeout: INIT_TIMEOUT_MS };

new Daemonix(new App(), { workers }).run().catch(error => {
  console.error(error);
  process.exit(1);
});
