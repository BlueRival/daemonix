'use strict';

// A real run of a primary process that is killed with SIGKILL, as the kernel does when it
// runs out of memory: it can do nothing more. Node.js would end each worker at once; Daemonix
// keeps each one running until it has stopped its app.
//
//   node test/real/primary-killed.js <folder of the built daemonix package>
//
// Once both workers run the app, the primary process prints one line of JSON,
//
//   {"workers": <number that run the app>}
//
// and kills itself with SIGKILL. After that line, each worker prints {"stopped": "worker"}
// when its app is stopped.
//
// The workers write to the output of the primary process, so the one who reads that output
// reaches its end only when every worker has exited too. Each line is written at once, so
// none is lost when its process exits.

const cluster = require('cluster');
const fs = require('fs');
const path = require('path');

const { Daemonix } = require(path.resolve(process.argv[2]));

const WORKERS = 2;
const HANG_GUARD_MS = 60000;

class App {
  init(done) {
    process.send('ready');
    // Only ends a worker that hangs, so a failed run leaves no process behind.
    setTimeout(
      () => process.kill(process.pid, 'SIGKILL'),
      HANG_GUARD_MS,
    ).unref();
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

function killOnceWorkersRun() {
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
    fs.writeSync(1, `${JSON.stringify({ workers: ready })}\n`);
    process.kill(process.pid, 'SIGKILL');
  });
}

if (cluster.isPrimary) {
  killOnceWorkersRun();
}

new Daemonix(new App(), { log, workers: { count: WORKERS } })
  .run()
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
