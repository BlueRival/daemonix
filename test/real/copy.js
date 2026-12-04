'use strict';

// A real run of what Daemonix does after an uncaught exception in the primary process: it
// stops the workers, and then starts a new primary process with the same command line.
//
//   node --max-old-space-size=300 test/real/copy.js <folder of the built daemonix package> <notes file>
//
// The notes file must not exist. The first primary process creates it once its workers
// run the app, and then throws. Each of its workers adds a line when Daemonix stops its
// app. The new primary process finds the notes file, and once its own workers run the app
// it prints one line of JSON,
//
//   {"newPrimary": true, "nodeOptions": [<the Node.js options it was started with>],
//    "arguments": [<the arguments it was started with>], "workers": <number that run the app>,
//    "stoppedBefore": <workers of the first primary whose app was stopped before this process started>}
//
// and shuts down the way a service manager would, with SIGTERM.

const cluster = require('cluster');
const fs = require('fs');
const path = require('path');

const [packageFolder, notesFile] = process.argv.slice(2);
const { Daemonix } = require(path.resolve(packageFolder));

const WORKERS = 2;
const HANG_GUARD_MS = 60000;
const STOPPED = 'worker stopped';

class App {
  init(done) {
    process.send('ready');
    done();
  }

  dinit(done) {
    fs.appendFileSync(notesFile, `${STOPPED}\n`);
    done();
  }
}

function log(level, message, meta) {
  if (level !== 'info') {
    console.error(level, message, meta || '');
  }
}

// What the first primary process and its workers wrote, or null in the first primary.
function notesOfFirstPrimary() {
  return fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8') : null;
}

function report(notes) {
  console.log(
    JSON.stringify({
      newPrimary: true,
      nodeOptions: process.execArgv,
      arguments: process.argv.slice(2),
      workers: WORKERS,
      stoppedBefore: notes.split('\n').filter(line => line === STOPPED).length,
    }),
  );
  process.kill(process.pid, 'SIGTERM');
}

function watchWorkers() {
  const notes = notesOfFirstPrimary();
  let ready = 0;
  cluster.on('message', () => {
    ready += 1;
    if (ready !== WORKERS) {
      return;
    }
    if (notes === null) {
      fs.writeFileSync(notesFile, 'the first primary threw\n');
      setImmediate(() => {
        throw new Error('thrown by the test');
      });
      return;
    }
    report(notes);
  });
  // Only ends a primary process that hangs, so a failed run leaves no process behind.
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), HANG_GUARD_MS).unref();
}

if (cluster.isPrimary) {
  watchWorkers();
}

new Daemonix(new App(), { log, workers: { count: WORKERS } })
  .run()
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
