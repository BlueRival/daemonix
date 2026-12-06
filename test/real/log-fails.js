'use strict';

// A real run of what Daemonix does when the log function fails: it keeps running, and
// writes the failure and the line that was not logged to its error stream.
//
//   node test/real/log-fails.js <folder of the built daemonix package>
//
// The log function fails on every line. In the primary process it throws. In the worker it
// returns a promise that fails, as an async function does. Once the worker runs the app,
// the primary process prints one line of JSON,
//
//   {"workers": <number that run the app>}
//
// and shuts down the way a service manager would, with SIGTERM.

const cluster = require('cluster');
const path = require('path');

const { Daemonix } = require(path.resolve(process.argv[2]));

const HANG_GUARD_MS = 60000;

class App {
  init(done) {
    process.send('ready');
    done();
  }

  dinit(done) {
    done();
  }
}

function logThatThrows() {
  throw new Error('the log of the primary process is broken');
}

async function logThatFailsLater() {
  throw new Error('the log of the worker is broken');
}

const seen = { workers: 0 };

function watchWorkers() {
  cluster.on('message', (worker, message) => {
    // Daemonix sends its own message over this channel too. An app acts only on its own.
    if (message !== 'ready') {
      return;
    }
    seen.workers += 1;
    console.log(JSON.stringify(seen));
    process.kill(process.pid, 'SIGTERM');
  });
  // Only ends a primary process that hangs, so a failed run leaves no process behind.
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), HANG_GUARD_MS).unref();
}

if (cluster.isPrimary) {
  watchWorkers();
}

new Daemonix(new App(), {
  log: cluster.isPrimary ? logThatThrows : logThatFailsLater,
  workers: { count: 1 },
})
  .run()
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
