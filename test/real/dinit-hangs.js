'use strict';

// A real run of an uncaught exception in the primary process while the app of its worker
// cannot stop: app.dinit() blocks the event loop of the worker, so the worker cannot end
// itself either. When workers.shutdownTimeout is up, the primary process must kill the
// worker, and then exit with code 1. The operating system does not end the children of a
// process that exits, so without the kill the worker would be left running.
//
//   node test/real/dinit-hangs.js <folder of the built daemonix package>
//
// Once the worker runs the app, the primary process prints one line of JSON,
//
//   {"workers": 1}
//
// and throws. Nothing more may be printed: a worker that is not killed finishes app.dinit()
// after DINIT_BLOCKS_MS and prints {"stopped": "worker"}.
//
// The worker writes to the output of the primary process, so the one who reads that output
// reaches its end only when the worker has exited too.

const cluster = require('cluster');
const fs = require('fs');
const path = require('path');

const { Daemonix } = require(path.resolve(process.argv[2]));

const SHUTDOWN_TIMEOUT_MS = 1000;
// Long past the shutdown timeout. It also bounds a failed run, so it leaves no process behind.
const DINIT_BLOCKS_MS = 20000;

class App {
  init(done) {
    process.send('ready');
    done();
  }

  dinit(done) {
    // Blocks the event loop, so the shutdown timeout of the worker itself cannot fire.
    const end = Date.now() + DINIT_BLOCKS_MS;
    while (Date.now() < end) {
      // Nothing: the worker is stuck.
    }
    fs.writeSync(1, `${JSON.stringify({ stopped: 'worker' })}\n`);
    done();
  }
}

function log(level, message, meta) {
  if (level !== 'info') {
    console.error(level, message, meta || '');
  }
}

function throwOnceWorkerRuns() {
  cluster.on('message', (worker, message) => {
    // Daemonix sends its own message over this channel too. An app acts only on its own.
    if (message !== 'ready') {
      return;
    }
    fs.writeSync(1, `${JSON.stringify({ workers: 1 })}\n`);
    setImmediate(() => {
      throw new Error('thrown by the test');
    });
  });
}

if (cluster.isPrimary) {
  throwOnceWorkerRuns();
}

new Daemonix(new App(), {
  log,
  workers: { count: 1, shutdownTimeout: SHUTDOWN_TIMEOUT_MS },
})
  .run()
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
