import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { PRIMARY_PID, type FakeWorker } from './fakes';
import { create, start } from './setup';

const RESTART_TIMEOUT = 1000;
const SHUTDOWN_TIMEOUT = 30_000;

// The files of a container whose CPU limit is this many CPUs (cgroup v2).
function cpuLimit(cpus: number): Readonly<Record<string, string>> {
  return {
    '/proc/self/cgroup': '0::/\n',
    '/sys/fs/cgroup/cpu.max': `${String(cpus * 100_000)} 100000\n`,
  };
}

function signalsOf(
  workers: readonly FakeWorker[],
): readonly (readonly string[])[] {
  return workers.map(worker => worker.signals);
}

describe('the primary process: starting workers', () => {
  it('starts the workers and reports that it is the primary', async () => {
    const { daemonix, system, app, log } = create({
      isPrimary: true,
      workers: { count: 3 },
    });

    const type = await daemonix.run();

    assert.equal(type, daemonix.CONSTANTS.PROCESS_TYPES.PRIMARY);
    assert.equal(system.cluster.forked.length, 3);
    assert.deepEqual(app.calls, []);
    assert.deepEqual(log.lines, [
      { level: 'info', message: 'primary started', meta: { pid: PRIMARY_PID } },
      { level: 'info', message: 'worker 100 started' },
      { level: 'info', message: 'worker 101 started' },
      { level: 'info', message: 'worker 102 started' },
    ]);
  });

  it('starts one worker for each CPU by default', async () => {
    const { system, log } = await start({ isPrimary: true, cores: 8 });

    assert.equal(system.cluster.forked.length, 8);
    assert.equal(
      log.messages[1],
      'auto worker count: 8 (availableParallelism)',
    );
  });

  it('starts one worker for each CPU of a CPU limit, a part of a CPU counting as one', async () => {
    const { system, log } = await start({
      isPrimary: true,
      cores: 16,
      files: cpuLimit(2.5),
    });

    assert.equal(system.cluster.forked.length, 3);
    assert.equal(log.messages[1], 'auto worker count: 3 (cgroup quota)');
  });

  it('starts 2 workers on 1 CPU with auto', async () => {
    const { system, log } = await start({
      isPrimary: true,
      cores: 16,
      files: cpuLimit(1),
      workers: { count: 'auto' },
    });

    assert.equal(system.cluster.forked.length, 2);
    assert.equal(log.messages[1], 'auto worker count: 2 (cgroup quota)');
  });

  it('starts exactly the count that is given, also 1', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });

    assert.equal(system.cluster.forked.length, 1);
  });
});

describe('the primary process: a worker that dies', () => {
  it('starts a new worker after the restart timeout', async () => {
    const { system, log } = await start({
      isPrimary: true,
      workers: { count: 2 },
    });
    const [first] = system.cluster.forked;
    assert.ok(first !== undefined);

    system.cluster.exit(first);

    assert.equal(system.cluster.forked.length, 2);
    assert.deepEqual(system.timers.delays, [RESTART_TIMEOUT]);
    assert.deepEqual(log.at('warning'), [
      'worker 100 exited unexpectedly, restarting in 1000ms',
    ]);

    system.timers.fire(RESTART_TIMEOUT);

    assert.equal(system.cluster.forked.length, 3);
    assert.deepEqual(system.process.exits, []);
  });

  it('uses the restart timeout of the config', async () => {
    const { system } = await start({
      isPrimary: true,
      workers: { count: 1, restartTimeout: 50 },
    });

    system.cluster.exitAll();

    assert.deepEqual(system.timers.delays, [50]);
  });

  it('starts no new worker when a shutdown began during the restart timeout', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 2 } });
    const [first] = system.cluster.forked;
    assert.ok(first !== undefined);

    system.cluster.exit(first);
    system.process.signal('SIGTERM');
    system.timers.fire(RESTART_TIMEOUT);

    assert.equal(system.cluster.forked.length, 2);
  });
});

describe.each(['SIGINT', 'SIGTERM'] as const)(
  'the primary process: shutdown on %s',
  signal => {
    it('stops every worker, then exits with code 0', async () => {
      const { daemonix, system, log } = await start({
        isPrimary: true,
        workers: { count: 2 },
      });

      system.process.signal(signal);

      assert.deepEqual(signalsOf(system.cluster.forked), [
        ['SIGTERM'],
        ['SIGTERM'],
      ]);
      assert.deepEqual(system.timers.delays, [SHUTDOWN_TIMEOUT]);
      assert.deepEqual(system.process.exits, []);

      system.cluster.exitAll();
      await daemonix.waitForShutdown();

      system.timers.passEventLoop();
      assert.deepEqual(system.process.exits, [0]);
      assert.deepEqual(system.process.kills, []);
      assert.deepEqual(system.timers.delays, []);
      assert.deepEqual(system.detached, []);
      assert.deepEqual(log.messages.slice(3), [
        `primary process received ${signal} signal`,
        'signaled worker 100 with SIGTERM',
        'signaled worker 101 with SIGTERM',
        'worker 100 shutdown',
        'worker 101 shutdown',
        'workers exited, shutting down daemonix',
      ]);
    });

    it('kills the workers and itself on a second signal', async () => {
      const { system } = await start({
        isPrimary: true,
        workers: { count: 2 },
      });

      system.process.signal(signal);
      system.process.signal(signal);

      assert.deepEqual(signalsOf(system.cluster.forked), [
        ['SIGTERM', 'SIGKILL'],
        ['SIGTERM', 'SIGKILL'],
      ]);
      assert.deepEqual(system.process.kills, [
        { pid: PRIMARY_PID, signal: 'SIGKILL' },
      ]);
    });
  },
);

describe('the primary process: shutdown', () => {
  it('kills the workers and itself when they do not exit within the shutdown timeout', async () => {
    const { system } = await start({
      isPrimary: true,
      workers: { count: 2, shutdownTimeout: 500 },
    });
    const [first] = system.cluster.forked;
    assert.ok(first !== undefined);

    system.process.signal('SIGTERM');
    system.cluster.exit(first);
    system.timers.fire(500);

    assert.deepEqual(signalsOf(system.cluster.forked), [
      ['SIGTERM'],
      ['SIGTERM', 'SIGKILL'],
    ]);
    assert.deepEqual(system.process.kills, [
      { pid: PRIMARY_PID, signal: 'SIGKILL' },
    ]);
    assert.deepEqual(system.process.exits, []);
  });

  it('exits once every worker has exited, even while the cluster still lists them', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 2 } });

    system.process.signal('SIGTERM');
    for (const worker of system.cluster.forked) {
      system.cluster.exitButStayListed(worker);
    }

    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
  });

  it('exits at once when no worker is running', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });

    system.cluster.exitAll();
    system.process.signal('SIGTERM');

    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
    assert.deepEqual(system.timers.delays, [RESTART_TIMEOUT]);
  });

  it('signals only the workers the cluster lists', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 2 } });
    const [first, second] = system.cluster.forked;
    assert.ok(first !== undefined && second !== undefined);
    system.cluster.workers = { gone: undefined, [String(second.pid)]: second };

    system.process.signal('SIGTERM');

    assert.deepEqual(signalsOf(system.cluster.forked), [[], ['SIGTERM']]);
  });

  it('signals no worker when the cluster has no list of workers', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });
    system.cluster.workers = undefined;

    system.process.signal('SIGTERM');

    assert.deepEqual(signalsOf(system.cluster.forked), [[]]);
    assert.deepEqual(system.timers.delays, [SHUTDOWN_TIMEOUT]);
  });

  it('stops every worker when stop() is called', async () => {
    const { daemonix, system } = await start({
      isPrimary: true,
      workers: { count: 2 },
    });

    const stopped = daemonix.stop();
    system.cluster.exitAll();
    await stopped;

    assert.deepEqual(signalsOf(system.cluster.forked), [
      ['SIGTERM'],
      ['SIGTERM'],
    ]);
    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
  });
});

describe('the primary process: an uncaught exception', () => {
  const failure = new Error('primary broke');

  it('stops the workers gracefully, then starts a new primary with the same command line', async () => {
    const { daemonix, system, log } = await start({
      isPrimary: true,
      workers: { count: 2 },
    });

    system.process.throwUncaught(failure);

    assert.deepEqual(signalsOf(system.cluster.forked), [
      ['SIGTERM'],
      ['SIGTERM'],
    ]);
    assert.deepEqual(system.detached, []);
    assert.deepEqual(system.process.exits, []);
    assert.deepEqual(system.process.kills, []);

    system.cluster.exitAll();
    await daemonix.waitForShutdown();

    assert.deepEqual(system.detached, [
      {
        command: '/usr/bin/node',
        args: [
          '--max-old-space-size=768',
          '/srv/app/server.js',
          '--port',
          '8080',
        ],
      },
    ]);
    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
    assert.deepEqual(log.lines[3], {
      level: 'error',
      message: 'UNCAUGHT EXCEPTION: primary broke',
      meta: failure.stack,
    });
    assert.equal(log.messages.at(-1), 'starting a new primary process');
  });

  it('starts no new worker for one that exits while it restarts', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 2 } });
    const [first] = system.cluster.forked;
    assert.ok(first !== undefined);

    system.process.throwUncaught(failure);
    system.cluster.exit(first);

    assert.deepEqual(system.timers.delays, [SHUTDOWN_TIMEOUT]);
    assert.equal(system.cluster.forked.length, 2);
  });

  it('kills the workers that do not exit in time, and still starts a new primary', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });

    system.process.throwUncaught(failure);
    system.timers.fire(SHUTDOWN_TIMEOUT);

    assert.deepEqual(signalsOf(system.cluster.forked), [
      ['SIGTERM', 'SIGKILL'],
    ]);
    assert.equal(system.detached.length, 1);
    assert.deepEqual(system.process.kills, [
      { pid: PRIMARY_PID, signal: 'SIGKILL' },
    ]);
  });

  it('starts no new primary when a signal asks it to stop while it restarts', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });

    system.process.throwUncaught(failure);
    system.process.signal('SIGTERM');

    assert.deepEqual(system.detached, []);
    assert.deepEqual(system.process.kills, [
      { pid: PRIMARY_PID, signal: 'SIGKILL' },
    ]);
  });

  it('starts no new primary when it was already shutting down', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });

    system.process.signal('SIGTERM');
    system.process.throwUncaught(failure);

    assert.deepEqual(system.detached, []);
    assert.deepEqual(signalsOf(system.cluster.forked), [
      ['SIGTERM', 'SIGKILL'],
    ]);
    assert.deepEqual(system.process.kills, [
      { pid: PRIMARY_PID, signal: 'SIGKILL' },
    ]);
  });

  it('starts one new primary when a second exception follows the first', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });

    system.process.throwUncaught(failure);
    system.process.throwUncaught(failure);

    assert.equal(system.detached.length, 1);
    assert.deepEqual(system.process.kills, [
      { pid: PRIMARY_PID, signal: 'SIGKILL' },
    ]);
  });

  it('keeps running when restartOnException is off', async () => {
    const { system } = await start({
      isPrimary: true,
      workers: { count: 1, restartOnException: false },
    });

    system.process.throwUncaught(failure);

    assert.deepEqual(signalsOf(system.cluster.forked), [[]]);
    assert.deepEqual(system.detached, []);
    assert.deepEqual(system.process.exits, []);
  });
});
