'use strict';

// A real run of a worker whose app cannot stop: app.dinit() blocks the event loop of the
// worker, so no timer of the worker can fire. The operating system does not end the children
// of a process that exits, so something else must kill the worker. In both modes it ends
// well before app.dinit() would finish.
//
//   node test/real/dinit-hangs.js <folder of the built daemonix package> throws|killed
//
// throws: the primary process throws. When workers.shutdownTimeout is up, it must kill the
//         worker, log that it did, and exit with code 1.
// killed: the primary process kills itself with SIGKILL. The worker stops its app, and
//         must kill itself from another thread 1 second after workers.shutdownTimeout.
//
// Once the worker runs the app, the primary process prints one line of JSON,
//
//   {"workers": 1}
//
// and throws, or kills itself. Nothing more may be printed: a worker that is not killed
// finishes app.dinit() after DINIT_BLOCKS_MS and prints {"stopped": "worker"}. Every log line
// goes to the error stream, so the run can show who killed the worker.
//
// The worker writes to the output of the primary process, so the one who reads that output
// reaches its end only when the worker has exited too.

const cluster = require('cluster');
const fs = require('fs');
const path = require('path');

const [packageFolder, mode] = process.argv.slice(2);
const { Daemonix } = require(path.resolve(packageFolder));

const SHUTDOWN_TIMEOUT_MS = 1000;
// Long past the shutdown timeout. It also bounds a failed run, so it leaves no process behind.
const DINIT_BLOCKS_MS = 20000;

class App {
  init(done) {
    process.send('ready');
    done();
  }

  dinit(done) {
    // Blocks the event loop, so no timer of the worker can fire.
    const end = Date.now() + DINIT_BLOCKS_MS;
    while (Date.now() < end) {
      // Nothing: the worker is stuck.
    }
    fs.writeSync(1, `${JSON.stringify({ stopped: 'worker' })}\n`);
    done();
  }
}

function log(level, message) {
  fs.writeSync(2, `${level} ${message}\n`);
}

function failOnceWorkerRuns() {
  cluster.on('message', (worker, message) => {
    // Daemonix sends its own message over this channel too. An app acts only on its own.
    if (message !== 'ready') {
      return;
    }
    fs.writeSync(1, `${JSON.stringify({ workers: 1 })}\n`);
    if (mode === 'killed') {
      process.kill(process.pid, 'SIGKILL');
      return;
    }
    setImmediate(() => {
      throw new Error('thrown by the test');
    });
  });
}

if (cluster.isPrimary) {
  if (mode !== 'throws' && mode !== 'killed') {
    console.error('the mode must be throws or killed');
    process.exit(2);
  }
  failOnceWorkerRuns();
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
