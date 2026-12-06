'use strict';

// A real run of an app that breaks the contract: its init() calls done('0'). Daemonix logs
// what the app did, with a stack trace that leads to the line of the app that called done,
// and the worker exits at once with code 1.
//
//   node test/real/contract-broken.js <folder of the built daemonix package>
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

class App {
  init(done) {
    done('0');
  }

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

new Daemonix(new App(), { workers: { count: 1 } }).run().catch(error => {
  console.error(error);
  process.exit(1);
});
