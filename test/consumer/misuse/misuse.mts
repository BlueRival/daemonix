// Wrong uses of daemonix that must not compile. Each ends with a comment that says so, and
// lint/must-not-compile.mts checks that the compiler reports an error on each such line and
// on no other. It is type checked, never run.

import Daemonix, { type Types } from 'daemonix';

const fine: Types.App = {
  init: async () => {},
  dinit: done => {
    done();
  },
};

const wrongDone: Types.App = {
  init: done => {
    done('0'); // does not compile: done takes no value, null or an Error
  },
  dinit: done => {
    done(false); // does not compile: false is not an Error
  },
};

const wrongReturn: Types.App = {
  init: () => 42, // does not compile: a method returns a Promise or nothing
  dinit: async () => {},
};

async function started(): Promise<string> {
  await Promise.resolve();
  return 'started';
}

const wrongPromise: Types.App = {
  init: started, // does not compile: the promise of a method resolves with no value
  dinit: async () => {},
};

const daemonix = new Daemonix(fine);

void daemonix.run('yes'); // does not compile: run() takes a callback function, or no argument
void daemonix.stop(42); // does not compile: stop() takes a callback function, or no argument
void daemonix.waitForShutdown(null); // does not compile: waitForShutdown() takes a callback function, or no argument

export { wrongDone, wrongPromise, wrongReturn };
