'use strict';

// A real run of what Daemonix does when a worker cannot be started: the primary process
// keeps running, logs the error, and tries again after workers.restartTimeout.
//
//   node test/real/start-fails.js <folder of the built daemonix package>
//
// The cluster is first set to start each worker in a folder that does not exist, and no
// process can be started there. After the second start that failed, the setting is put
// right, so the next try starts a worker. Once that worker runs the app, the primary
// process prints one line of JSON,
//
//   {"failedStarts": <starts that failed>, "workers": <number that run the app>}
//
// and shuts down the way a service manager would, with SIGTERM.

const cluster = require('cluster');
const path = require('path');

const { Daemonix } = require(path.resolve(process.argv[2]));

const FAILED_STARTS = 2;
const HANG_GUARD_MS = 60000;
const MISSING_FOLDER = path.join(__dirname, 'no-such-folder');
const START_FAILED = /^a worker could not be started, trying again in 0ms: /;

class App {
  init(done) {
    process.send('ready');
    done();
  }

  dinit(done) {
    done();
  }
}

const seen = { failedStarts: 0, workers: 0 };

function log(level, message, meta) {
  if (START_FAILED.test(message)) {
    seen.failedStarts += 1;
    if (seen.failedStarts === FAILED_STARTS) {
      cluster.setupPrimary({ cwd: process.cwd() });
    }
    return;
  }
  if (level !== 'info') {
    console.error(level, message, meta || '');
  }
  // After an uncaught exception Daemonix starts a new primary process. Here that one would
  // fail the same way, and so would each one after it. This exit ends that at the first.
  if (message.startsWith('UNCAUGHT EXCEPTION')) {
    process.exit(1);
  }
}

function watchWorkers() {
  cluster.setupPrimary({ cwd: MISSING_FOLDER });
  cluster.on('message', () => {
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

new Daemonix(new App(), { log, workers: { count: 1, restartTimeout: 0 } })
  .run()
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
