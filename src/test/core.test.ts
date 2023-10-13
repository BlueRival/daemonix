import * as Mocks from './mock';
import { Types } from '../daemonix/index';

const TESTS: TestBlock[] = [
  {
    name: 'default daemonix config with 1 cpu',
    config: {
      daemonix: {},
      os: {
        cpuCount: 1
      },
      app: {
        initDelay: 100,
        dinitDelay: 10
      }
    },
    results: {
      cluster: {
        workerProcessForkCount: 2,
        workerProcessExitCounter: 2
      }
    }
  }
];

interface TestBlock {
  name: string;
  config: {
    daemonix: Types.WorkersConfig;
    os: {
      cpuCount: number;
    };
    app: Mocks.AppAbstractTestSettings;
  };
  results: {
    cluster: {
      workerProcessForkCount: number;
      workerProcessExitCounter: number;
    };
  };
}

interface TestCase {
  name: string;
  app: Types.App;
}

function buildCaseSet(caseItem: TestCase) {
  describe(caseItem.name, () => {
    it('test 1', async () => {});
    it('test 2', async () => {});
  });
}

function buildBlock(test: TestBlock) {
  describe(test.name, () => {
    const cases = [
      {
        name: 'test async/await App',
        app: new Mocks.AppASync(test.config.app)
      },
      {
        name: 'test callback App',
        app: new Mocks.AppCallback(test.config.app)
      },
      {
        name: 'test async/await:callback App',
        app: new Mocks.AppMixedAC(test.config.app)
      },
      {
        name: 'test callback:async/await App',
        app: new Mocks.AppMixedCA(test.config.app)
      }
    ];

    cases.forEach(buildCaseSet);
  });
}

describe('Daemonix', () => {
  TESTS.forEach(buildBlock);
});

// describe('Daemonix', function () {
//   describe('master', function () {
//     it('should work with a default config', function () {
//       // eslint-disable-next-line no-new
//       new Daemonix(container);
//
//       globalProcess.emit('SIGINT');
//
//       // eslint-disable-next-line no-new
//       new Daemonix(container);
//
//       globalProcess.emit('SIGTERM');
//
//       assert.strictEqual(globalCluster.forkCount, 4);
//       assert.strictEqual(globalCluster.exitCount, 4);
//       assert.strictEqual(killCount, 4);
//     });
//
//     it('should restart the worker with a default config', function (done) {
//       // eslint-disable-next-line no-new
//       new Daemonix(container);
//
//       globalCluster.killWorker();
//
//       realSetTimeout(function () {
//         try {
//           assert.strictEqual(lastSetTimeout, 1000);
//           lastSetTimeout = null;
//           assert.strictEqual(globalCluster.forkCount, 3);
//           assert.strictEqual(globalCluster.exitCount, 1);
//
//           done();
//         } catch (e) {
//           done(e);
//         }
//       }, 500);
//     });
//
//     it('should restart the worker with a custom config', function (done) {
//       container.app = App;
//       container.workers = {
//         count: 3,
//         restartTimeout: 3000
//       };
//
//       // eslint-disable-next-line no-new
//       new Daemonix(container);
//
//       globalCluster.killWorker();
//       globalCluster.killWorker();
//
//       realSetTimeout(function () {
//         try {
//           assert.strictEqual(lastSetTimeout, 3000);
//           lastSetTimeout = null;
//           assert.strictEqual(globalCluster.forkCount, 5);
//           assert.strictEqual(globalCluster.exitCount, 2);
//
//           done();
//         } catch (e) {
//           done(e);
//         }
//       }, 100);
//     });
//
//     it('should start the correct number of workers for specified count', function () {
//       container.app = App;
//       container.workers = {
//         count: 1
//       };
//
//       // eslint-disable-next-line no-new
//       new Daemonix(container);
//
//       assert.strictEqual(globalCluster.forkCount, 1);
//
//       container.app = App;
//       container.workers = {
//         count: 10
//       };
//
//       // eslint-disable-next-line no-new
//       new Daemonix(container);
//
//       assert.strictEqual(globalCluster.forkCount, 11);
//     });
//
//     it('should start the correct number of workers for auto count', function () {
//       container.app = App;
//       container.workers = {
//         count: 'auto'
//       };
//
//       // eslint-disable-next-line no-new
//       new Daemonix(container);
//
//       assert.strictEqual(globalCluster.forkCount, globalOs?.cpus().length);
//     });
//   });
//
//   describe('worker', function () {
//     beforeEach(function () {
//       globalCluster.isMaster = false;
//     });
//
//     it('should instantiate, init and dinit App, once each', function (done) {
//       // eslint-disable-next-line no-new
//       new Daemonix(container);
//
//       globalProcess.emit('SIGTERM');
//       globalProcess.emit('SIGTERM');
//       globalProcess.emit('SIGINT');
//       globalProcess.emit('SIGTERM');
//       globalProcess.emit('SIGINT');
//       globalProcess.emit('SIGTERM');
//
//       realSetTimeout(function () {
//         try {
//           assert.strictEqual(AppEnv, 'testing');
//           assert.strictEqual(AppConstructorCount, 1);
//           assert.strictEqual(AppInitCount, 1);
//           assert.strictEqual(AppDinitCount, 1);
//           assert.strictEqual(globalProcess.exitCount, 1);
//
//           done();
//         } catch (e) {
//           done(e);
//         }
//       }, 100);
//     });
//
//     it('should instantiate, init and that is all', function () {
//       // eslint-disable-next-line no-new
//       new Daemonix(container);
//
//       globalProcess.emit('SIGINT');
//
//       assert.strictEqual(AppEnv, 'testing');
//       assert.strictEqual(AppConstructorCount, 1);
//       assert.strictEqual(AppInitCount, 1);
//       assert.strictEqual(AppDinitCount, 0);
//     });
//   });
// });
