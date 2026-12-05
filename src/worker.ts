// A worker process: it runs the app.

import { callApp, type Faults } from './app';
import { onBrokenContract, onUncaughtException } from './fatal';
import type { Unchecked } from './parse';
import { finishAndExit, type Context, type Role } from './role';
import type { StopSignal } from './system';
import { describeThrown } from './thrown';

const EXIT_OK = 0;
const EXIT_INIT_FAILED = 1;

export class WorkerRole implements Role {
  readonly #context: Context;
  readonly #faults: Faults;
  #exited = false;

  constructor(context: Context) {
    this.#context = context;
    this.#faults = {
      broken: error => {
        onBrokenContract(context, error);
      },
      uncaught: (thrown, where) => {
        onUncaughtException(context, thrown, where);
      },
    };
  }

  async start(): Promise<void> {
    const { config, system } = this.#context;
    try {
      config.log('info', 'starting app.init()');
      await this.#initWithinTimeout();
      config.log('info', 'finished app.init()');
    } catch (caught) {
      this.#logFailure('app init err', caught);
      // No wait for those who wait for a shutdown: the app never ran.
      system.process.exit(EXIT_INIT_FAILED);
    }
  }

  // An init() that never reports leaves a worker that takes no work, and that the primary
  // process counts as running. The time limit ends that worker, so the primary process
  // starts a new one.
  async #initWithinTimeout(): Promise<void> {
    const { app, config, system } = this.#context;
    const cancelTimeout = system.after(
      config.workers.initTimeout,
      this.#initTimedOut,
    );
    try {
      await callApp('init', app.init.bind(app), this.#faults);
    } finally {
      cancelTimeout();
    }
  }

  readonly #initTimedOut = (): void => {
    const { config, lifecycle, system } = this.#context;
    // A shutdown that started while the app was starting has its own time limit.
    if (lifecycle.isShuttingDown) {
      return;
    }
    config.log(
      'error',
      `app.init() did not finish within ${String(config.workers.initTimeout)}ms, exiting. If it needs longer, raise workers.initTimeout.`,
    );
    system.process.exit(EXIT_INIT_FAILED);
  };

  terminate(signal: StopSignal): void {
    const { config, lifecycle } = this.#context;
    // Ctrl+C in a terminal signals the primary and its workers at once. The worker waits
    // for the SIGTERM the primary sends, so the primary stays in charge of the shutdown.
    if (signal === 'SIGINT') {
      config.log('info', 'worker process ignored SIGINT signal');
      return;
    }
    config.log('info', `worker process handling ${signal} signal`);
    if (lifecycle.isShuttingDown) {
      return;
    }
    lifecycle.set('shutting_down');
    void this.#shutDown();
  }

  async #shutDown(): Promise<void> {
    const { app, config, system } = this.#context;
    const cancelTimeout = system.after(config.workers.shutdownTimeout, () => {
      config.log('warning', 'app.dinit() timed out, forcing shutdown');
      this.#exit();
    });
    try {
      config.log('info', 'starting app.dinit()');
      await callApp('dinit', app.dinit.bind(app), this.#faults);
      config.log('info', 'finished app.dinit()');
    } catch (caught) {
      this.#logFailure('app dinit err', caught);
    }
    cancelTimeout();
    this.#exit();
  }

  #exit(): void {
    if (this.#exited) {
      return;
    }
    this.#exited = true;
    finishAndExit(this.#context, EXIT_OK);
  }

  // The Error the app failed with. Reading the method from the app can throw too, and that
  // can be any value.
  #logFailure(what: string, failure: Unchecked): void {
    const { message, stack } = describeThrown(failure);
    this.#context.config.log('error', `${what}: ${message}`, stack);
  }
}
