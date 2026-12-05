'use strict';

// A real run of stop() and waitForShutdown() in the primary process: the code that waits
// for them must run before the process exits.
//
//   node test/real/wait.js <folder of the built daemonix package>
//
// Once the worker runs the app, the primary process calls stop(). It prints one line of
// JSON when the process exits,
//
//   {"reported": [<each of "stop" and "waitForShutdown" that reported before the exit>], "exit": <exit code>}

const cluster = require('cluster');
const path = require('path');

const { Daemonix } = require(path.resolve(process.argv[2]));

class App {
  init(done) {
    process.send('ready');
    done();
  }

  dinit(done) {
    done();
  }
}

function log(level, message, meta) {
  if (level !== 'info') {
    console.error(level, message, meta || '');
  }
}

const daemonix = new Daemonix(new App(), { log, workers: { count: 1 } });

function watch() {
  const reported = [];
  daemonix.waitForShutdown().then(() => reported.push('waitForShutdown'));
  cluster.on('message', (worker, message) => {
    // Daemonix sends its own message over this channel too. An app acts only on its own.
    if (message !== 'ready') {
      return;
    }
    daemonix.stop().then(() => reported.push('stop'));
  });
  process.on('exit', code => {
    console.log(
      JSON.stringify({
        reported: reported.toSorted((a, b) => a.localeCompare(b)),
        exit: code,
      }),
    );
  });
}

daemonix
  .run()
  .then(type => {
    if (type === daemonix.CONSTANTS.PROCESS_TYPES.PRIMARY) {
      watch();
    }
  })
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
