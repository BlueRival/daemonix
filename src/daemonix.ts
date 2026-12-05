// Daemonix: runs an app in a cluster of worker processes, and stops it gracefully.

import { parseApp, type App } from './app';
import { parseConfig, type Config } from './config';
import * as CONSTANTS from './constants';
import { Lifecycle } from './lifecycle';
import { guardLog, ownLog } from './log';
import type { Unchecked } from './parse';
import { PrimaryRole } from './primary';
import { finishAndExit, type Context, type Role } from './role';
import { nodeSystem, type System } from './system';
import { asError, describeThrown } from './thrown';
import type { ProcessTypeValues } from './types';
import { WorkerRole } from './worker';

const EXIT_OK = 0;
const EXIT_UNCAUGHT_EXCEPTION = 1;

const NO_RESTART_WARNING =
  'DAEMONIX RUNNING WITH restartOnException set to FALSE. THIS SHOULD ONLY BE USED FOR DEBUG AND TESTING. DO NOT RUN THIS IN PRODUCTION.';

export type DoneCallback = (error: Error | null) => void;

export type RunCallback = (
  error: Error | null,
  type?: ProcessTypeValues,
) => void;

// Reports the outcome of a promise to a Node.js style callback. Code outside Daemonix may
// throw a value that is not an Error. The callback is promised an Error, so it gets one
// that shows the value.
function report<Value>(
  promise: Promise<Value>,
  done: (error: Error | null, value?: Value) => void,
): void {
  promise.then(
    value => {
      done(null, value);
    },
    caught => {
      done(asError(caught));
    },
  );
}

export class Daemonix {
  readonly CONSTANTS = CONSTANTS;

  readonly #context: Context;
  #role: Role | undefined;

  /**
   * @param app The app to run: an instance with the methods init and dinit.
   * @param config Optional settings: log and workers.
   * @param system Only for tests: stands in for the cluster, process, os, file system and
   *   timers of Node.js.
   */
  constructor(app: App, config?: Config, system: System = nodeSystem) {
    const parsedApp = parseApp(app);
    const parsedConfig = parseConfig(config);
    // Without a log function from the caller, Daemonix logs through its own.
    const log =
      parsedConfig.log ?? ownLog(system.writeError, system.process.pid);
    this.#context = {
      app: parsedApp,
      // Every line Daemonix logs goes through the guard, so a log function that fails
      // cannot end the process.
      config: { ...parsedConfig, log: guardLog(log, system.writeError) },
      system,
      lifecycle: new Lifecycle(),
    };
  }

  /**
   * Starts Daemonix. The primary process starts the workers; each worker process starts
   * the app.
   *
   * Reports the kind of process this one is, CONSTANTS.PROCESS_TYPES.PRIMARY or
   * CONSTANTS.PROCESS_TYPES.WORKER, through the promise or the callback. In the primary
   * that is once the workers have been started, without waiting for their app.init(). In
   * a worker it is once app.init() has finished.
   */
  run(): Promise<ProcessTypeValues>;
  run(done: RunCallback): void;
  run(done?: RunCallback): Promise<ProcessTypeValues> | undefined {
    const running = this.#run();
    if (done === undefined) {
      return running;
    }
    report(running, done);
    return undefined;
  }

  /**
   * Stops Daemonix, as SIGTERM to this process does. In the primary process, every worker
   * is stopped and then the primary exits. In a worker process, only that worker stops,
   * and the primary starts a new one in its place.
   */
  stop(): Promise<void>;
  stop(done: DoneCallback): void;
  stop(done?: DoneCallback): Promise<void> | undefined {
    const stopping = this.#stop();
    if (done === undefined) {
      return stopping;
    }
    report(stopping, done);
    return undefined;
  }

  /** Reports when shutdown is finished, and at once when Daemonix is not running. */
  waitForShutdown(): Promise<void>;
  waitForShutdown(done: DoneCallback): void;
  waitForShutdown(done?: DoneCallback): Promise<void> | undefined {
    const stopped = this.#context.lifecycle.whenStopped();
    if (done === undefined) {
      return stopped;
    }
    report(stopped, done);
    return undefined;
  }

  async #run(): Promise<ProcessTypeValues> {
    if (this.#role !== undefined) {
      throw new Error('daemonix can run only once in a process');
    }
    const { config, lifecycle, system } = this.#context;
    const { isPrimary } = system.cluster;
    const role = isPrimary
      ? new PrimaryRole(this.#context)
      : new WorkerRole(this.#context);
    this.#role = role;
    config.log('info', `${isPrimary ? 'primary' : 'worker'} started`, {
      pid: system.process.pid,
    });
    lifecycle.set('running');
    this.#warnWhenNotRestarting();
    this.#listen(role);
    await role.start();
    return isPrimary
      ? CONSTANTS.PROCESS_TYPES.PRIMARY
      : CONSTANTS.PROCESS_TYPES.WORKER;
  }

  async #stop(): Promise<void> {
    const { config, lifecycle } = this.#context;
    if (this.#role === undefined) {
      config.log('warning', 'stop() was called before run(), exiting');
      finishAndExit(this.#context, EXIT_OK);
      return;
    }
    this.#role.terminate('SIGTERM');
    await lifecycle.whenStopped();
  }

  #listen(role: Role): void {
    const { process } = this.#context.system;
    process.on('uncaughtException', thrown => {
      this.#onUncaughtException(thrown);
    });
    // Ctrl+C, or kill -2.
    process.on('SIGINT', () => {
      role.terminate('SIGINT');
    });
    // kill, or kill -15.
    process.on('SIGTERM', () => {
      role.terminate('SIGTERM');
    });
  }

  // The state of a process is not known after an uncaught exception, so the process ends
  // at once, in the primary and in a worker alike: nothing is stopped gracefully first.
  // The exit code tells whatever started the process that it failed.
  #onUncaughtException(thrown: Unchecked): void {
    const { config, system } = this.#context;
    const { message, stack } = describeThrown(thrown);
    this.#warnWhenNotRestarting();
    config.log('error', `UNCAUGHT EXCEPTION: ${message}`, stack);
    if (config.workers.restartOnException) {
      system.process.exit(EXIT_UNCAUGHT_EXCEPTION);
    }
  }

  #warnWhenNotRestarting(): void {
    const { config } = this.#context;
    if (!config.workers.restartOnException) {
      config.log('error', NO_RESTART_WARNING);
    }
  }
}
