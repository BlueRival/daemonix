'use strict';

let assert = require('assert');
let Daemonix = require('../../lib/daemonix');
let EventEmitter = require('events').EventEmitter;
let nextPid = 100;

describe('Daemonix', function () {
  let AppCB = null;
  let AppAsync = null;
  let containerCb = null;
  let containerAsync = null;
  let logEntries = null;
  let files = null;
  let AppConstructor = null;
  let AppEnv = null;
  let AppInit = null;
  let AppDinit = null;
  let cluster = null;
  let os = null;
  let globalProcess = null;
  let lastSetTimeout = null;
  let realSetTimeout = setTimeout;
  let killCount;

  global.setTimeout = function (func, timeout) {
    lastSetTimeout = timeout;
    realSetTimeout(func, 10);
  };

  beforeEach(function () {
    logEntries = [];
    files = {};

    AppEnv = null;
    AppConstructor = 0;
    AppInit = 0;
    AppDinit = 0;
    killCount = 0;

    let Process = function (id) {
      EventEmitter.call(this);
      this.pid = id;
    };
    require('util').inherits(Process, EventEmitter);

    Process.prototype.kill = function () {
      killCount++;
      this.emit('exit');
    };

    AppCB = function (env) {
      AppEnv = env;
      AppConstructor++;
    };

    AppCB.prototype.init = function (done) {
      AppInit++;
      setImmediate(done, null);
    };

    AppCB.prototype.dinit = function (done) {
      AppDinit++;
      setImmediate(done, null);
    };

    AppAsync = function (env) {
      AppEnv = env;
      AppConstructor++;
    };

    AppAsync.prototype.init = async function () {
      AppInit++;
    };

    AppAsync.prototype.dinit = async function () {
      AppDinit++;
    };

    let scribe = function () {
      logEntries.push(arguments);
    };

    let Cluster = function () {
      EventEmitter.call(this);
      this.isMaster = true;
      this.workers = {};
      this.forkCount = 0;
      this.exitCount = 0;
    };
    require('util').inherits(Cluster, EventEmitter);

    Cluster.prototype.fork = function () {
      let self = this;
      self.forkCount++;

      (function (pid) {
        self.workers[pid] = {
          process: new Process(pid),
        };
        self.workers[pid].process.on('exit', function () {
          self.exitCount++;
          let worker = self.workers[pid];
          // the real cluster keeps a worker listed while its channel to the master is still open
          if (!self.keepExitedWorkers) {
            delete self.workers[pid];
          }
          self.emit('exit', worker);
        });

        self.emit('fork', self.workers[pid]);
      })(nextPid);

      nextPid++;
    };

    Cluster.prototype.workerCount = function () {
      let count = 0;

      for (let i in this.workers) {
        if (Object.prototype.hasOwnProperty.call(this.workers, i)) {
          count++;
        }
      }

      return count;
    };

    Cluster.prototype.killWorker = function () {
      for (let i in this.workers) {
        if (Object.prototype.hasOwnProperty.call(this.workers, i)) {
          let worker = this.workers[i];
          worker.process.kill();
          break;
        }
      }
    };

    cluster = new Cluster();

    os = {
      availableParallelism: function () {
        return this.cpuLength;
      },
      cpus: function () {
        return new Array(this.cpuLength).fill({});
      },
      cpuLength: 3,
    };

    let GlobalProcess = function () {
      EventEmitter.call(this);
      this.pid = 50;
      this.exitCount = 0;
      this.lastExitCode = null;
      this.lastKillPid = null;
      this.lastKillSignal = null;
      this.env = {
        NODE_ENV: 'testing',
      };
    };
    require('util').inherits(GlobalProcess, EventEmitter);

    GlobalProcess.prototype.exit = function (code) {
      this.exitCount++;
      this.lastExitCode = code;
    };

    GlobalProcess.prototype.kill = function (pid, signal) {
      this.lastKillPid = pid;
      this.lastKillSignal = signal;
    };

    globalProcess = new GlobalProcess();

    // reads the cgroup files a test set up; any other file is missing
    const readFile = path => {
      if (!(path in files)) {
        throw new Error('ENOENT: ' + path);
      }
      return files[path];
    };

    containerCb = {
      app: AppCB,
      cluster: cluster,
      os: os,
      readFile: readFile,
      process: globalProcess,
      log: scribe,
    };

    containerAsync = {
      app: AppAsync,
      cluster: cluster,
      os: os,
      readFile: readFile,
      process: globalProcess,
      log: scribe,
    };
  });

  [
    { async: true, name: 'AppAsync' },
    { async: false, name: 'AppCB' },
  ].forEach(config => {
    describe(`main ${config.name}`, function () {
      it('should work with a default config', function () {
        const container = config.async ? containerAsync : containerCb;

        // eslint-disable-next-line no-new
        new Daemonix(container);

        globalProcess.emit('SIGINT');

        globalProcess.emit('SIGTERM');

        assert.strictEqual(container.cluster.forkCount, 2);
        assert.strictEqual(container.cluster.exitCount, 2);
        assert.strictEqual(killCount, 2);
      });

      it('should exit once every worker has exited, even while the cluster still lists them', function () {
        const container = config.async ? containerAsync : containerCb;
        container.cluster.keepExitedWorkers = true;

        // eslint-disable-next-line no-new
        new Daemonix(container);

        globalProcess.emit('SIGTERM');

        assert.strictEqual(container.cluster.exitCount, 2);
        assert.strictEqual(globalProcess.exitCount, 1);
        assert.strictEqual(globalProcess.lastExitCode, 0);
      });

      it('should restart the worker with a default config', function (done) {
        const container = config.async ? containerAsync : containerCb;

        // eslint-disable-next-line no-new
        new Daemonix(container);

        container.cluster.killWorker();

        realSetTimeout(function () {
          try {
            assert.strictEqual(lastSetTimeout, 1000);
            lastSetTimeout = null;
            assert.strictEqual(container.cluster.forkCount, 3);
            assert.strictEqual(container.cluster.exitCount, 1);

            done();
          } catch (e) {
            done(e);
          }
        }, 500);
      });

      it('should restart the worker with a custom config', function (done) {
        const container = config.async ? containerAsync : containerCb;
        container.app = config.async ? AppAsync : AppCB;
        container.workers = {
          count: 3,
          restartTimeout: 3000,
        };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        cluster.killWorker();
        cluster.killWorker();

        realSetTimeout(function () {
          try {
            assert.strictEqual(lastSetTimeout, 3000);
            lastSetTimeout = null;
            assert.strictEqual(cluster.forkCount, 5);
            assert.strictEqual(cluster.exitCount, 2);

            done();
          } catch (e) {
            done(e);
          }
        }, 100);
      });

      it('should start the correct number of workers for specified count 1', function () {
        const container = config.async ? containerAsync : containerCb;
        container.app = config.async ? AppAsync : AppCB;
        container.workers = {
          count: 1,
        };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.strictEqual(cluster.forkCount, 1);
      });

      it('should start the correct number of workers for specified count 2', function () {
        const container = config.async ? containerAsync : containerCb;
        container.app = config.async ? AppAsync : AppCB;
        container.workers = {
          count: 2,
        };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.strictEqual(cluster.forkCount, 2);
      });

      it('should start the correct number of workers for specified count > 2', function () {
        const container = config.async ? containerAsync : containerCb;
        container.app = config.async ? AppAsync : AppCB;
        container.workers = {
          count: 7,
        };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.strictEqual(cluster.forkCount, 7);
      });

      it('should start the correct number of workers for auto count and cpus < 2', function () {
        os.cpuLength = 1;
        const container = config.async ? containerAsync : containerCb;
        container.app = config.async ? AppAsync : AppCB;
        container.workers = {
          count: 'auto',
        };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.strictEqual(cluster.forkCount, 2);
      });

      it('should start the correct number of workers for auto count and cpus == 2', function () {
        os.cpuLength = 2;
        const container = config.async ? containerAsync : containerCb;
        container.app = config.async ? AppAsync : AppCB;
        container.workers = {
          count: 'auto',
        };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.strictEqual(cluster.forkCount, 2);
      });
      it('should start the correct number of workers for auto count and cpus > 2', function () {
        os.cpuLength = 9;
        const container = config.async ? containerAsync : containerCb;
        container.app = config.async ? AppAsync : AppCB;
        container.workers = {
          count: 'auto',
        };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.strictEqual(cluster.forkCount, 9);
      });

      it('should start workers for the CPU limit of the container, not the cores of the host', function () {
        os.cpuLength = 16;
        files['/proc/self/cgroup'] = '0::/\n';
        files['/sys/fs/cgroup/cpu.max'] = '300000 100000\n';
        const container = config.async ? containerAsync : containerCb;
        container.app = config.async ? AppAsync : AppCB;
        container.workers = {
          count: 'auto',
        };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.strictEqual(cluster.forkCount, 3);
        const logged = logEntries.map(entry => entry[1]);
        assert.ok(logged.includes('auto worker count: 3 (cgroup quota)'));
      });

      it('should use a numeric count as given under a CPU limit', function () {
        files['/proc/self/cgroup'] = '0::/\n';
        files['/sys/fs/cgroup/cpu.max'] = '100000 100000\n';
        const container = config.async ? containerAsync : containerCb;
        container.app = config.async ? AppAsync : AppCB;
        container.workers = {
          count: 3,
        };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.strictEqual(cluster.forkCount, 3);
      });
    });

    describe(`worker ${config.name}`, function () {
      beforeEach(function () {
        cluster.isMaster = false;
      });

      it('should instantiate, init and dinit App, once each for multiple SIGTERM and SIGINT signals', function (done) {
        const container = config.async ? containerAsync : containerCb;

        // eslint-disable-next-line no-new
        new Daemonix(container);

        globalProcess.emit('SIGTERM');
        globalProcess.emit('SIGTERM');
        globalProcess.emit('SIGINT');
        globalProcess.emit('SIGTERM');
        globalProcess.emit('SIGINT');
        globalProcess.emit('SIGTERM');

        realSetTimeout(function () {
          try {
            assert.strictEqual(AppEnv, 'testing');
            assert.strictEqual(AppConstructor, 1);
            assert.strictEqual(AppInit, 1);
            assert.strictEqual(AppDinit, 1);
            assert.strictEqual(globalProcess.exitCount, 1);

            done();
          } catch (e) {
            done(e);
          }
        }, 100);
      });

      it('should instantiate, init and that is all for only SIGINT signal', function () {
        const container = config.async ? containerAsync : containerCb;
        // eslint-disable-next-line no-new
        new Daemonix(container);

        globalProcess.emit('SIGINT');

        assert.strictEqual(AppEnv, 'testing');
        assert.strictEqual(AppConstructor, 1);
        assert.strictEqual(AppInit, 1);
        assert.strictEqual(AppDinit, 0);
      });
    });
  });
});
