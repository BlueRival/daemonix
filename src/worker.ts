// A worker process: it runs the app.

import { callApp } from './app';
import type { Context, Role } from './role';
import type { StopSignal } from './system';

const EXIT_OK = 0;
const EXIT_INIT_FAILED = 1;

export class WorkerRole implements Role {
  readonly #context: Context;
  #exited = false;

  constructor(context: Context) {
    this.#context = context;
  }

  async start(): Promise<void> {
    const { app, config, lifecycle, system } = this.#context;
    try {
      config.log('info', 'starting app.init()');
      await callApp(done => app.init(done));
      config.log('info', 'finished app.init()');
    } catch (caught) {
      this.#logFailure(
        'app init err',
        caught instanceof Error ? caught : undefined,
      );
      lifecycle.finish();
      system.process.exit(EXIT_INIT_FAILED);
    }
  }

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

  // The state of a process is not known after an uncaught exception, so the app is not
  // asked to clean up: the process ends at once and the primary starts a new worker.
  fail(): void {
    const { lifecycle, system } = this.#context;
    lifecycle.finish();
    system.process.kill(system.process.pid, 'SIGKILL');
  }

  async #shutDown(): Promise<void> {
    const { app, config, system } = this.#context;
    const cancelTimeout = system.after(config.workers.shutdownTimeout, () => {
      config.log('warning', 'app.dinit() timed out, forcing shutdown');
      this.#exit();
    });
    try {
      config.log('info', 'starting app.dinit()');
      await callApp(done => app.dinit(done));
      config.log('info', 'finished app.dinit()');
    } catch (caught) {
      this.#logFailure(
        'app dinit err',
        caught instanceof Error ? caught : undefined,
      );
    }
    cancelTimeout();
    this.#exit();
  }

  #exit(): void {
    if (this.#exited) {
      return;
    }
    this.#exited = true;
    this.#context.lifecycle.finish();
    this.#context.system.process.exit(EXIT_OK);
  }

  // What the app threw or reported, or nothing when that was not an Error.
  #logFailure(what: string, failure: Error | undefined): void {
    const { log } = this.#context.config;
    if (failure === undefined) {
      log('error', `${what}: unknown error`);
    } else {
      log('error', `${what}: ${failure.message}`, failure.stack);
    }
  }
}
