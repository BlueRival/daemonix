'use strict';

// A real run of an uncaught exception in the primary process: Daemonix logs it, stops the
// workers with SIGTERM, so each one stops its app, and then ends the primary process with
// exit code 1. It starts no new primary process.
//
//   node test/real/uncaught.js <folder of the built daemonix package> <notes file>
//
// The notes file must not exist. Once both workers run the app, the primary process
// creates the notes file, prints one line of JSON,
//
//   {"workers": <number that run the app>}
//
// and throws. After that line, each worker prints {"stopped": "worker"} when its app is
// stopped. Nothing more may be printed: a primary process that finds the notes file was
// started after the first one, and prints {"started": "a second primary process"}.
//
// The workers write to the output of the primary process, so the one who reads that output
// reaches its end only when the primary process and every worker have exited. Each line is
// written at once, so none is lost when its process exits.

const cluster = require('cluster');
const fs = require('fs');
const path = require('path');

const [packageFolder, notesFile] = process.argv.slice(2);
const { Daemonix } = require(path.resolve(packageFolder));

const WORKERS = 2;
const HANG_GUARD_MS = 60000;

class App {
  init(done) {
    process.send('ready');
    done();
  }

  dinit(done) {
    fs.writeSync(1, `${JSON.stringify({ stopped: 'worker' })}\n`);
    done();
  }
}

function log(level, message, meta) {
  if (level !== 'info') {
    console.error(level, message, meta || '');
  }
}

function throwOnceWorkersRun() {
  let ready = 0;
  cluster.on('message', (worker, message) => {
    // Daemonix sends its own message over this channel too. An app acts only on its own.
    if (message !== 'ready') {
      return;
    }
    ready += 1;
    if (ready !== WORKERS) {
      return;
    }
    fs.writeFileSync(notesFile, 'the first primary process threw\n');
    fs.writeSync(1, `${JSON.stringify({ workers: ready })}\n`);
    setImmediate(() => {
      throw new Error('thrown by the test');
    });
  });
}

function watchPrimary() {
  if (fs.existsSync(notesFile)) {
    console.log(JSON.stringify({ started: 'a second primary process' }));
    process.exit(0);
  }
  throwOnceWorkersRun();
  // Only ends a primary process that hangs, so a failed run leaves no process behind.
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), HANG_GUARD_MS).unref();
}

if (cluster.isPrimary) {
  watchPrimary();
}

new Daemonix(new App(), { log, workers: { count: WORKERS } })
  .run()
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
