// A user's file that loads daemonix with require. It is type checked, never run.

import { Daemonix, type Types } from 'daemonix';

class MyApp implements Types.App {
  init(done: (error?: Error | null) => void): void {
    // start the app, then call done
    done();
  }

  dinit(done: (error?: Error | null) => void): void {
    // stop the app, then call done
    done();
  }
}

const daemonix = new Daemonix(new MyApp(), { workers: { count: 2 } });

daemonix.run((error, type) => {
  if (error === null && type === daemonix.CONSTANTS.PROCESS_TYPES.WORKER) {
    console.error('this is a worker process');
  }
});

daemonix.stop(error => {
  console.error(error === null ? 'stopped' : error.message);
});

daemonix.waitForShutdown(() => {
  console.error('shutdown is finished');
});
