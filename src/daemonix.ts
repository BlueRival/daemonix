// Daemonix: runs an app in a cluster of worker processes, and stops it gracefully.

import { parseApp, type App } from './app';
import {
  report,
  requireCallback,
  type Callback,
  type DoneCallback,
  type MethodWithCallback,
  type RunCallback,
} from './callback';
import { parseConfig, type Config } from './config';
import * as CONSTANTS from './constants';
import { exitFailed, logUncaughtException, warnWhenNotExiting } from './fatal';
import { Lifecycle } from './lifecycle';
import { guardLog, ownLog } from './log';
import { PrimaryRole } from './primary';
import { finishAndExit, type Context, type Role } from './role';
import { nodeSystem, type System } from './system';
import type { ProcessTypeValues } from './types';
import { WorkerRole } from './worker';

const EXIT_OK = 0;

export class Daemonix {
  readonly CONSTANTS = CONSTANTS;

  readonly #context: Context;
  #role: Role | undefined;

  /**
   * @param app The app to run: an instance with the methods init and dinit.
   * @param config Optional settings: log and workers.
   * @param system Only for tests: a mock of the cluster, process, os, file system and timers
   *   of Node.js.
   */
  constructor(
    app: Readonly<App>,
    config?: Config,
    system: System = nodeSystem,
  ) {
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
    requireCallback('run', done);
    return this.#report('run', this.#run(), done);
  }

  /**
   * Stops Daemonix, as SIGTERM to this process does. In the primary process, every worker
   * is stopped and then the primary exits. In a worker process, only that worker stops,
   * and the primary starts a new one in its place.
   */
  stop(): Promise<void>;
  stop(done: DoneCallback): void;
  stop(done?: DoneCallback): Promise<void> | undefined {
    requireCallback('stop', done);
    return this.#report('stop', this.#stop(), done);
  }

  /** Reports when shutdown is finished, and at once when Daemonix is not running. */
  waitForShutdown(): Promise<void>;
  waitForShutdown(done: DoneCallback): void;
  waitForShutdown(done?: DoneCallback): Promise<void> | undefined {
    requireCallback('waitForShutdown', done);
    const stopped = this.#context.lifecycle.whenStopped();
    return this.#report('waitForShutdown', stopped, done);
  }

  // The outcome of a method goes to the caller one way: as the promise, when the caller
  // gave no callback, and otherwise to the callback. What the callback throws is an uncaught
  // exception, and the log line says which callback threw it.
  #report<Value>(
    method: MethodWithCallback,
    outcome: Promise<Value>,
    done: Callback<Value> | undefined,
  ): Promise<Value> | undefined {
    if (done === undefined) {
      return outcome;
    }
    report(outcome, done, thrown => {
      const where = `in the callback given to ${method}()`;
      if (logUncaughtException(this.#context, thrown, where)) {
        this.#fail();
      }
    });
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
    warnWhenNotExiting(this.#context);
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

  // A callback given to stop() before run() can throw while no role runs.
  #fail(): void {
    if (this.#role === undefined) {
      exitFailed(this.#context);
      return;
    }
    this.#role.fail();
  }

  #listen(role: Role): void {
    const { process } = this.#context.system;
    process.on('uncaughtException', thrown => {
      if (logUncaughtException(this.#context, thrown)) {
        role.fail();
      }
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
}
