'use strict';

// A real run of Daemonix without a log function: Daemonix logs through its own, which writes
// only the lines of level error, each to the error stream as one JSON object. The primary
// process and the worker log their start at level info: none of it may be written. The line
// of an uncaught exception must be there, although the process exits right after it is
// logged.
//
//   node test/real/own-log.js <folder of the built daemonix package>
//
// Nothing but Daemonix writes to the error stream. Once the worker runs the app, the primary
// process prints one line of JSON to its output stream,
//
//   {"workers": <number that run the app>}
//
// and throws.

const cluster = require('cluster');
const path = require('path');

const { Daemonix } = require(path.resolve(process.argv[2]));

const HANG_GUARD_MS = 60000;

class App {
  init(done) {
    done();
  }

  dinit(done) {
    done();
  }
}

function throwOnceTheWorkerRuns() {
  cluster.on('message', (worker, message) => {
    // Daemonix sends its own message over this channel too. An app acts only on its own.
    if (message !== 'ready') {
      return;
    }
    console.log(JSON.stringify({ workers: 1 }));
    setImmediate(() => {
      throw new Error('thrown by the test');
    });
  });
  // Only ends a primary process that hangs, so a failed run leaves no process behind.
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), HANG_GUARD_MS).unref();
}

if (cluster.isPrimary) {
  throwOnceTheWorkerRuns();
}

const daemonix = new Daemonix(new App(), { workers: { count: 1 } });

daemonix
  .run()
  .then(type => {
    // In a worker run() reports once app.init() has finished and Daemonix has logged that,
    // so every line the worker would write is written before the primary process is told.
    if (type === daemonix.CONSTANTS.PROCESS_TYPES.WORKER) {
      process.send('ready');
    }
  })
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
