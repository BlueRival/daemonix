'use strict';

// A real run of the signals a worker gets. One worker runs at a time:
//
//   worker 1 gets SIGTERM from outside Daemonix, as from `kill <pid>`;
//   worker 2 calls stop() itself;
//   worker 3 ends the run: the primary process prints the result and stops itself.
//
// Each worker sends itself SIGINT and every signal of IGNORED in app.init(), and again in
// app.dinit(), during its shutdown. A signal a process sends itself arrives before kill() returns, so a signal
// that is not ignored ends the worker by that signal, and the exits printed below show it.
//
//   node test/real/worker-signals.js <folder of the built daemonix package>
//
// The primary process prints one line of JSON, once worker 3 has finished app.init():
//
//   {"exits":[...],"waitedRestartTimeout":[true,true],"workers":3}
//
// exits: how workers 1 and 2 ended. waitedRestartTimeout: for workers 2 and 3, whether the
// primary process started it no sooner than workers.restartTimeout after the exit before it.
// Every log line goes to the error stream.

const cluster = require('cluster');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance } = require('perf_hooks');

const [packageFolder] = process.argv.slice(2);
const { Daemonix } = require(path.resolve(packageFolder));

const RESTART_MS = 500;
// A timer of Node.js can fire up to 1 ms before its time, because it rounds the time.
const TIMER_ROUNDING_MS = 1;
// Ends a run that nothing stops.
const HANG_GUARD_MS = 60000;
// The message the README gives: the worker has finished app.init().
const INIT_FINISHED = JSON.stringify({ daemonix: 'app.init() finished' });

function print(line) {
  fs.writeSync(1, `${JSON.stringify(line)}\n`);
}

function log(level, message) {
  fs.writeSync(2, `${level} ${message}\n`);
}

// The signals the README says a worker ignores: every signal whose default action ends a
// process, except SIGTERM and the ones Node.js reserves or uses itself. Each that this
// system has.
const IGNORED = [
  'SIGINT',
  'SIGHUP',
  'SIGQUIT',
  'SIGABRT',
  'SIGALRM',
  'SIGUSR2',
  'SIGVTALRM',
  'SIGXCPU',
  'SIGXFSZ',
  'SIGSYS',
  'SIGTRAP',
  'SIGIO',
  'SIGPWR',
  'SIGSTKFLT',
].filter(signal => signal in os.constants.signals);

function signalItself() {
  for (const signal of IGNORED) {
    process.kill(process.pid, signal);
  }
}

class App {
  init(done) {
    signalItself();
    done();
  }

  dinit(done) {
    signalItself();
    done();
  }
}

const daemonix = new Daemonix(new App(), {
  log,
  workers: { count: 1, restartTimeout: RESTART_MS },
});

function runPrimary() {
  const exits = [];
  const waited = [];
  // performance.now() of the last exit of a worker. Below 0: no worker has exited yet.
  let lastExit = -1;
  cluster.on('exit', (worker, code, signal) => {
    exits.push({ worker: worker.id, code, signal });
    lastExit = performance.now();
  });
  cluster.on('fork', () => {
    if (lastExit >= 0) {
      waited.push(
        performance.now() - lastExit >= RESTART_MS - TIMER_ROUNDING_MS,
      );
    }
  });
  cluster.on('message', (worker, message) => {
    if (JSON.stringify(message) !== INIT_FINISHED) {
      return;
    }
    if (worker.id === 1) {
      process.kill(worker.process.pid, 'SIGTERM');
    } else if (worker.id === 2) {
      worker.send('stop');
    } else {
      print({ exits, waitedRestartTimeout: waited, workers: worker.id });
      process.kill(process.pid, 'SIGTERM');
    }
  });
  setTimeout(() => process.exit(2), HANG_GUARD_MS).unref();
}

function runWorker() {
  process.on('message', message => {
    if (message === 'stop') {
      void daemonix.stop();
    }
  });
}

if (cluster.isPrimary) {
  runPrimary();
} else {
  runWorker();
}

daemonix.run().catch(error => {
  console.error(error);
  process.exit(1);
});
