'use strict';

// A real run of an app that the runtime stops: `docker stop`, or a deleted pod. The runtime
// sends SIGTERM to the primary process, which is PID 1 of the container, and SIGKILL when its
// grace period is up.
//
//   node test/real/stopped.js <folder of the built daemonix package> finishes|hangs
//
// finishes: app.dinit() takes DINIT_MS, well within the grace period of the run. Every worker
//           must stop its app, and the primary process must exit with code 0.
// hangs:    app.dinit() never finishes. Only the runtime ends it, at the end of its grace
//           period, because workers.shutdownTimeout is longer than any run.
//
// Once both workers run the app, the primary process prints one line of JSON,
//
//   {"workers": 2}
//
// which tells the one who runs it that the app may be stopped now. Each worker then prints
// {"dinit": "started"} when app.dinit() starts, and {"stopped": "worker"} when it finishes.
// Every log line goes to the error stream, and starts with its level, so a line on the
// output always starts with {.

const cluster = require('cluster');
const fs = require('fs');
const path = require('path');

const [packageFolder, mode] = process.argv.slice(2);
const { Daemonix } = require(path.resolve(packageFolder));

const WORKERS = 2;
const DINIT_MS = 1000;
// Longer than any run, so only the runtime ends an app.dinit() that hangs.
const SHUTDOWN_TIMEOUT_MS = 600000;
// Ends a run that nothing stops, so it leaves no container behind. PID 1 of a container
// ignores a signal it does not handle, also one it sends itself, so it exits instead.
const HANG_GUARD_MS = 60000;

function print(line) {
  fs.writeSync(1, `${JSON.stringify(line)}\n`);
}

class App {
  init(done) {
    process.send('ready');
    done();
  }

  dinit(done) {
    print({ dinit: 'started' });
    if (mode === 'hangs') {
      return;
    }
    setTimeout(() => {
      print({ stopped: 'worker' });
      done();
    }, DINIT_MS);
  }
}

function log(level, message) {
  fs.writeSync(2, `${level} ${message}\n`);
}

function reportOnceWorkersRun() {
  let ready = 0;
  cluster.on('message', (worker, message) => {
    // Daemonix sends its own message over this channel too. An app acts only on its own.
    if (message !== 'ready') {
      return;
    }
    ready += 1;
    if (ready === WORKERS) {
      print({ workers: ready });
    }
  });
}

if (cluster.isPrimary) {
  reportOnceWorkersRun();
  setTimeout(() => process.exit(2), HANG_GUARD_MS).unref();
}

new Daemonix(new App(), {
  log,
  workers: { count: WORKERS, shutdownTimeout: SHUTDOWN_TIMEOUT_MS },
})
  .run()
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
