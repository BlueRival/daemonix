'use strict';

// The app that the service runs run under a service manager, such as OpenRC.
//
//   node test/real/service.js <folder of the built daemonix package> <notes file>
//
// It keeps notes of what happens, one line each, in the notes file:
//
//   primary <pid>   the primary process started;
//   init <pid>      a worker finished app.init();
//   dinit <pid>     a worker finished app.dinit();
//   exit <code>     the primary process exits with that code.
//
// SIGUSR2 to the primary process makes it throw an uncaught exception: the crash that the
// service manager has to answer by starting the app again.

const cluster = require('cluster');
const fs = require('fs');
const path = require('path');

const [packageFolder, notesFile] = process.argv.slice(2);
const { Daemonix } = require(path.resolve(packageFolder));

const WORKERS = 2;

function note(line) {
  fs.appendFileSync(notesFile, `${line}\n`);
}

class App {
  init(done) {
    note(`init ${String(process.pid)}`);
    done();
  }

  dinit(done) {
    note(`dinit ${String(process.pid)}`);
    done();
  }
}

if (cluster.isPrimary) {
  note(`primary ${String(process.pid)}`);
  process.on('exit', code => note(`exit ${String(code)}`));
  process.on('SIGUSR2', () => {
    setImmediate(() => {
      throw new Error('the crash that SIGUSR2 asks for');
    });
  });
}

const daemonix = new Daemonix(new App(), {
  workers: { count: WORKERS },
});

daemonix.run().catch(error => {
  console.error(error);
  process.exit(1);
});
