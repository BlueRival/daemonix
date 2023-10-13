import cluster from 'cluster';
import os from 'os';
import { hasOwn, isAsync, noop } from '../utilities';
import * as Types from './types';
import { SetTimeout } from './types'; // re-export constants
import * as CONSTANTS from './constants';

// re-export constants
export * as CONSTANTS from './constants';
export * as Types from './types';

const DefaultConfig: Types.Config = {
  log: noop,
  workers: {
    restartOnException: true,
    count: 2,
    restartTimeout: 1000,
    shutdownTimeout: 30000
  }
};

export default class Daemonix {
  public readonly CONSTANTS = CONSTANTS; // expose constants

  private readonly _app: Types.App; // An instance of the app to run in the cluster
  private _log: Types.LogCallback = <Types.LogCallback>DefaultConfig.log; // by default logging goes nowhere
  private _os: Types.GlobalOS = os; // we reference the global OS module, so we can mock it in tests
  private _cluster: Types.GlobalCluster = cluster; // we reference the global cluster module, so we can mock it in tests
  private _process: Types.GlobalProcess = process; // we reference the global process module, so we can mock it in tests
  private _setTimeout: SetTimeout = setTimeout; // we reference the global setTimeout, so we can mock it in tests
  private _workersConfig: Types.WorkersConfig = DefaultConfig.workers; // worker configurations
  private _shuttingDown: boolean = false; // tracking state

  constructor(app: Types.App, config: Types.Config) {
    this._app = app;

    // a little error checking
    if (!this._app) {
      throw new Error('Daemonix requires an App');
    }

    // pull in override configs
    for (const key in DefaultConfig.workers) {
      if (hasOwn(config.workers, key)) {
        this._workersConfig[key] = config.workers[key];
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
      console.error(
        'DAEMONIX RUNNING WITH restartOnException set to FALSE. THIS SHOULD ONLY BE USED FOR DEBUG AND TESTING. DO NOT RUN THIS IN PRODUCTION.'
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
    this._log('warn', `Process received ${type} signal before Daemonix finished initializing`);
    this._process.exit(0);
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
    done?: (err: Error | null, type?: Types.ProcessTypeValues) => void
  ): Promise<Types.ProcessTypeValues> | void {
    const runPromise = this._run();

    if (done && isAsync(done)) {
      runPromise.then(type => done(null, type)).catch(done);
    } else {
      return runPromise;
    }
  }

  private async _run(): Promise<Types.ProcessTypeValues> {
    this._restartOnExceptionWarning();

    // first thing, handle uncaught exceptions
    this._process.on('uncaughtException', err => {
      this._restartOnExceptionWarning();

      this._log('error', 'UNCAUGHT EXCEPTION: ' + err.message, err.stack);

      if (this._workersConfig.restartOnException) {
        // We kill the process directly instead of shutting down gracefully
        // because uncaught exceptions can lead to data corruption.
        this._process.kill(this._process.pid, 'SIGTERM');

        // if the kill didn't work, force this thing down
        this._setTimeout(
          () => {
            this._process.kill(this._process.pid, 'SIGKILL');
          },
          <number>this._workersConfig.shutdownTimeout
        );
      }
    });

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

    // determine if master is shutting down, used to determine when to spawn a
    // worker when another worker has died.
    this._shuttingDown = false;

    // determine what we are and get started
    if (this._cluster.isPrimary || this._cluster.isMaster) {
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

    if (done && isAsync(done)) {
      runPromise.then(() => done(null)).catch(done);
    } else {
      return runPromise;
    }
  }

  private async _stop(): Promise<void> {
    await this._terminationHandler('SIGTERM');
  }

  private _applyWorkersAction(action: (worker: Types.ClusterWorker) => void): void {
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

  private _signalWorkers(signal: 'SIGKILL' | 'SIGTERM') {
    this._applyWorkersAction(worker => worker.kill(signal));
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
        targetWorkerCount = this._os.cpus().length;
        break;

      default:
        targetWorkerCount = <number>this._workersConfig.count;

        break;
    }

    if (targetWorkerCount < 1) {
      targetWorkerCount = 1;
    }

    // counts the number of worker processes
    const workerCount = () => {
      let count = 0;

      this._applyWorkersAction(() => count++);

      return count;
    };

    // override termination handler for primary process
    this._terminationHandler = async (type: string) => {
      this._log('info', `Primary process received ${type} signal`);

      const force = () => {
        this._signalWorkers('SIGKILL'); // force workers down
        this._process.kill(this._process.pid, 'SIGKILL'); // force myself down
      };

      // we are already shutting down but another signal came in, force down
      if (this._shuttingDown) {
        force();
        return;
      }
      this._shuttingDown = true;

      this._signalWorkers('SIGTERM');

      // we have shutdownTimeout milliseconds before force!
      this._setTimeout(force, <number>this._workersConfig.shutdownTimeout);
    };

    this._cluster.on('fork', worker => {
      this._log('info', 'worker ' + worker.process.pid + ' started');
    });

    const forkWorker = () => {
      this._cluster.fork();
    };

    // watch workers
    this._cluster.on('exit', worker => {
      // see if this is a planned exit of a worker process, or if the worker exited by accident, such as an
      // uncaught exception
      if (this._shuttingDown) {
        this._log('info', 'worker ' + worker.process.pid + ' shutdown');

        // we may do a keep alive thing in the future, but for now this.is ok
        if (workerCount() < 1) {
          this._log('info', 'workers exited, shutting down daemon');
          this._process.exit(0);
        }
      } else {
        this._log(
          'warning',
          `worker ${worker.process.pid} exited unexpectedly, restarting in ${this._workersConfig.restartTimeout}ms`
        );

        // we are not supposed to be shutting down, restart the worker.
        this._setTimeout(forkWorker, <number>this._workersConfig.restartTimeout);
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
      this._log('info', `Worker process received ${type} signal`);

      // some operating systems signal parent and child processes with Ctrl+c
      // on the keyboard. we want to ignore that in the child and wait for the
      // master process to pass SIGTERM
      if (type === 'SIGINT') {
        return;
      }

      // only handle termination once
      if (this._shuttingDown) {
        return;
      }
      this._shuttingDown = true;

      let doneCalled = false;
      let doneTimeout: NodeJS.Timeout | null = null;
      const done = () => {
        if (doneTimeout) {
          clearTimeout(doneTimeout);
          doneTimeout = null;
        }

        if (!doneCalled) {
          doneCalled = true;
          this._process.exit(0);
        }
      };

      // ensure we finish eventually
      doneTimeout = this._setTimeout(
        () => {
          doneTimeout = null;
          this._log('warning', 'app.dinit() timed out');
          done();
        },
        <number>this._workersConfig.shutdownTimeout
      );

      try {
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
    } catch (err) {
      if (err instanceof Error) {
        this._log('error', 'app init err: ' + err.message, err.stack);
      } else {
        this._log('error', 'app init err: unknown error');
      }
      this._process.exit(1);
    }
  }
}
