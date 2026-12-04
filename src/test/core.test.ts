// let lastLogTime = 0;
//
// const originalLog = console.log;
//
// function log(...args: any[]): void {
//   const now = new Date().getTime();
//   const elapsedTime = lastLogTime == 0 ? 0 : now - lastLogTime;
//   lastLogTime = now;
//   args.unshift(`[${new Date().toISOString()} +${elapsedTime}ms]`);
//   originalLog.apply(console, args);
// }

import * as Mocks from './mocks';
import { LoggerRecord } from './mocks';
import Daemonix, { Types } from '../daemonix/index';
import { wait } from '../utilities';
import * as assert from 'assert';
import chai from 'chai';

type MockApp = { new (): Types.App } | { new (): Mocks.AppAbstract };

interface AppCase {
  enabled?: boolean;
  name: string;
  App: MockApp;
}

const AppCases: AppCase[] = [
  {
    enabled: true,
    name: 'Testing with async/await App',
    App: Mocks.AppASync,
  },
  {
    enabled: true,
    name: 'Testing with callback App',
    App: Mocks.AppCallback,
  },
  {
    enabled: true,
    name: 'Testing with async/await:callback App',
    App: Mocks.AppMixedAC,
  },
  {
    enabled: true,
    name: 'Testing with callback:async/await App',
    App: Mocks.AppMixedCA,
  },
];

interface MockConfigs {
  shutdownMode?: 'SIGTERM' | 'SIGINT' | 'CODE-ASYNC' | 'CODE-CALLBACK';
  timeout?: number;
  daemonix?: {
    log?: boolean;
    workers?: Types.WorkersConfig;
  };
  os?: {
    cpuCount?: number;
  };
  process?: {
    argv?: string[];
  };
  app?: Mocks.AppAbstractTestSettings;
  worker?: {
    unexpectedExits?: number;
    unexpectedExitDelay?: number;
  };
}

interface DaemonixCase {
  enabled?: boolean;
  name: string;
  config: MockConfigs;
  results: {
    cluster?: {
      workerProcessForkCount: number;
      workerProcessExitCounter: number;
    };
    daemonix?: {
      config?: Types.WorkersConfig;
    };
    logs?: {
      primary?: {
        start?: Mocks.LoggerRecord[];
        stopped?: Mocks.LoggerRecord[];
      };
      worker?: {
        start?: Mocks.LoggerRecord[];
        stopped?: Mocks.LoggerRecord[];
      };
    };
  };
}

const DaemonixCases: DaemonixCase[] = [
  {
    enabled: true,
    name: 'default daemonix config with 1 cpu and SIGTERM exit',
    config: {
      shutdownMode: 'SIGTERM',
      timeout: 60000,
      daemonix: {
        log: true,
      },
      os: {
        cpuCount: 1,
      },
      app: {
        initDelay: 20,
        dinitDelay: 15,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 2,
        workerProcessExitCounter: 2,
      },
      daemonix: {
        config: {
          restartOnException: true,
          count: 'auto',
          restartTimeout: 1000,
          shutdownTimeout: 30000,
        },
      },
      logs: {
        primary: {
          start: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
          ],
          stopped: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
            {
              level: 'info',
              message: 'primary process received SIGTERM signal',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'signaled worker 100 with SIGTERM',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'signaled worker 101 with SIGTERM',
              meta: undefined,
            },
            { level: 'info', message: 'worker 100 shutdown', meta: undefined },
            { level: 'info', message: 'worker 101 shutdown', meta: undefined },
            {
              level: 'info',
              message: 'workers exited, shutting down daemonix',
              meta: undefined,
            },
          ],
        },
        worker: {
          start: [
            { level: 'info', message: 'worker started', meta: { pid: 100 } },
            { level: 'info', message: 'starting app.init()', meta: undefined },
            { level: 'info', message: 'finished app.init()', meta: undefined },
          ],
          stopped: [
            { level: 'info', message: 'worker started', meta: { pid: 100 } },
            { level: 'info', message: 'starting app.init()', meta: undefined },
            { level: 'info', message: 'finished app.init()', meta: undefined },
            {
              level: 'info',
              message: 'worker process handling SIGTERM signal',
              meta: undefined,
            },
            { level: 'info', message: 'starting app.dinit()', meta: undefined },
            { level: 'info', message: 'finished app.dinit()', meta: undefined },
          ],
        },
      },
    },
  },
  {
    enabled: true,
    name: 'default daemonix config with 1 cpu and SIGTERM exit',
    config: {
      shutdownMode: 'CODE-ASYNC',
      timeout: 60000,
      daemonix: {
        log: true,
      },
      os: {
        cpuCount: 1,
      },
      app: {
        initDelay: 20,
        dinitDelay: 15,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 2,
        workerProcessExitCounter: 2,
      },
      daemonix: {
        config: {
          restartOnException: true,
          count: 'auto',
          restartTimeout: 1000,
          shutdownTimeout: 30000,
        },
      },
      logs: {
        primary: {
          start: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
          ],
          stopped: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
            {
              level: 'info',
              message: 'primary process received SIGTERM signal',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'signaled worker 100 with SIGTERM',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'signaled worker 101 with SIGTERM',
              meta: undefined,
            },
            { level: 'info', message: 'worker 100 shutdown', meta: undefined },
            { level: 'info', message: 'worker 101 shutdown', meta: undefined },
            {
              level: 'info',
              message: 'workers exited, shutting down daemonix',
              meta: undefined,
            },
          ],
        },
      },
    },
  },
  {
    enabled: true,
    name: 'default daemonix config with 1 cpu and SIGTERM exit',
    config: {
      shutdownMode: 'CODE-CALLBACK',
      timeout: 60000,
      daemonix: {
        log: true,
      },
      os: {
        cpuCount: 1,
      },
      app: {
        initDelay: 20,
        dinitDelay: 15,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 2,
        workerProcessExitCounter: 2,
      },
      daemonix: {
        config: {
          restartOnException: true,
          count: 'auto',
          restartTimeout: 1000,
          shutdownTimeout: 30000,
        },
      },
      logs: {
        primary: {
          start: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
          ],
          stopped: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
            {
              level: 'info',
              message: 'primary process received SIGTERM signal',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'signaled worker 100 with SIGTERM',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'signaled worker 101 with SIGTERM',
              meta: undefined,
            },
            { level: 'info', message: 'worker 100 shutdown', meta: undefined },
            { level: 'info', message: 'worker 101 shutdown', meta: undefined },
            {
              level: 'info',
              message: 'workers exited, shutting down daemonix',
              meta: undefined,
            },
          ],
        },
      },
    },
  },
  {
    enabled: true,
    name: 'default daemonix config with 1 cpu and SIGTERM exit',
    config: {
      shutdownMode: 'SIGINT',
      timeout: 60000,
      daemonix: {
        log: true,
      },
      os: {
        cpuCount: 1,
      },
      app: {
        initDelay: 20,
        dinitDelay: 15,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 2,
        workerProcessExitCounter: 2,
      },
      daemonix: {
        config: {
          restartOnException: true,
          count: 'auto',
          restartTimeout: 1000,
          shutdownTimeout: 30000,
        },
      },
      logs: {
        primary: {
          start: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
          ],
          stopped: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
            {
              level: 'info',
              message: 'primary process received SIGINT signal',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'signaled worker 100 with SIGTERM',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'signaled worker 101 with SIGTERM',
              meta: undefined,
            },
            { level: 'info', message: 'worker 100 shutdown', meta: undefined },
            { level: 'info', message: 'worker 101 shutdown', meta: undefined },
            {
              level: 'info',
              message: 'workers exited, shutting down daemonix',
              meta: undefined,
            },
          ],
        },
        worker: {
          start: [
            { level: 'info', message: 'worker started', meta: { pid: 100 } },
            { level: 'info', message: 'starting app.init()', meta: undefined },
            { level: 'info', message: 'finished app.init()', meta: undefined },
          ],
          stopped: [
            { level: 'info', message: 'worker started', meta: { pid: 100 } },
            { level: 'info', message: 'starting app.init()', meta: undefined },
            { level: 'info', message: 'finished app.init()', meta: undefined },
            {
              level: 'info',
              message: 'worker process ignored SIGINT signal',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'worker process handling SIGTERM signal',
              meta: undefined,
            },
            { level: 'info', message: 'starting app.dinit()', meta: undefined },
            { level: 'info', message: 'finished app.dinit()', meta: undefined },
          ],
        },
      },
    },
  },
  {
    enabled: true,
    name: 'default daemonix config with 2 cpus',
    config: {
      daemonix: {
        log: true,
      },
      os: {
        cpuCount: 2,
      },
      app: {
        initDelay: 100,
        dinitDelay: 10,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 2,
        workerProcessExitCounter: 2,
      },
      daemonix: {
        config: {
          restartOnException: true,
          count: 'auto',
          restartTimeout: 1000,
          shutdownTimeout: 30000,
        },
      },
      logs: {
        primary: {
          start: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
          ],
          stopped: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
            {
              level: 'info',
              message: 'primary process received SIGINT signal',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'signaled worker 100 with SIGTERM',
              meta: undefined,
            },
            {
              level: 'info',
              message: 'signaled worker 101 with SIGTERM',
              meta: undefined,
            },
            { level: 'info', message: 'worker 100 shutdown', meta: undefined },
            { level: 'info', message: 'worker 101 shutdown', meta: undefined },
            {
              level: 'info',
              message: 'workers exited, shutting down daemonix',
              meta: undefined,
            },
          ],
        },
      },
    },
  },
  {
    enabled: true,
    name: 'default daemonix config with 6 cpus',
    config: {
      daemonix: {},
      os: {
        cpuCount: 6,
      },
      app: {
        initDelay: 100,
        dinitDelay: 10,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 6,
        workerProcessExitCounter: 6,
      },
      daemonix: {
        config: {
          restartOnException: true,
          count: 'auto',
          restartTimeout: 1000,
          shutdownTimeout: 30000,
        },
      },
    },
  },
  {
    enabled: true,
    name: '1 worker with 1 cpu',
    config: {
      daemonix: {
        workers: {
          count: 1,
        },
      },
      os: {
        cpuCount: 4,
      },
      app: {
        initDelay: 100,
        dinitDelay: 10,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 1,
        workerProcessExitCounter: 1,
      },
      daemonix: {
        config: {
          restartOnException: true,
          count: 1,
          restartTimeout: 1000,
          shutdownTimeout: 30000,
        },
      },
    },
  },
  {
    enabled: true,
    name: '1 worker with 2 cpus',
    config: {
      daemonix: {
        workers: {
          count: 1,
        },
      },
      os: {
        cpuCount: 2,
      },
      app: {
        initDelay: 100,
        dinitDelay: 10,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 1,
        workerProcessExitCounter: 1,
      },
      daemonix: {
        config: {
          restartOnException: true,
          count: 1,
          restartTimeout: 1000,
          shutdownTimeout: 30000,
        },
      },
    },
  },
  {
    enabled: true,
    name: '1 worker with 6 cpus',
    config: {
      daemonix: {
        workers: {
          count: 1,
        },
      },
      os: {
        cpuCount: 6,
      },
      app: {
        initDelay: 100,
        dinitDelay: 10,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 1,
        workerProcessExitCounter: 1,
      },
      daemonix: {
        config: {
          restartOnException: true,
          count: 1,
          restartTimeout: 1000,
          shutdownTimeout: 30000,
        },
      },
    },
  },
  {
    enabled: true,
    name: '4 workers with 1 cpu',
    config: {
      daemonix: {
        workers: {
          count: 4,
        },
      },
      os: {
        cpuCount: 1,
      },
      app: {
        initDelay: 100,
        dinitDelay: 10,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 4,
        workerProcessExitCounter: 4,
      },
    },
  },
  {
    enabled: true,
    name: '4 workers with 2 cpus',
    config: {
      daemonix: {
        workers: {
          count: 4,
        },
      },
      os: {
        cpuCount: 2,
      },
      app: {
        initDelay: 100,
        dinitDelay: 10,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 4,
        workerProcessExitCounter: 4,
      },
    },
  },
  {
    enabled: true,
    name: '4 workers with 6 cpus',
    config: {
      daemonix: {
        workers: {
          count: 4,
        },
      },
      os: {
        cpuCount: 6,
      },
      app: {
        initDelay: 100,
        dinitDelay: 10,
      },
    },
    results: {
      cluster: {
        workerProcessForkCount: 4,
        workerProcessExitCounter: 4,
      },
    },
  },
];

interface MocksBlock {
  daemonix: Daemonix;
  app: Mocks.AppAbstract;
  os: Mocks.OS;
  cluster: Mocks.Cluster;
  process: Mocks.Process;
  spawner: Mocks.Spawner;
  setTimeout: Mocks.Timeout;
  logger: Mocks.Logger;
}

function evalLogResults(
  actual: Mocks.LoggerRecord[],
  expected: Mocks.LoggerRecord[],
  messagePrefix: string,
) {
  messagePrefix = messagePrefix.trim() + ': ';
  // console.log('actual logs', actual);
  // covers all the entries in actual that are matches by an entry in expected
  expected.forEach((expectedEntry, i) => {
    let actualEntry: LoggerRecord | undefined = undefined;
    if (i < actual.length) {
      actualEntry = actual[i];
    }

    assert.deepStrictEqual(
      actualEntry,
      expectedEntry,
      messagePrefix + `log entry ${i} must match`,
    );
  });

  // if actual has more entries than expected, this will handle those errors
  if (actual.length > expected.length) {
    chai.assert.deepStrictEqual(
      actual.splice(expected.length),
      [],
      messagePrefix +
        `log entries ${expected.length} through ${actual.length - 1} shouldn't exist`,
    );
  }
}

function evalResultsPrimaryStarted(
  daemonixCase: DaemonixCase,
  mocks: MocksBlock,
): void {
  if (daemonixCase.results.logs?.primary?.start) {
    evalLogResults(
      mocks.logger.get(),
      daemonixCase.results.logs.primary.start,
      'running daemonix primary',
    );
  }

  if (daemonixCase.results.cluster) {
    assert.strictEqual(
      mocks.cluster.workerProcessForkCount,
      daemonixCase.results.cluster.workerProcessForkCount,
      'should have started correct number of workers',
    );
  }
  assert.strictEqual(
    mocks.cluster.workerProcessExitCounter,
    0,
    'should have stopped no workers',
  );

  assert.strictEqual(
    mocks.process.exitCount,
    0,
    'there should be no exit count for running primary',
  );
  assert.strictEqual(
    mocks.process.lastExitCode,
    -1,
    'there should be no exit code for running primary',
  );
}

function evalResultsWorkerStarted(
  daemonixCase: DaemonixCase,
  mocks: MocksBlock,
): void {
  if (daemonixCase.results.logs?.worker?.start) {
    evalLogResults(
      mocks.logger.get(),
      daemonixCase.results.logs.worker.start,
      'running daemonix worker',
    );
  }
}

function evalResultsPrimaryStopped(
  daemonixCase: DaemonixCase,
  mocks: MocksBlock,
): void {
  if (daemonixCase.results.logs?.primary?.stopped) {
    evalLogResults(
      mocks.logger.get(),
      daemonixCase.results.logs.primary.stopped,
      'stopped daemonix primary',
    );
  }

  if (daemonixCase.results.cluster) {
    assert.strictEqual(
      mocks.cluster.workerProcessForkCount,
      daemonixCase.results.cluster.workerProcessForkCount,
      'should have stopped correct number of workers',
    );

    assert.strictEqual(
      mocks.cluster.workerProcessExitCounter,
      daemonixCase.results.cluster.workerProcessExitCounter,
      'should have stopped all workers',
    );

    assert.strictEqual(
      mocks.process.exitCount,
      1,
      'the primary process must have exited',
    );
    assert.strictEqual(
      mocks.process.lastExitCode,
      0,
      'there should be a correct exit code for stopped primary',
    );
  }
}

function evalResultsWorkerStopped(
  daemonixCase: DaemonixCase,
  mocks: MocksBlock,
): void {
  if (daemonixCase.results.logs?.worker?.stopped) {
    evalLogResults(
      mocks.logger.get(),
      daemonixCase.results.logs.worker.stopped,
      'running daemonix worker',
    );
  }
}

function getMocks(
  App: MockApp,
  config: MockConfigs,
  isPrimary: boolean,
): MocksBlock {
  const app = new App();

  if (config.app) {
    (<Mocks.AppAbstract>app).overrideSettings(config.app);
  }

  const logger = new Mocks.Logger();

  let daemonix: Daemonix;
  if (config.daemonix) {
    const dConfig: Types.Config = {};

    if (config.daemonix?.log) {
      dConfig.log = logger.getLogger();
    }
    dConfig.workers = config.daemonix?.workers;
    daemonix = new Daemonix(<Types.App>app, dConfig);
  } else {
    daemonix = new Daemonix(<Types.App>app);
  }

  const timeout = new Mocks.Timeout();

  // inject mocked dependencies
  daemonix['_os'] = new Mocks.OS(config.os?.cpuCount ? config.os?.cpuCount : 1);
  daemonix['_cluster'] = new Mocks.Cluster(isPrimary);
  daemonix['_process'] = new Mocks.Process(
    isPrimary ? 1 : 100,
    config.process?.argv,
  );
  daemonix['_spawner'] = new Mocks.Spawner();
  daemonix['_setTimeout'] = timeout.getTimeout();

  return {
    daemonix: daemonix,
    app: <Mocks.AppAbstract>app,
    os: <Mocks.OS>daemonix['_os'],
    cluster: <Mocks.Cluster>daemonix['_cluster'],
    process: <Mocks.Process>daemonix['_process'],
    spawner: <Mocks.Spawner>daemonix['_spawner'],
    setTimeout: <Mocks.Timeout>timeout,
    logger: <Mocks.Logger>logger,
  };
}

function buildTest(
  appCase: AppCase,
  daemonixCase: DaemonixCase,
  isPrimary: boolean,
  runMode: string,
  shutdownMode: 'SIGTERM' | 'SIGINT' | 'CODE-ASYNC' | 'CODE-CALLBACK',
) {
  const testName = `${daemonixCase.name}: ${
    isPrimary ? 'Primary' : 'Worker'
  } Process: Run mode ${runMode}: Shutdown mode ${shutdownMode}`;

  if (!daemonixCase.enabled) {
    it.skip(testName, () => {
      //NO-OP
    });
    return;
  }

  it(
    testName,
    async () => {
      // log('Running', testName, 'Primary?', isPrimary);
      // log'DEBUG 5');
      const mocks = getMocks(appCase.App, daemonixCase.config, isPrimary);

      // log'DEBUG 6');

      chai.assert.strictEqual(
        mocks.daemonix.isPrimary,
        isPrimary,
        'isPrimary getter should be correct',
      );

      // start daemonix
      let isPrimaryActual: Types.ProcessTypeValues | undefined;
      switch (runMode) {
        case 'async':
          // log'DEBUG 7');
          isPrimaryActual = <Types.ProcessTypeValues>await mocks.daemonix.run();
          break;
        case 'callback':
          // log'DEBUG 8');
          isPrimaryActual = <Types.ProcessTypeValues | undefined>(
            await new Promise<Types.ProcessTypeValues | undefined>(
              (resolve, reject) => {
                mocks.daemonix.run((err, type) => {
                  if (err) {
                    return reject(err);
                  }
                  resolve(type);
                });
              },
            )
          );
          break;
      }
      // log'DEBUG 9');

      chai.assert.strictEqual(
        isPrimaryActual,
        isPrimary
          ? mocks.daemonix.CONSTANTS.PROCESS_TYPES.PRIMARY
          : mocks.daemonix.CONSTANTS.PROCESS_TYPES.WORKER,
        'run type primary/worker must match',
      );

      // log'DEBUG 10');

      // let events settle
      await wait(1);

      // log'DEBUG 11');
      if (isPrimary) {
        // log'DEBUG 12');
        evalResultsPrimaryStarted(daemonixCase, mocks);
      } else {
        // log'DEBUG 13');
        evalResultsWorkerStarted(daemonixCase, mocks);
      }
      // log'DEBUG 14');

      // stop daemonix
      switch (shutdownMode) {
        case 'SIGTERM':
          // log'DEBUG 15');
          mocks.daemonix['_process'].emit('SIGTERM');
          break;
        case 'SIGINT':
          // log'DEBUG 16');
          mocks.daemonix['_process'].emit('SIGINT');
          break;
        case 'CODE-ASYNC':
          // log'DEBUG 17');
          await mocks.daemonix.stop();
          break;
        case 'CODE-CALLBACK':
          // log'DEBUG 18');
          await new Promise<void>((resolve, reject) =>
            mocks.daemonix.stop(err => {
              if (err) {
                return reject(err);
              }
              resolve();
            }),
          );
          break;
      }
      // log'DEBUG 19');

      // let events settle
      await wait(1);
      // log'DEBUG 20');

      // Worker processes don't respond ot SIGINT.
      // There will be log entries for the SIGINT signal we can test for later.
      if (shutdownMode === 'SIGINT' && !isPrimary) {
        await mocks.daemonix.stop();
      }

      switch (runMode) {
        case 'async':
          // log'DEBUG 21');
          // all events should be settles by the time this returns
          await mocks.daemonix.waitForShutdown();
          break;
        case 'callback':
          // log'DEBUG 22');
          await new Promise<void>((resolve, reject) => {
            mocks.daemonix.waitForShutdown(err => {
              if (err) {
                return reject(err);
              }
              resolve();
            });
          });
          break;
      }

      // log'DEBUG 23');
      if (isPrimary) {
        // log'DEBUG 24');
        evalResultsPrimaryStopped(daemonixCase, mocks);
      } else {
        // log'DEBUG 25');
        evalResultsWorkerStopped(daemonixCase, mocks);
      }
      // log'DEBUG 26');
    },
    daemonixCase.config.timeout ? daemonixCase.config.timeout : 5000,
  );
}

function buildTestPrimaryOrWorker(
  appCase: AppCase,
  daemonixCase: DaemonixCase,
  isPrimary: boolean,
): void {
  ['async', 'callback'].forEach(runMode =>
    buildTest(
      appCase,
      daemonixCase,
      isPrimary,
      runMode,
      daemonixCase.config.shutdownMode || 'SIGINT',
    ),
  );
}

describe('Test Primary Logic', () => {
  it('should throw error on bad app instance', async () => {
    try {
      new Daemonix(null as unknown as Types.App); // type casting to trigger the error
      chai.assert.fail('an exception should have been thrown');
    } catch (e) {
      if (e instanceof Error) {
        chai.assert.strictEqual(e.message, 'daemonix requires an App instance');
      } else {
        chai.assert.fail('exception must be instance of Error');
      }
    }
  });

  it('should trigger default _terminationHandler()', async () => {
    const mocks = getMocks(
      Mocks.AppASync,
      {
        daemonix: {
          log: true,
        },
      },
      true,
    );

    await mocks.daemonix['_terminationHandler']('SIGINT');

    chai.assert.strictEqual(mocks.process.exitCount, 1, 'should have exited');
    chai.assert.deepStrictEqual(
      mocks.logger.get(),
      [
        {
          level: 'warn',
          message:
            'process received SIGINT signal before daemonix finished initializing',
          meta: undefined,
        },
      ],
      'should get the warning log entry',
    );
  });

  [true, false].forEach(restart => {
    [true, false].forEach(isPrimary => {
      let testName =
        'should should issue error and not restart when restartOnUncaughtException is disabled for ' +
        (isPrimary ? 'primary' : 'worker');

      if (restart) {
        testName =
          'should should issue error and restart when restartOnUncaughtException is disabled for ' +
          (isPrimary ? 'primary' : 'worker');
      }

      const EXPECTED_LOGS = {
        restart: {
          primary: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
            {
              level: 'error',
              message: 'UNCAUGHT EXCEPTION',
              meta: 'uncaught exception',
            },
          ],
          worker: [
            { level: 'info', message: 'worker started', meta: { pid: 100 } },
            { level: 'info', message: 'starting app.init()', meta: undefined },
            { level: 'info', message: 'finished app.init()', meta: undefined },
            {
              level: 'error',
              message: 'UNCAUGHT EXCEPTION',
              meta: 'uncaught exception',
            },
          ],
        },
        dontRestart: {
          primary: [
            { level: 'info', message: 'primary started', meta: { pid: 1 } },
            {
              level: 'error',
              message:
                'DAEMONIX RUNNING WITH restartOnException set to FALSE. THIS SHOULD ONLY BE USED FOR DEBUG AND TESTING. DO NOT RUN THIS IN PRODUCTION.',
              meta: undefined,
            },
            { level: 'info', message: 'worker 100 started', meta: undefined },
            { level: 'info', message: 'worker 101 started', meta: undefined },
            {
              level: 'error',
              message:
                'DAEMONIX RUNNING WITH restartOnException set to FALSE. THIS SHOULD ONLY BE USED FOR DEBUG AND TESTING. DO NOT RUN THIS IN PRODUCTION.',
              meta: undefined,
            },
            {
              level: 'error',
              message: 'UNCAUGHT EXCEPTION',
              meta: 'uncaught exception',
            },
          ],
          worker: [
            { level: 'info', message: 'worker started', meta: { pid: 100 } },
            {
              level: 'error',
              message:
                'DAEMONIX RUNNING WITH restartOnException set to FALSE. THIS SHOULD ONLY BE USED FOR DEBUG AND TESTING. DO NOT RUN THIS IN PRODUCTION.',
              meta: undefined,
            },
            { level: 'info', message: 'starting app.init()', meta: undefined },
            { level: 'info', message: 'finished app.init()', meta: undefined },
            {
              level: 'error',
              message:
                'DAEMONIX RUNNING WITH restartOnException set to FALSE. THIS SHOULD ONLY BE USED FOR DEBUG AND TESTING. DO NOT RUN THIS IN PRODUCTION.',
              meta: undefined,
            },
            {
              level: 'error',
              message: 'UNCAUGHT EXCEPTION',
              meta: 'uncaught exception',
            },
          ],
        },
      };

      it.only(testName, async () => {
        const mocks = getMocks(
          Mocks.AppASync,
          {
            daemonix: {
              log: true,
              workers: {
                restartOnException: restart,
              },
            },
          },
          isPrimary,
        );

        await mocks.daemonix.run();

        // let the process settle
        await wait(100);

        mocks.process.emit(
          'uncaughtException',
          new Error('uncaught exception'),
        );

        // let events settle
        await wait(10);

        if (restart) {
          await mocks.daemonix.waitForShutdown();

          // let events settle
          await wait(1);

          chai.assert.deepStrictEqual(
            mocks.process.killedPidHistory,
            [
              {
                pid: isPrimary ? 1 : 100,
                signal: 'SIGTERM',
              },
            ],
            'the exit code history should match',
          );
        }

        // we use the process.kill() method instead of process.exit() to handle uncaught exceptions
        chai.assert.strictEqual(
          mocks.process.exitCount,
          0,
          'should not have exited',
        );

        const logs = mocks.logger.get();

        logs.forEach(entry => {
          if (
            entry.level === 'error' &&
            entry.meta &&
            (entry.meta as Error).message
          ) {
            entry.meta = (entry.meta as Error).message || undefined;
          }
        });

        const expectedLogs =
          EXPECTED_LOGS[restart ? 'restart' : 'dontRestart'][
            isPrimary ? 'primary' : 'worker'
          ];

        evalLogResults(
          logs,
          expectedLogs,
          'log entries should reflect the appropriate errors',
        );

        if (!restart) {
          await mocks.daemonix.stop();
        }
      });
    });
  });

  it('should wait for shutdown and re-use cached shutdown', async () => {
    const mocks = getMocks(
      Mocks.AppASync,
      {
        daemonix: {
          log: true,
        },
      },
      true,
    );

    await mocks.daemonix.run();

    // let start-up settle since run() doesn't block for initial forks
    await wait(10);

    mocks.daemonix.waitForShutdown(); // trigger the cache, but don't wait

    // this returns waitForShutdown() internally
    await mocks.daemonix.stop();

    chai.assert.strictEqual(mocks.process.exitCount, 1, 'should have exited');
    chai.assert.deepStrictEqual(
      mocks.logger.get(),
      [
        { level: 'info', message: 'primary started', meta: { pid: 1 } },
        { level: 'info', message: 'worker 100 started', meta: undefined },
        { level: 'info', message: 'worker 101 started', meta: undefined },
        {
          level: 'info',
          message: 'primary process received SIGTERM signal',
          meta: undefined,
        },
        {
          level: 'info',
          message: 'signaled worker 100 with SIGTERM',
          meta: undefined,
        },
        {
          level: 'info',
          message: 'signaled worker 101 with SIGTERM',
          meta: undefined,
        },
        { level: 'info', message: 'worker 100 shutdown', meta: undefined },
        { level: 'info', message: 'worker 101 shutdown', meta: undefined },
        {
          level: 'info',
          message: 'workers exited, shutting down daemonix',
          meta: undefined,
        },
      ],
      'should have exited',
    );
  });

  it('should not allow restarting after shutdown', async () => {
    const mocks = getMocks(
      Mocks.AppASync,
      {
        daemonix: {
          log: true,
        },
      },
      true,
    );

    await mocks.daemonix.run();

    // let the process settle
    await wait(10);

    await mocks.daemonix.stop();

    try {
      await mocks.daemonix.run();
      chai.assert.fail('an exception should have been thrown');
    } catch (e) {
      if (e instanceof Error) {
      } else {
        chai.assert.fail('exception should be instance of Error');
      }
    }

    chai.assert.strictEqual(mocks.process.exitCount, 1, 'should have exited');
    evalLogResults(
      mocks.logger.get(),
      [
        { level: 'info', message: 'primary started', meta: { pid: 1 } },
        { level: 'info', message: 'worker 100 started', meta: undefined },
        { level: 'info', message: 'worker 101 started', meta: undefined },
        {
          level: 'info',
          message: 'primary process received SIGTERM signal',
          meta: undefined,
        },
        {
          level: 'info',
          message: 'signaled worker 100 with SIGTERM',
          meta: undefined,
        },
        {
          level: 'info',
          message: 'signaled worker 101 with SIGTERM',
          meta: undefined,
        },
        { level: 'info', message: 'worker 100 shutdown', meta: undefined },
        { level: 'info', message: 'worker 101 shutdown', meta: undefined },
        {
          level: 'info',
          message: 'workers exited, shutting down daemonix',
          meta: undefined,
        },
      ],
      'should have exited',
    );
  });

  DaemonixCases.forEach(daemonixCase =>
    buildTestPrimaryOrWorker(AppCases[0], daemonixCase, true),
  );
});

function buildAppWorkerCase(appCase: AppCase): void {
  if (appCase.enabled) {
    describe(appCase.name, () =>
      DaemonixCases.forEach(daemonixCase =>
        buildTestPrimaryOrWorker(appCase, daemonixCase, false),
      ),
    );
  } else {
    describe.skip(appCase.name, () =>
      DaemonixCases.forEach(daemonixCase =>
        buildTestPrimaryOrWorker(appCase, daemonixCase, false),
      ),
    );
  }
}

describe('Test Worker Logic', () => {
  AppCases.forEach(buildAppWorkerCase);
});
