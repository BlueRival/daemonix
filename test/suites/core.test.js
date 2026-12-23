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
    return realSetTimeout(func, 10);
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
      // a stuck worker does not exit, whatever signal it gets
      if (!this.stuck) {
        this.emit('exit');
      }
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
        self.workers[pid].process.stuck = self.stuckWorkers;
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

    // 'mock-exit' and 'mock-kill' tell a test that the call happened, so it never waits for time to pass
    GlobalProcess.prototype.exit = function (code) {
      this.exitCount++;
      this.lastExitCode = code;
      this.emit('mock-exit', code);
    };

    GlobalProcess.prototype.kill = function (pid, signal) {
      this.lastKillPid = pid;
      this.lastKillSignal = signal;
      this.emit('mock-kill', signal);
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

      it('should kill stuck workers and exit with 1 when a second signal arrives', async function () {
        const container = config.async ? containerAsync : containerCb;
        container.cluster.stuckWorkers = true;
        container.workers = { shutdownTimeout: 3600000 };
        const exited = new Promise(resolve =>
          globalProcess.once('mock-exit', resolve),
        );

        // eslint-disable-next-line no-new
        new Daemonix(container);

        globalProcess.emit('SIGTERM');
        assert.strictEqual(killCount, 2);
        globalProcess.emit('SIGTERM');
        assert.strictEqual(killCount, 4);

        assert.strictEqual(await exited, 1);
      });

      it('should kill stuck workers and exit with 1 when the shutdown timeout passes', async function () {
        const container = config.async ? containerAsync : containerCb;
        container.cluster.stuckWorkers = true;
        const exited = new Promise(resolve =>
          globalProcess.once('mock-exit', resolve),
        );

        // eslint-disable-next-line no-new
        new Daemonix(container);

        globalProcess.emit('SIGTERM');

        assert.strictEqual(await exited, 1);
        assert.strictEqual(killCount, 4);
      });

      it('should signal only the workers the cluster lists, not what that list inherits', async function () {
        const container = config.async ? containerAsync : containerCb;
        const signals = [];
        const inherited = {
          process: { kill: signal => signals.push(signal) },
        };
        cluster.workers = Object.create({ inherited });
        cluster.stuckWorkers = true;
        const exited = new Promise(resolve =>
          globalProcess.once('mock-exit', resolve),
        );

        // eslint-disable-next-line no-new
        new Daemonix(container);
        // the second signal kills the workers that are left
        globalProcess.emit('SIGTERM');
        globalProcess.emit('SIGTERM');

        assert.strictEqual(await exited, 1);
        assert.ok(killCount > 0);
        assert.deepStrictEqual(signals, []);
      });

      it('should listen on the process it runs in when none is passed in', function () {
        const container = config.async ? containerAsync : containerCb;
        delete container.process;
        const events = ['SIGINT', 'SIGTERM', 'uncaughtException'];
        const before = events.map(event => process.listeners(event));

        // eslint-disable-next-line no-new
        new Daemonix(container);
        const added = events.map((event, i) =>
          process
            .listeners(event)
            .filter(listener => !before[i].includes(listener)),
        );
        events.forEach((event, i) =>
          added[i].forEach(listener => process.off(event, listener)),
        );

        assert.deepStrictEqual(
          added.map(listeners => listeners.length),
          [1, 1, 1],
        );
      });

      it('should log an uncaught exception and shut down, by force if that fails', async function () {
        const container = config.async ? containerAsync : containerCb;
        const signals = [];
        const forced = new Promise(resolve =>
          globalProcess.on('mock-kill', signal => {
            signals.push(signal);
            if (signal === 'SIGKILL') {
              resolve();
            }
          }),
        );

        // eslint-disable-next-line no-new
        new Daemonix(container);

        globalProcess.emit('uncaughtException', new Error('boom'));
        await forced;

        assert.deepStrictEqual(signals, ['SIGTERM', 'SIGKILL']);
        assert.strictEqual(globalProcess.lastKillPid, globalProcess.pid);
        const logged = logEntries.map(entry => entry[1]);
        assert.ok(logged.includes('UNCAUGHT EXCEPTION: boom'));
      });

      it('should warn and keep running on an uncaught exception when restartOnException is false', function () {
        const container = config.async ? containerAsync : containerCb;
        container.workers = { restartOnException: false };
        const warnings = [];
        const consoleError = console.error;
        console.error = message => warnings.push(message);

        try {
          // eslint-disable-next-line no-new
          new Daemonix(container);
          globalProcess.emit('uncaughtException', new Error('boom'));
        } finally {
          console.error = consoleError;
        }

        assert.strictEqual(warnings.length, 2);
        assert.ok(
          warnings[0].startsWith(
            'DAEMONIX RUNNING WITH restartOnException set to FALSE',
          ),
        );
        assert.strictEqual(globalProcess.lastKillSignal, null);
      });

      it('should count the CPUs of this machine when no os or file reader is passed in', function () {
        const container = config.async ? containerAsync : containerCb;
        delete container.os;
        delete container.readFile;
        container.workers = { count: 'auto' };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.ok(container.cluster.forkCount >= 2);
        const logged = logEntries.map(entry => entry[1]);
        assert.ok(
          logged.some(message => message.startsWith('auto worker count: ')),
        );
      });

      it('should start one worker when the count is not a number above 0', function () {
        const container = config.async ? containerAsync : containerCb;
        container.workers = { count: 'many' };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.strictEqual(container.cluster.forkCount, 1);
      });

      it('should start and shut down without a log function', function () {
        const container = config.async ? containerAsync : containerCb;
        delete container.log;

        // eslint-disable-next-line no-new
        new Daemonix(container);
        globalProcess.emit('SIGTERM');

        assert.strictEqual(globalProcess.lastExitCode, 0);
      });

      it('should start through the entry point of the package', function () {
        const container = config.async ? containerAsync : containerCb;
        const daemonix = require('../../index');

        assert.strictEqual(daemonix.daemonix, daemonix);
        assert.strictEqual(daemonix.default, daemonix);
        assert.ok(daemonix(container) instanceof Daemonix);
        assert.strictEqual(container.cluster.forkCount, 2);
      });

      // resolves when the cluster has started this many workers in total
      const started = total =>
        new Promise(resolve => {
          cluster.on('fork', () => {
            if (cluster.forkCount === total) {
              resolve();
            }
          });
        });

      it('should restart the worker with a default config', async function () {
        const container = config.async ? containerAsync : containerCb;

        // eslint-disable-next-line no-new
        new Daemonix(container);

        const restarted = started(3);
        container.cluster.killWorker();
        await restarted;

        assert.strictEqual(lastSetTimeout, 1000);
        assert.strictEqual(container.cluster.exitCount, 1);
      });

      it('should restart the worker with a custom config', async function () {
        const container = config.async ? containerAsync : containerCb;
        container.app = config.async ? AppAsync : AppCB;
        container.workers = {
          count: 3,
          restartTimeout: 3000,
        };

        // eslint-disable-next-line no-new
        new Daemonix(container);

        const restarted = started(5);
        cluster.killWorker();
        cluster.killWorker();
        await restarted;

        assert.strictEqual(lastSetTimeout, 3000);
        assert.strictEqual(cluster.exitCount, 2);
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

      // An init or dinit method, in the form under test, that does one of: 'throw', 'report' an error, 'hang' and
      // never finish, or nothing special.
      const step = behavior =>
        config.async
          ? async function () {
              if (behavior === 'hang') {
                await new Promise(() => {});
              }
              if (behavior) {
                throw new Error(behavior);
              }
            }
          : function (done) {
              if (behavior === 'throw') {
                throw new Error(behavior);
              }
              if (behavior === 'report') {
                done(new Error(behavior));
              } else if (behavior !== 'hang') {
                done();
              }
            };

      const appWith = ({ init, dinit }) => {
        const App = function () {};
        App.prototype.init = step(init);
        App.prototype.dinit = step(dinit);
        return App;
      };

      [
        { name: 'init throws', init: 'throw', message: 'app init err: throw' },
        {
          name: 'init reports an error',
          init: 'report',
          message: 'app init err: report',
        },
        {
          name: 'dinit throws',
          dinit: 'throw',
          message: 'app dinit err: throw',
        },
        {
          name: 'dinit reports an error',
          dinit: 'report',
          message: 'app dinit err: report',
        },
        {
          name: 'dinit never finishes',
          dinit: 'hang',
          message: 'app.dinit() timed out',
        },
      ].forEach(({ name, init, dinit, message }) => {
        it(`should log it and exit with 0 when ${name}`, async function () {
          const container = config.async ? containerAsync : containerCb;
          container.app = appWith({ init, dinit });
          const exited = new Promise(resolve =>
            globalProcess.once('mock-exit', resolve),
          );

          // eslint-disable-next-line no-new
          new Daemonix(container);
          // a failed init shuts the worker down by itself
          if (!init) {
            globalProcess.emit('SIGTERM');
          }

          assert.strictEqual(await exited, 0);
          const logged = logEntries.map(entry => entry[1]);
          assert.ok(logged.includes(message), logged.join(', '));
        });
      });

      if (!config.async) {
        it('should exit once when dinit calls done twice', async function () {
          containerCb.app = appWith({});
          containerCb.app.prototype.dinit = done => {
            done();
            done();
          };

          // eslint-disable-next-line no-new
          new Daemonix(containerCb);
          globalProcess.emit('SIGTERM');

          assert.strictEqual(globalProcess.exitCount, 1);
        });
      }

      it('should not report a timeout for a dinit that finished', async function () {
        const container = config.async ? containerAsync : containerCb;
        const exited = new Promise(resolve =>
          globalProcess.once('mock-exit', resolve),
        );

        // eslint-disable-next-line no-new
        new Daemonix(container);
        globalProcess.emit('SIGTERM');
        await exited;
        // longer than the shutdown timeout, which is 10 ms here
        await new Promise(resolve => realSetTimeout(resolve, 30));

        const logged = logEntries.map(entry => entry[1]);
        assert.ok(!logged.includes('app.dinit() timed out'), logged.join(', '));
      });

      it('should give the app the environment development when NODE_ENV is not set', function () {
        const container = config.async ? containerAsync : containerCb;
        delete globalProcess.env.NODE_ENV;

        // eslint-disable-next-line no-new
        new Daemonix(container);

        assert.strictEqual(AppEnv, 'development');
      });

      it('should instantiate, init and dinit App, once each for multiple SIGTERM and SIGINT signals', async function () {
        const container = config.async ? containerAsync : containerCb;
        const exited = new Promise(resolve =>
          globalProcess.once('mock-exit', resolve),
        );

        // eslint-disable-next-line no-new
        new Daemonix(container);

        globalProcess.emit('SIGTERM');
        globalProcess.emit('SIGTERM');
        globalProcess.emit('SIGINT');
        globalProcess.emit('SIGTERM');
        globalProcess.emit('SIGINT');
        globalProcess.emit('SIGTERM');

        assert.strictEqual(await exited, 0);
        // one more turn of the event loop, so a second dinit or exit would have happened by now
        await new Promise(resolve => setImmediate(resolve));

        assert.strictEqual(AppEnv, 'testing');
        assert.strictEqual(AppConstructor, 1);
        assert.strictEqual(AppInit, 1);
        assert.strictEqual(AppDinit, 1);
        assert.strictEqual(globalProcess.exitCount, 1);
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
