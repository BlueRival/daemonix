// A user's file that loads daemonix with import. It is type checked, never run.

import Daemonix, { CONSTANTS, type Types } from 'daemonix';

class MyApp implements Types.App {
  async init(): Promise<void> {
    // start the app: open connections, listen on ports
  }

  async dinit(): Promise<void> {
    // stop the app: finish open requests, close connections
  }
}

const log: Types.LogCallback = (level, message, meta) => {
  console.error(level, message, meta ?? '');
};

const workers: Types.WorkersConfig = {
  count: 'auto',
  initTimeout: 30000,
  restartTimeout: 1000,
  shutdownTimeout: 30000,
};

const config: Types.Config = {
  log,
  exitOnUncaughtException: true,
  workers,
};

const daemonix = new Daemonix(new MyApp(), config);

const type: Types.ProcessTypeValues = await daemonix.run();
if (type === CONSTANTS.PROCESS_TYPES.PRIMARY) {
  console.error('this is the primary process');
}

await daemonix.waitForShutdown();
