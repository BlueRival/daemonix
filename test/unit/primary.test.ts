import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import type { WorkersConfig } from '../../src/config';
import type { Daemonix } from '../../src/daemonix';
import { INIT_FINISHED } from '../../src/messages';
import {
  NOT_AN_ERROR,
  PRIMARY_PID,
  promiseCallbacksHaveRun,
  type MockWorker,
} from './mocks';
import { create, start, type Started } from './setup';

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
  workers: readonly MockWorker[],
): readonly (readonly string[])[] {
  return workers.map(worker => worker.signals);
}

// A primary process whose only worker could not be started. Node.js has not reported
// that yet: it does so after fork() has returned.
async function startWithoutWorker(): Promise<
  Started & { readonly failed: MockWorker }
> {
  const started = create({ isPrimary: true, workers: { count: 1 } });
  started.system.cluster.forkOutcome = 'cannot start';
  await started.daemonix.run();
  const [failed] = started.system.cluster.forked;
  assert.ok(failed !== undefined);
  return { ...started, failed };
}

const GIB = 1024 ** 3;

// The mock was started with a heap limit of about 1.9 GB, so 8 workers need about 20 GB.
describe('the primary process: memory for the workers', () => {
  it.each([
    ['an automatic count', 'auto', 12, 'warning'],
    ['a fixed count', 8, 12, 'warning'],
    ['an automatic count', 'auto', 8, 'error'],
    ['a fixed count', 8, 8, 'error'],
  ] as const)(
    'logs once, before the workers start, that %s (%s) has too little with %i GB, at level %s',
    async (_name, count, gib, level) => {
      const { system, log } = await start({
        isPrimary: true,
        cores: 8,
        workers: { count },
        systemBytes: gib * GIB,
      });
      const [first] = system.cluster.forked;
      assert.ok(first !== undefined);
      system.cluster.exit(first);
      system.timers.fire(RESTART_TIMEOUT);

      const lines = log.lines.filter(line =>
        line.message.startsWith('too little memory for 8 workers: '),
      );
      assert.deepEqual(
        lines.map(line => line.level),
        [level],
      );
      assert.ok(
        log.messages.indexOf(lines[0]?.message ?? '') <
          log.messages.indexOf('worker 100 started'),
      );
      assert.equal(system.cluster.forked.length, 9);
    },
  );

  it('logs nothing about memory when there is enough', async () => {
    const { log } = await start({ isPrimary: true, workers: { count: 2 } });
    assert.deepEqual(log.at('warning'), []);
  });

  it('logs nothing about memory in a worker', async () => {
    const { log } = await start({ isPrimary: false, systemBytes: 1 });
    assert.deepEqual([...log.at('warning'), ...log.at('error')], []);
  });
});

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

  it('logs the auto count once, at level info, also when a worker is replaced', async () => {
    const { system, log } = await start({ isPrimary: true, cores: 2 });
    const [first] = system.cluster.forked;
    assert.ok(first !== undefined);

    system.cluster.exit(first);
    system.timers.fire(RESTART_TIMEOUT);

    assert.equal(system.cluster.forked.length, 3);
    assert.deepEqual(
      log.lines.filter(line => line.message.startsWith('auto worker count')),
      [
        {
          level: 'info',
          message: 'auto worker count: 2 (availableParallelism)',
        },
      ],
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

describe('the primary process: a worker that cannot be started', () => {
  // What Node.js reports when the system has no room for one more process.
  const noRoom = new Error('spawn /usr/bin/node EAGAIN');
  const TRYING_AGAIN =
    'a worker could not be started, trying again in 1000ms: spawn /usr/bin/node EAGAIN';

  it('logs the error, keeps running, and tries again after the restart timeout', async () => {
    const { system, log, failed } = await startWithoutWorker();

    system.cluster.reportFailedStart(failed, noRoom);

    assert.deepEqual(log.lines.slice(1), [
      { level: 'error', message: TRYING_AGAIN, meta: noRoom.stack },
    ]);
    assert.deepEqual(system.timers.delays, [RESTART_TIMEOUT]);

    system.cluster.forkOutcome = 'starts';
    system.timers.fire(RESTART_TIMEOUT);

    assert.equal(log.messages.at(-1), 'worker 101 started');
    assert.deepEqual(system.timers.delays, []);
    assert.deepEqual(system.process.exits, []);
    assert.deepEqual(system.process.kills, []);
  });

  it('starts one new worker, not two, when an exit is reported after the error', async () => {
    const { system, log, failed } = await startWithoutWorker();

    system.cluster.reportFailedStart(failed, noRoom);
    system.cluster.exit(failed);

    assert.deepEqual(system.timers.delays, [RESTART_TIMEOUT]);
    assert.deepEqual(log.at('warning'), []);
  });

  it('logs a later error of the same worker, and starts nothing more for it', async () => {
    const { system, log, failed } = await startWithoutWorker();
    system.cluster.reportFailedStart(failed, noRoom);
    const later = new Error('channel closed');

    failed.emit('error', later);

    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message:
        'a worker that could not be started reported an error: channel closed',
      meta: later.stack,
    });
    assert.deepEqual(system.timers.delays, [RESTART_TIMEOUT]);
  });

  it('finishes a shutdown without waiting for a worker that could not be started', async () => {
    const { daemonix, system, log, failed } = await startWithoutWorker();

    system.process.signal('SIGTERM');
    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, []);

    system.cluster.reportFailedStart(failed, noRoom);
    await daemonix.waitForShutdown();

    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
    assert.deepEqual(failed.signals, []);
    assert.deepEqual(log.messages.slice(1), [
      'primary process received SIGTERM signal',
      'a worker could not be started: spawn /usr/bin/node EAGAIN',
      'workers exited, shutting down daemonix',
    ]);
    assert.deepEqual(system.timers.delays, []);
  });

  it('reports that it runs, and tries again, when the cluster throws the error at the start', async () => {
    const { daemonix, system, log } = create({
      isPrimary: true,
      workers: { count: 2, restartTimeout: 50 },
    });
    const line = {
      level: 'error',
      message:
        'a worker could not be started, trying again in 50ms: spawn /usr/bin/node EAGAIN',
      meta: noRoom.stack,
    };
    system.cluster.forkOutcome = noRoom;

    const type = await daemonix.run();

    assert.equal(type, daemonix.CONSTANTS.PROCESS_TYPES.PRIMARY);
    assert.deepEqual(log.lines.slice(1), [line, line]);
    assert.deepEqual(system.timers.delays, [50, 50]);

    system.cluster.forkOutcome = 'starts';
    system.timers.fire(50);
    system.timers.fire(50);

    assert.equal(system.cluster.forked.length, 2);
    assert.deepEqual(system.timers.delays, []);
  });

  it('tries again when the cluster throws a value that is not an Error while it replaces a worker that died', async () => {
    const { system, log } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });
    system.cluster.exitAll();
    system.cluster.fork = () => {
      throw NOT_AN_ERROR;
    };

    system.timers.fire(RESTART_TIMEOUT);

    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message:
        "a worker could not be started, trying again in 1000ms: a value that is not an Error was thrown: { name: 'NotAnError', message: 'only looks like an Error' }",
    });
    assert.deepEqual(system.timers.delays, [RESTART_TIMEOUT]);
    assert.deepEqual(system.process.exits, []);
  });

  it('keeps running when the cluster throws the error while it replaces a worker that died', async () => {
    const { system, log } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });
    system.cluster.exitAll();
    system.cluster.forkOutcome = noRoom;

    system.timers.fire(RESTART_TIMEOUT);

    assert.deepEqual(log.at('error'), [TRYING_AGAIN]);
    assert.deepEqual(system.timers.delays, [RESTART_TIMEOUT]);
    assert.deepEqual(system.process.exits, []);
  });
});

describe('the primary process: an error of a worker that runs', () => {
  it('logs the error, and still counts the worker as running', async () => {
    const { system, log } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });
    const [worker] = system.cluster.forked;
    assert.ok(worker !== undefined);
    // What Node.js reports when a signal could not be sent to the worker.
    const notAllowed = new Error('kill EPERM');

    worker.emit('error', notAllowed);

    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message: 'worker 100 reported an error: kill EPERM',
      meta: notAllowed.stack,
    });
    assert.deepEqual(system.timers.delays, []);

    system.process.signal('SIGTERM');
    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, []);
  });

  it('logs what a worker reports as an error when that is not an Error', async () => {
    const { system, log } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });
    const [worker] = system.cluster.forked;
    assert.ok(worker !== undefined);

    worker.emit('error', null);

    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message:
        'worker 100 reported an error: a value that is not an Error was thrown: null',
    });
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
    system.cluster.workers = { gone: undefined, second };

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

describe('the primary process: a signal that cannot be sent', () => {
  // What Node.js throws when the system does not take the signal.
  const refused = new Error('kill EINVAL');

  it('logs the error, signals the other workers, and sets the shutdown timeout, when sending throws', async () => {
    const { system, log } = await start({
      isPrimary: true,
      workers: { count: 2 },
    });
    const [first] = system.cluster.forked;
    assert.ok(first !== undefined);
    first.signalsFailWith(refused);

    system.process.signal('SIGTERM');

    assert.deepEqual(signalsOf(system.cluster.forked), [[], ['SIGTERM']]);
    assert.deepEqual(log.lines.slice(-2), [
      {
        level: 'error',
        message: 'worker 100 could not be signaled with SIGTERM: kill EINVAL',
        meta: refused.stack,
      },
      { level: 'info', message: 'signaled worker 101 with SIGTERM' },
    ]);
    assert.deepEqual(system.timers.delays, [SHUTDOWN_TIMEOUT]);
    assert.deepEqual(system.process.exits, []);
  });

  it('kills the other workers and itself after the shutdown timeout, when killing a worker throws', async () => {
    const { system } = await start({
      isPrimary: true,
      workers: { count: 2, shutdownTimeout: 500 },
    });
    const [first] = system.cluster.forked;
    assert.ok(first !== undefined);
    first.signalsFailWith(refused);

    system.process.signal('SIGTERM');
    system.timers.fire(500);

    assert.deepEqual(signalsOf(system.cluster.forked), [
      [],
      ['SIGTERM', 'SIGKILL'],
    ]);
    assert.deepEqual(system.process.kills, [
      { pid: PRIMARY_PID, signal: 'SIGKILL' },
    ]);
  });

  it('logs a warning, and not that the worker was signaled, when the signal was not sent', async () => {
    const { system, log } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });
    const [worker] = system.cluster.forked;
    assert.ok(worker !== undefined);
    worker.signalsAreNotSent();

    system.process.signal('SIGTERM');

    assert.deepEqual(log.lines.at(-1), {
      level: 'warning',
      message:
        'worker 100 was not signaled with SIGTERM: its process has exited, or the signal could not be sent',
    });
    assert.deepEqual(worker.signals, []);
  });
});

describe('the primary process: an uncaught exception', () => {
  const failure = new Error('primary broke');

  it('logs the exception, stops the workers with SIGTERM, and exits with code 1 once they have exited', async () => {
    const { system, log } = await start({
      isPrimary: true,
      workers: { count: 2 },
    });

    system.process.throwUncaught(failure);

    assert.deepEqual(log.lines.slice(-3), [
      {
        level: 'error',
        message: 'UNCAUGHT EXCEPTION: primary broke',
        meta: failure.stack,
      },
      { level: 'info', message: 'signaled worker 100 with SIGTERM' },
      { level: 'info', message: 'signaled worker 101 with SIGTERM' },
    ]);
    assert.deepEqual(signalsOf(system.cluster.forked), [
      ['SIGTERM'],
      ['SIGTERM'],
    ]);
    assert.deepEqual(system.process.exits, []);

    system.cluster.exitAll();
    system.timers.passEventLoop();

    assert.deepEqual(system.process.exits, [1]);
    assert.deepEqual(system.process.kills, []);
    assert.deepEqual(system.cluster.forked.length, 2);
  });

  it('kills the workers that are still running when the shutdown timeout is up, and exits with code 1', async () => {
    const { system } = await start({
      isPrimary: true,
      workers: { count: 2, shutdownTimeout: 500 },
    });

    system.process.throwUncaught(failure);
    system.timers.fire(500);

    assert.deepEqual(signalsOf(system.cluster.forked), [
      ['SIGTERM', 'SIGKILL'],
      ['SIGTERM', 'SIGKILL'],
    ]);
    assert.deepEqual(system.process.exits, [1]);
    assert.deepEqual(system.process.kills, []);
  });

  it('kills the workers also when the exception comes during a shutdown whose timeout is then up', async () => {
    const { system } = await start({
      isPrimary: true,
      workers: { count: 1, shutdownTimeout: 500 },
    });

    system.process.signal('SIGTERM');
    system.process.throwUncaught(failure);
    system.timers.fire(500);

    assert.deepEqual(signalsOf(system.cluster.forked), [
      ['SIGTERM', 'SIGKILL'],
    ]);
    assert.deepEqual(system.process.exits, [1]);
    assert.deepEqual(system.process.kills, []);
  });

  it('kills the workers and exits with code 1 on a signal to stop while it waits for them', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });

    system.process.throwUncaught(failure);
    system.process.signal('SIGTERM');

    assert.deepEqual(signalsOf(system.cluster.forked), [
      ['SIGTERM', 'SIGKILL'],
    ]);
    assert.deepEqual(system.process.exits, [1]);
    assert.deepEqual(system.process.kills, []);
  });

  it('kills the workers and exits with code 1 on a second uncaught exception while it waits for them', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });

    system.process.throwUncaught(failure);
    system.process.throwUncaught(failure);

    assert.deepEqual(signalsOf(system.cluster.forked), [
      ['SIGTERM', 'SIGKILL'],
    ]);
    assert.deepEqual(system.process.exits, [1]);
    assert.deepEqual(system.process.kills, []);
  });

  it('keeps the shutdown that was going on, and exits with code 1 when it is finished', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });

    system.process.signal('SIGTERM');
    system.process.throwUncaught(failure);

    assert.deepEqual(signalsOf(system.cluster.forked), [['SIGTERM']]);
    assert.deepEqual(system.process.exits, []);

    system.cluster.exitAll();
    system.timers.passEventLoop();

    assert.deepEqual(system.process.exits, [1]);
  });

  it('exits at once with code 1 when the shutdown has finished and only the exit is left', async () => {
    const { system } = await start({ isPrimary: true, workers: { count: 1 } });

    system.process.signal('SIGTERM');
    system.cluster.exitAll();
    system.process.throwUncaught(failure);

    assert.deepEqual(system.process.exits, [1]);
  });

  it('exits with code 1 once the event loop has passed when no worker runs', async () => {
    const { system } = await startWithoutWorker();
    system.cluster.forkOutcome = 'cannot start';
    const [failed] = system.cluster.forked;
    assert.ok(failed !== undefined);
    system.cluster.reportFailedStart(failed, new Error('no room'));

    system.process.throwUncaught(failure);
    system.timers.passEventLoop();

    assert.deepEqual(system.process.exits, [1]);
  });

  it('logs the warning at the start and at each uncaught exception when exitOnUncaughtException is off', async () => {
    const warning =
      'DAEMONIX RUNNING WITH exitOnUncaughtException set to FALSE. THIS SHOULD ONLY BE USED FOR DEBUG AND TESTING. DO NOT RUN THIS IN PRODUCTION.';
    const { system, log } = await start({
      isPrimary: true,
      exitOnUncaughtException: false,
      workers: { count: 1 },
    });

    system.process.throwUncaught(failure);
    system.process.throwUncaught(failure);

    assert.deepEqual(log.at('error'), [
      warning,
      warning,
      `UNCAUGHT EXCEPTION: ${failure.message}`,
      warning,
      `UNCAUGHT EXCEPTION: ${failure.message}`,
    ]);
  });

  it('keeps running when exitOnUncaughtException is off', async () => {
    const { system } = await start({
      isPrimary: true,
      exitOnUncaughtException: false,
      workers: { count: 1 },
    });

    system.process.throwUncaught(failure);

    assert.deepEqual(signalsOf(system.cluster.forked), [[]]);
    assert.deepEqual(system.process.exits, []);
  });
});

const INIT_TIMEOUT = 30_000;

function initTimedOut(pid: number, milliseconds = INIT_TIMEOUT): string {
  return `worker ${String(pid)} did not finish app.init() within ${String(milliseconds)}ms, killing it. If app.init() needs longer, raise workers.initTimeout.`;
}

// A primary process with one worker whose app.init() has not finished.
async function startWithInitWaiting(
  workers: WorkersConfig = {},
): Promise<Started & { readonly worker: MockWorker }> {
  const started = create({
    isPrimary: true,
    workers: { count: 1, ...workers },
  });
  started.system.cluster.initFinishes = false;
  await started.daemonix.run();
  const [worker] = started.system.cluster.forked;
  assert.ok(worker !== undefined);
  return { ...started, worker };
}

describe('the primary process: a worker whose app.init() does not finish', () => {
  it('kills the worker after the init timeout, and replaces it once it has exited', async () => {
    const { system, log, worker } = await startWithInitWaiting();
    assert.deepEqual(system.timers.delays, [INIT_TIMEOUT]);

    system.timers.fire(INIT_TIMEOUT);

    assert.deepEqual(worker.signals, ['SIGKILL']);
    assert.deepEqual(log.lines.slice(-2), [
      { level: 'error', message: initTimedOut(100) },
      { level: 'info', message: 'signaled worker 100 with SIGKILL' },
    ]);
    system.cluster.exit(worker);
    system.timers.fire(RESTART_TIMEOUT);
    assert.equal(system.cluster.forked.length, 2);
  });

  it('uses the init timeout of the config', async () => {
    const { system, log } = await startWithInitWaiting({ initTimeout: 250 });

    assert.deepEqual(system.timers.delays, [250]);
    system.timers.fire(250);

    assert.deepEqual(log.at('error'), [initTimedOut(100, 250)]);
  });

  it('stops the timer when the worker reports that app.init() has finished', async () => {
    const { system, worker } = await startWithInitWaiting();

    // The text the README gives, written out, so a change to the message fails here.
    system.cluster.send(worker, { daemonix: 'app.init() finished' });

    assert.deepEqual(system.timers.delays, []);
    assert.deepEqual(worker.signals, []);
  });

  it('leaves the timer running for every message that is not exactly the one of Daemonix', async () => {
    const { system, worker } = await startWithInitWaiting();

    for (const message of [
      { daemonix: 'app.init() finished', more: true },
      { daemonix: 'app.init() started' },
      'app.init() finished',
      null,
    ]) {
      system.cluster.send(worker, message);
    }

    assert.deepEqual(system.timers.delays, [INIT_TIMEOUT]);
  });

  it('stops only the timer of the worker that reported', async () => {
    const { system } = await startWithInitWaiting({ count: 2 });
    const [, second] = system.cluster.forked;
    assert.ok(second !== undefined);

    system.cluster.send(second, INIT_FINISHED);
    system.timers.fire(INIT_TIMEOUT);

    assert.deepEqual(signalsOf(system.cluster.forked), [['SIGKILL'], []]);
  });

  it('stops the timer when the worker exits before app.init() has finished', async () => {
    const { system, worker } = await startWithInitWaiting();

    system.cluster.exit(worker);

    assert.deepEqual(system.timers.delays, [RESTART_TIMEOUT]);
  });

  it('stops the timers when a shutdown begins, which has its own time limit', async () => {
    const { daemonix, system } = await startWithInitWaiting();

    void daemonix.stop();

    assert.deepEqual(system.timers.delays, [SHUTDOWN_TIMEOUT]);
  });

  it('sets no timer for a worker that could not be started', async () => {
    const { system, failed } = await startWithoutWorker();

    system.cluster.reportFailedStart(failed, new Error('EAGAIN'));

    assert.deepEqual(system.timers.delays, [RESTART_TIMEOUT]);
  });
});

// Notes the name of each method whose promise settled, either way.
function noteReports(daemonix: Daemonix): readonly string[] {
  const reported: string[] = [];
  const note = (method: string) => () => {
    reported.push(method);
  };
  daemonix.stop().then(note('stop'), note('stop'));
  daemonix
    .waitForShutdown()
    .then(note('waitForShutdown'), note('waitForShutdown'));
  return reported;
}

describe('the primary process: a forced shutdown or a failure', () => {
  it('reports nothing to stop() or waitForShutdown() when a second signal kills the workers', async () => {
    const started = await start({ isPrimary: true, workers: { count: 2 } });
    const reported = noteReports(started.daemonix);

    started.system.process.signal('SIGTERM');
    await promiseCallbacksHaveRun();

    assert.deepEqual(started.system.process.kills, [
      { pid: PRIMARY_PID, signal: 'SIGKILL' },
    ]);
    assert.deepEqual(reported, []);
  });

  it('reports nothing to stop() or waitForShutdown() when workers.shutdownTimeout kills the workers', async () => {
    const started = await start({
      isPrimary: true,
      workers: { count: 2, shutdownTimeout: 500 },
    });
    const reported = noteReports(started.daemonix);

    started.system.timers.fire(500);
    await promiseCallbacksHaveRun();

    assert.deepEqual(started.system.process.kills, [
      { pid: PRIMARY_PID, signal: 'SIGKILL' },
    ]);
    assert.deepEqual(reported, []);
  });

  it('reports nothing to stop() or waitForShutdown() when an uncaught exception ends the process', async () => {
    const started = await start({ isPrimary: true, workers: { count: 2 } });
    const reported = noteReports(started.daemonix);

    started.system.process.throwUncaught(new Error('primary broke'));
    started.system.cluster.exitAll();
    started.system.timers.passEventLoop();
    await promiseCallbacksHaveRun();

    assert.deepEqual(started.system.process.exits, [1]);
    assert.deepEqual(reported, []);
  });
});
