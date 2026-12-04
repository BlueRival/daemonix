import cluster from 'cluster';
import os from 'os';
import { hasOwn, isAsync, noop } from '../utilities';
import * as Types from './types';
import { SetTimeout, WorkersConfig } from './types'; // re-export constants
import * as CONSTANTS from './constants';
import { spawn } from 'child_process';

// re-export constants
export * as CONSTANTS from './constants';
export * as Types from './types';

const DefaultConfig: Types.Config = {
  log: noop,
  workers: {
    restartOnException: true,
    count: 'auto',
    restartTimeout: 1000,
    shutdownTimeout: 30000,
  },
};

export default class Daemonix {
  public readonly CONSTANTS = CONSTANTS; // expose constants

  private readonly _app: Types.App; // An instance of the app to run in the cluster
  private readonly _log: Types.LogCallback = <Types.LogCallback>(
    DefaultConfig.log
  ); // by default logging goes nowhere
  private _os: Types.GlobalOS = os; // we reference the global OS module, so we can mock it in tests
  private _cluster: Types.GlobalCluster = cluster; // we reference the global cluster module, so we can mock it in tests
  private _process: Types.GlobalProcess = process; // we reference the global process module, so we can mock it in tests
  private _spawner: { spawn: Types.SpawnFunction } = {
    spawn: <Types.SpawnFunction>spawn,
  }; // we reference the global process module, so we can mock it in tests
  private _setTimeout: SetTimeout = setTimeout; // we reference the global setTimeout, so we can mock it in tests
  private _workersConfig: Types.WorkersConfig = <WorkersConfig>(
    DefaultConfig.workers
  ); // worker configurations
  private _shutdownPromise: Promise<void> | null = null; // tracking state
  private _shutdownPromiseResolve: (() => void) | null = null; // tracking state
  private _currentWorkerCount: number = 0;

  /**
   * life cycle is stopped, running, shutting_down, stopped, process exit.
   *
   * Once the shutting_down state has been achieved, the status can never return to running. And,
   * Daemonix will exit or kill the process one way or another. In fact, after status shutting_down,
   * the stopped status is set immediately before process.exit(#) is called, providing a possibly infinitely
   * small opportunity to do anything before the process is destroyed by the OS.
   *
   * @private
   */
  private _status: 'stopped' | 'running' | 'shutting_down' | 'restarting' =
    'stopped';

  /**
   * Daemonix can only run once. While there are cases where daemonix could restart safely within the same OS level
   * process, it's not a clean pattern. Daemonix is meant to run as close as possible to the OS level process.
   *
   * This variable tracks weather daemonix instance has already run. Yes, a user could create a new instance of the
   * Daemonix class, and run that second one within the same process. There is only so much we can do to help user's
   * make good decisions without making bad decisions ourself within this library.
   *
   * @private
   */
  private _canRun: boolean = true;

  constructor(app: Types.App, config?: Types.Config) {
    this._app = app;

    // a little error checking
    if (!this._app) {
      throw new Error('daemonix requires an App instance');
    }

    if (config) {
      if (config.log) {
        this._log = config.log;
      }

      if (config.workers) {
        // pull in override configs
        for (const key in DefaultConfig.workers) {
          if (hasOwn(config.workers, key)) {
            this._workersConfig[key] = config.workers[key];
          }
        }
      }
    }
  }

  /**
   * If restart on exception is disabled, print warning to console.
   *
   * @private
   */
  private _restartOnExceptionWarning() {
    if (!this._workersConfig.restartOnException) {
      this._log(
        'error',
        'DAEMONIX RUNNING WITH restartOnException set to FALSE. THIS SHOULD ONLY BE USED FOR DEBUG AND TESTING. DO NOT RUN THIS IN PRODUCTION.',
      );
    }
  }

  /**
   * Default termination handler, used before Daemonix has finished initializing.
   *
   * This is what will handle termination signals that come in before Daemonix is initialized.
   *
   * @param type
   * @private
   */
  private async _terminationHandler(type: string): Promise<void> {
    this._log(
      'warn',
      `process received ${type} signal before daemonix finished initializing`,
    );
    this._callShutdownResolve();
    this._process.exit(0);
  }

  public waitForShutdown(
    done?: (err: Error | null) => void,
  ): Promise<void> | void {
    const waitForShutdownPromise = this._waitForShutdown();

    if (done) {
      waitForShutdownPromise.then(() => done(null)).catch(done);
    } else {
      return waitForShutdownPromise;
    }
  }

  public _waitForShutdown(): Promise<void> {
    // someone else already asked for the promise
    if (this._shutdownPromise) {
      return this._shutdownPromise;
    }

    // if daemonix is not running, resolve immediately
    if ('stopped' == this._status) {
      return new Promise<void>(resolve => resolve());
    }

    // daemonix is running, create a cached promise
    this._shutdownPromise = new Promise<void>(resolve => {
      // daemonix is still running
      this._shutdownPromiseResolve = () => {
        // once we are ready to resolve, we need to clear out the promise
        this._shutdownPromiseResolve = null;
        this._shutdownPromise = null;

        resolve();
      };
    });

    return this._shutdownPromise;
  }

  get _isShuttingDown(): boolean {
    return (
      this._status === 'shutting_down' ||
      this._status === 'stopped' ||
      this._status === 'restarting'
    );
  }

  private _callShutdownResolve() {
    this._status = 'stopped';
    if (this._shutdownPromiseResolve) {
      this._shutdownPromiseResolve();
    }
  }

  private _handleUncaughtException(exception: Error): void {
    this._restartOnExceptionWarning();

    this._log('error', 'UNCAUGHT EXCEPTION', exception);

    if (!this._workersConfig.restartOnException) {
      return;
    }

    this._callShutdownResolve();

    if (!this.isPrimary) {
      // We kill worker processes immediately without graceful shutdown.
      // Workers have the chance to corrupt data whereas the primary doesn't
      this._process.kill(this._process.pid, 'SIGKILL');
      return;
    }

    // make sure the child processes don't restart yet
    this._status = 'restarting';

    // this is the primary process, so the workers should be able to shut down gracefully
    this._applyWorkersAction(worker => {
      worker.kill('SIGTERM');
    });

    // Spawn a new instance of the current Node.js primary process, and detach from it
    const child = this._spawner.spawn(process.argv[0], process.argv.slice(1), {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();

    // if the graceful shutdown takes too long, we force it all down
    this._setTimeout(
      () => {
        this._applyWorkersAction(worker => {
          worker.kill('SIGKILL');
        });
        this._process.kill(this._process.pid, 'SIGKILL');
      },
      <number>this._workersConfig.shutdownTimeout,
    );

    // Exit the current process
    this._process.kill(this._process.pid, 'SIGTERM');
  }

  /**
   * Starts the Daemonix management process.
   *
   * Daemonix will start the primary process to manage the cluster of workers.
   * It will also start running the worker processes.
   *
   * You pay provide a callback or if not callback is provided a promise will be
   * returned.
   *
   * In either case the return value will be the type of process that is
   * running, either primary or worker.
   *
   * The return value will be provided after this timing:
   *
   * For primary: after all the worker processes have started. It will not wait
   * until the worker processes have finished their init process though.
   *
   * For worker: after the app instance has finished its init process.
   *
   * Compare the return value to the CONSTANTS.PROCESS_TYPES.
   *
   * daemonix.CONSTANTS.PROCESS_TYPES.PRIMARY for Primary process (there will be only one)
   * daemonix.CONSTANTS.PROCESS_TYPES.Worker for Worker processes (there will be one or more)
   *
   */
  public run(
    done?: (err: Error | null, type?: Types.ProcessTypeValues) => void,
  ): Promise<Types.ProcessTypeValues> | void {
    const runPromise = this._run();

    if (done) {
      runPromise.then(type => done(null, type)).catch(done);
    } else {
      return runPromise;
    }
  }

  private async _run(): Promise<Types.ProcessTypeValues> {
    if (!this._canRun) {
      throw new Error(
        'daemonix can not be restarted after shutdown without creating a new process',
      );
    }
    this._canRun = false;

    this._log('info', `${this.isPrimary ? 'primary' : 'worker'} started`, {
      pid: this._process.pid,
    });

    this._status = 'running';

    this._restartOnExceptionWarning();

    // first thing, handle uncaught exceptions
    this._process.on('uncaughtException', err =>
      this._handleUncaughtException(err),
    );

    // graceful shutdown handling, setup
    const terminationHandlerScope = (type: string) => {
      return () => {
        void this._terminationHandler(type);
      };
    };

    // catches Ctrl+C a.k.a kill 2 [[pid]
    this._process.on('SIGINT', terminationHandlerScope('SIGINT'));

    // catches kill [pid] a.k.a. kill 15 [pid]
    this._process.on('SIGTERM', terminationHandlerScope('SIGTERM'));

    // determine what we are and get started
    if (this.isPrimary) {
      // fall back to deprecated value if primary is not found
      await this._startPrimary();
      return this.CONSTANTS.PROCESS_TYPES.PRIMARY;
    } else {
      await this._startWorker();
      return this.CONSTANTS.PROCESS_TYPES.WORKER;
    }
  }

  /**
   * Stops the Daemonix management process.
   *
   * This is the programmatic way to simulate a system SIGTERM on the current
   * process. It is technically not the same as SIGINT, which is generated by
   * Ctrl+C on the keyboard. But, both signals are meant to trigger a graceful
   * shutdown. Of the process. The main difference is that SIGTERM is meant for
   * programmatic shutdowns and SIGINT is meant for user initiated shutdowns.
   *
   * Calling this method has a different behavior depending on whether the
   * process is functioning as the primary process or a worker process.
   *
   * For the primary: Calling this method will trigger a full shutdown of all
   * workers, followed by the primary process. It is effectively the same as if
   * you were running the primary process in an interactive terminal, and you
   * press Ctrl+C.
   *
   * For the worker: Calling this method will trigger a graceful shutdown of
   * just the one worker process from where this method was called. It is
   * effectively the same as if you called `kill -s SIGTERM [Process ID]` on
   * the process ID of the current process. The big difference between this and
   * primary process is that this will trigger a restart of another worker
   * process to replace this worker process.
   *
   * Your code will be able to know if it is running in primary or worker mode
   * based on the return value from the run() method. Look at the description on
   * the run() method to know how to evaluate the response to know if you are
   * running in primary or worker mode.
   *
   */
  public stop(done?: (err: Error | null) => void): Promise<void> | void {
    const runPromise = this._stop();

    if (done) {
      runPromise.then(() => done(null)).catch(done);
    } else {
      return runPromise;
    }
  }

  private async _stop(): Promise<void> {
    await this._terminationHandler('SIGTERM');
    await this.waitForShutdown();
  }

  private _applyWorkersAction(
    action: (worker: Types.ClusterWorker) => void,
  ): void {
    if (this._cluster.workers) {
      // force shutdown all worker processes
      for (const i in this._cluster.workers) {
        const worker = this._cluster.workers[i];

        if (worker) {
          action(worker);
        }
      }
    }
  }

  get isPrimary(): boolean {
    return this._cluster.isPrimary || this._cluster.isMaster;
  }

  private _signalWorkers(signal: 'SIGKILL' | 'SIGTERM') {
    this._applyWorkersAction(worker => {
      this._log('info', `signaled worker ${worker.process.pid} with ${signal}`);
      worker.kill(signal);
    });
  }

  /**
   * _startMaster()
   *
   * Sets up the process to run as the master process, which will control the cluster.
   *
   */
  private async _startPrimary() {
    // determine number of workers to use
    let targetWorkerCount: number;

    switch (this._workersConfig.count) {
      case 'auto':
        targetWorkerCount = Math.max(this._os.cpus().length, 2);
        break;

      default:
        targetWorkerCount = <number>this._workersConfig.count;

        break;
    }

    if (targetWorkerCount < 1) {
      targetWorkerCount = 1;
    }

    let forceDownTimeout: NodeJS.Timeout | null = null;
    // override termination handler for primary process
    this._terminationHandler = async (type: string) => {
      this._log('info', `primary process received ${type} signal`);

      const force = () => {
        this._signalWorkers('SIGKILL'); // force workers down
        this._process.kill(this._process.pid, 'SIGKILL'); // force myself down
      };

      // we are already shutting down but another signal came in, force down
      if (this._isShuttingDown) {
        force();
        return;
      }
      this._status = 'shutting_down';

      this._signalWorkers('SIGTERM');

      // we have shutdownTimeout milliseconds before force!
      forceDownTimeout = this._setTimeout(
        force,
        <number>this._workersConfig.shutdownTimeout,
      );
    };

    this._cluster.on('fork', worker => {
      this._log('info', 'worker ' + worker.process.pid + ' started');
    });

    const forkWorker = () => {
      this._currentWorkerCount++; // we increment here instead of on fork event is because we need an accurate count.
      this._cluster.fork();
    };

    // watch workers
    this._cluster.on('exit', worker => {
      this._currentWorkerCount--;

      // see if this is a planned exit of a worker process, or if the worker exited by accident, such as an
      // uncaught exception
      if (this._isShuttingDown) {
        this._log('info', 'worker ' + worker.process.pid + ' shutdown');

        // we may do a keep alive thing in the future, but for now this.is ok
        if (this._currentWorkerCount < 1) {
          this._log('info', 'workers exited, shutting down daemonix');

          if (forceDownTimeout) {
            clearTimeout(forceDownTimeout);
            forceDownTimeout = null;
          }
          this._callShutdownResolve();
          this._process.exit(0);
        }
      } else {
        this._log(
          'warning',
          `worker ${worker.process.pid} exited unexpectedly, restarting in ${this._workersConfig.restartTimeout}ms`,
        );

        // we are not supposed to be shutting down, restart the worker.
        this._setTimeout(
          forkWorker,
          <number>this._workersConfig.restartTimeout,
        );
      }
    });

    // Initial fork of worker processes.
    for (let i = 0; i < targetWorkerCount; i++) {
      forkWorker();
    }
  }

  /**
   * _startWorker()
   *
   * Sets up the process to run as the worker process.
   *
   */
  private async _startWorker() {
    const app: Types.App = this._app;

    // override termination handler for worker process
    this._terminationHandler = async type => {
      // some operating systems signal parent and child processes with Ctrl+c
      // on the keyboard. we want to ignore that in the child and wait for the
      // master process to pass SIGTERM
      if (type === 'SIGINT') {
        this._log('info', `worker process ignored ${type} signal`);
        return;
      }

      this._log('info', `worker process handling ${type} signal`);

      // only handle termination once
      if (this._isShuttingDown) {
        return;
      }
      this._status = 'shutting_down';

      let doneCalled = false;
      let doneTimeout: NodeJS.Timeout | null = null;
      const done = () => {
        if (doneTimeout) {
          clearTimeout(doneTimeout);
          doneTimeout = null;
        }

        if (!doneCalled) {
          doneCalled = true;
          this._callShutdownResolve();
          this._process.exit(0);
        }
      };

      // ensure we finish eventually
      doneTimeout = this._setTimeout(
        () => {
          doneTimeout = null;
          this._log('warning', 'app.dinit() timed out, forcing shutdown');
          done();
        },
        <number>this._workersConfig.shutdownTimeout,
      );

      try {
        this._log('info', 'starting app.dinit()');
        // handle both async and callback init methods
        if (isAsync(app.dinit)) {
          await (app.dinit as Types.AppDinitMethodAsync)();
        } else {
          await new Promise<void>((resolve, reject) => {
            app.dinit(err => {
              if (err) {
                return reject(err);
              }
              resolve();
            });
          });
        }
        this._log('info', 'finished app.dinit()');

        done();
      } catch (err) {
        if (err instanceof Error) {
          this._log('error', 'app dinit err: ' + err.message, err.stack);
        } else {
          this._log('error', 'app dinit err: unknown error');
        }

        // still finish even though the app threw an error
        done();
      }
    };

    try {
      this._log('info', 'starting app.init()');
      // handle both async and callback init methods
      if (isAsync(app.init)) {
        await (app.init as Types.AppInitMethodAsync)();
      } else {
        await new Promise<void>((resolve, reject) => {
          (app.init as Types.AppInitMethodCallback)(err => {
            if (err) {
              return reject(err);
            }
            resolve();
          });
        });
      }
      this._log('info', 'finished app.init()');
    } catch (err) {
      if (err instanceof Error) {
        this._log('error', 'app init err: ' + err.message, err.stack);
      } else {
        this._log('error', 'app init err: unknown error');
      }
      this._callShutdownResolve();
      this._process.exit(1);
    }
  }
}
