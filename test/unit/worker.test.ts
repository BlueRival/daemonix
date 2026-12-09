import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  APP_STYLES,
  asyncApp,
  FIRST_MEMORY,
  PRIMARY_PID,
  promiseCallbacksHaveRun,
  untypedApp,
} from './mocks';
import { create, start } from './setup';
import { INIT_FINISHED, memoryProfile } from '../../src/messages';
import { IGNORED_SIGNALS } from '../../src/system';

const PROFILE_PERIOD = 2000;
const FIRST_PROFILE = memoryProfile(FIRST_MEMORY);

const SHUTDOWN_TIMEOUT = 30_000;

describe.each(APP_STYLES)('a worker process with %s', (_style, makeApp) => {
  it('starts the app and reports that it is a worker', async () => {
    const { daemonix, app, log } = create({ isPrimary: false, app: makeApp() });

    const type = await daemonix.run();

    assert.equal(type, daemonix.CONSTANTS.PROCESS_TYPES.WORKER);
    assert.deepEqual(app.calls, ['init']);
    assert.deepEqual(log.lines, [
      { level: 'info', message: 'worker started', meta: { pid: PRIMARY_PID } },
      { level: 'info', message: 'starting app.init()' },
      { level: 'info', message: 'finished app.init()' },
    ]);
  });

  it('starts no worker processes of its own', async () => {
    const { system } = await start({ isPrimary: false, app: makeApp() });

    assert.equal(system.cluster.forked.length, 0);
  });

  it('exits with code 1 when the app fails to start, without stopping it', async () => {
    const failure = new Error('no database');
    const app = makeApp({ init: failure });

    const { system, log } = await start({ isPrimary: false, app });

    assert.deepEqual(system.process.exits, [1]);
    assert.deepEqual(app.calls, ['init']);
    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message: 'app init err: no database',
      meta: failure.stack,
    });
  });

  it('tells the primary process that app.init() has finished', async () => {
    const { system } = await start({ isPrimary: false, app: makeApp() });

    // The text the README gives, written out, so a change to the message fails here.
    assert.deepEqual(system.process.sent, [
      FIRST_PROFILE,
      { daemonix: 'app.init() finished' },
    ]);
  });

  it('does not tell the primary process that app.init() finished when the app fails to start', async () => {
    const app = makeApp({ init: new Error('no database') });

    const { system } = await start({ isPrimary: false, app });

    assert.deepEqual(system.process.sent, [FIRST_PROFILE]);
  });

  it('sets no time limit of its own on app.init(): the primary process holds it', async () => {
    const { daemonix, system } = create({
      isPrimary: false,
      app: makeApp({ init: 'never' }),
    });

    void daemonix.run();
    await promiseCallbacksHaveRun();

    assert.deepEqual(system.timers.delays, []);
    assert.deepEqual(system.process.exits, []);
  });

  it('holds a shutdown that comes while the app starts to the shutdown timeout', async () => {
    const { daemonix, system, log } = create({
      isPrimary: false,
      app: makeApp({ init: 'never', dinit: 'never' }),
      workers: { shutdownTimeout: 900 },
    });
    void daemonix.run();
    await promiseCallbacksHaveRun();

    system.process.signal('SIGTERM');

    assert.deepEqual(system.timers.delays, [900]);
    assert.deepEqual(system.process.exits, []);
    assert.deepEqual(log.at('error'), []);
  });

  it('stops the app once on SIGTERM and exits with code 0', async () => {
    const { daemonix, system, app, log } = await start({
      isPrimary: false,
      app: makeApp(),
    });

    system.process.signal('SIGTERM');
    system.process.signal('SIGTERM');
    await daemonix.waitForShutdown();

    assert.deepEqual(app.calls, ['init', 'dinit']);
    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
    assert.deepEqual(system.timers.delays, []);
    assert.deepEqual(log.messages.slice(3), [
      'worker process handling SIGTERM signal',
      'starting app.dinit()',
      'worker process handling SIGTERM signal',
      'finished app.dinit()',
    ]);
  });

  it('ignores SIGINT, and waits for the SIGTERM of the primary', async () => {
    const { system, app, log } = await start({
      isPrimary: false,
      app: makeApp(),
    });

    system.process.signal('SIGINT');

    assert.deepEqual(app.calls, ['init']);
    assert.deepEqual(system.process.exits, []);
    assert.equal(log.messages.at(-1), 'worker process ignored SIGINT signal');
  });

  it.each(IGNORED_SIGNALS)(
    'ignores %s, and waits for the SIGTERM of the primary',
    async signal => {
      const { system, app, log } = await start({
        isPrimary: false,
        app: makeApp(),
      });

      system.process.signal(signal);

      assert.deepEqual(app.calls, ['init']);
      assert.deepEqual(system.process.exits, []);
      assert.equal(
        log.messages.at(-1),
        `worker process ignored ${signal} signal`,
      );
    },
  );

  it.each(IGNORED_SIGNALS)(
    'ignores %s while app.dinit() runs',
    async signal => {
      const { system, app, log } = await start({
        isPrimary: false,
        app: makeApp({ dinit: 'never' }),
      });
      system.process.signal('SIGTERM');

      system.process.signal(signal);

      assert.deepEqual(app.calls, ['init', 'dinit']);
      assert.deepEqual(system.process.exits, []);
      assert.equal(
        log.messages.at(-1),
        `worker process ignored ${signal} signal`,
      );
    },
  );

  it('ignores every signal whose default action ends a process, except SIGTERM, and those Node.js uses itself', () => {
    assert.deepEqual(IGNORED_SIGNALS, [
      'SIGHUP',
      'SIGQUIT',
      'SIGABRT',
      'SIGALRM',
      'SIGUSR2',
      'SIGVTALRM',
      'SIGXCPU',
      'SIGXFSZ',
      'SIGSYS',
      'SIGTRAP',
      'SIGIO',
      'SIGPWR',
      'SIGSTKFLT',
    ]);
  });

  it('exits with code 0 when the app fails to stop', async () => {
    const failure = new Error('socket stuck');
    const { daemonix, system, log } = await start({
      isPrimary: false,
      app: makeApp({ dinit: failure }),
    });

    system.process.signal('SIGTERM');
    await daemonix.waitForShutdown();

    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message: 'app dinit err: socket stuck',
      meta: failure.stack,
    });
  });

  it('exits when the app does not stop within the shutdown timeout', async () => {
    const { system, log } = await start({
      isPrimary: false,
      app: makeApp({ dinit: 'never' }),
    });

    system.process.signal('SIGTERM');
    assert.deepEqual(system.timers.delays, [SHUTDOWN_TIMEOUT]);
    assert.deepEqual(system.process.exits, []);
    system.timers.fire(SHUTDOWN_TIMEOUT);

    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
    assert.deepEqual(log.at('warning'), [
      'app.dinit() timed out, forcing shutdown',
    ]);
  });

  it('uses the shutdown timeout of the config', async () => {
    const { system } = await start({
      isPrimary: false,
      app: makeApp({ dinit: 'never' }),
      workers: { shutdownTimeout: 250 },
    });

    system.process.signal('SIGTERM');

    assert.deepEqual(system.timers.delays, [250]);
  });

  it('stops the app when stop() is called', async () => {
    const { daemonix, system, app } = await start({
      isPrimary: false,
      app: makeApp(),
    });

    await daemonix.stop();

    assert.deepEqual(app.calls, ['init', 'dinit']);
    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
  });

  it('exits at once with code 1 on an uncaught exception, without stopping the app', async () => {
    const { system, app, log } = await start({
      isPrimary: false,
      app: makeApp(),
    });
    const failure = new Error('undefined is not a function');

    system.process.throwUncaught(failure);

    assert.deepEqual(system.process.exits, [1]);
    assert.deepEqual(system.process.kills, []);
    assert.deepEqual(system.timers.delays, []);
    assert.deepEqual(app.calls, ['init']);
    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message: 'UNCAUGHT EXCEPTION: undefined is not a function',
      meta: failure.stack,
    });
  });

  it('keeps running after an uncaught exception when exitOnUncaughtException is off', async () => {
    const { system, log } = await start({
      isPrimary: false,
      app: makeApp(),
      exitOnUncaughtException: false,
    });

    system.process.throwUncaught(new Error('look at me in a debugger'));

    assert.deepEqual(system.process.kills, []);
    assert.deepEqual(system.process.exits, []);
    assert.equal(log.at('error').length, 3);
    assert.match(
      log.at('error')[0] ?? '',
      /exitOnUncaughtException set to FALSE/,
    );
    assert.match(
      log.at('error')[1] ?? '',
      /exitOnUncaughtException set to FALSE/,
    );
  });
});

describe('a worker process', () => {
  it('exits once when the app stops after the shutdown timeout', async () => {
    // Holds what ends the dinit that is waiting.
    const waitingDinits: (() => void)[] = [];
    const app = {
      calls: [],
      init: async (): Promise<void> => {},
      dinit: async (): Promise<void> => {
        await new Promise<void>(resolve => {
          waitingDinits.push(resolve);
        });
      },
    };
    const { system, log } = await start({ isPrimary: false, app });

    system.process.signal('SIGTERM');
    system.timers.fire(SHUTDOWN_TIMEOUT);
    const finished = log.waitFor('finished app.dinit()');
    assert.equal(waitingDinits.length, 1);
    for (const finishDinit of waitingDinits) {
      finishDinit();
    }
    await finished;
    await Promise.resolve();

    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
  });
});

const DONE_WITH_TEXT =
  "daemonix contract broken: app.init() called done with '0'. done takes no argument or null for success, or an Error for failure.";

describe('a worker process whose app breaks the contract', () => {
  it('logs how, with a stack trace, and exits at once with code 1 when init breaks it', () => {
    const app = untypedApp({
      init: done => {
        done('0');
      },
    });
    const { daemonix, system, log } = create({ isPrimary: false, app });

    // The run never reports: the process has ended.
    void daemonix.run();

    assert.deepEqual(system.process.exits, [1]);
    // No shutdown was started.
    assert.deepEqual(system.timers.delays, []);
    assert.deepEqual(log.messages, [
      'worker started',
      'starting app.init()',
      DONE_WITH_TEXT,
    ]);
    const { level, meta } = log.lines.at(-1) ?? {};
    assert.equal(level, 'error');
    assert.equal(
      typeof meta === 'string' &&
        meta.startsWith(`ContractError: ${DONE_WITH_TEXT}\n    at `),
      true,
    );
  });

  it('exits with code 1 also when exitOnUncaughtException is off', () => {
    const app = untypedApp({
      init: done => {
        done('0');
      },
    });
    const { daemonix, system } = create({
      isPrimary: false,
      app,
      exitOnUncaughtException: false,
    });

    void daemonix.run();

    assert.deepEqual(system.process.exits, [1]);
  });

  it('exits with code 1 when dinit breaks it', async () => {
    const app = untypedApp({ dinit: () => 42 });
    const { system, log } = await start({ isPrimary: false, app });

    system.process.signal('SIGTERM');

    assert.deepEqual(system.process.exits, [1]);
    assert.deepEqual(log.lines.at(-1)?.level, 'error');
    assert.deepEqual(
      log.messages.at(-1),
      'daemonix contract broken: app.dinit() returned 42. A method returns nothing and calls done, or it returns a Promise.',
    );
  });

  it('exits with code 1 when the app calls done again after init has finished', async () => {
    // Holds the done that init was given.
    const kept: (() => void)[] = [];
    const app = untypedApp({
      init: done => {
        kept.push(done);
        done();
      },
    });
    const { system, log } = await start({ isPrimary: false, app });
    assert.deepEqual(system.process.exits, []);

    for (const done of kept) {
      done();
    }

    assert.deepEqual(system.process.exits, [1]);
    assert.deepEqual(
      log.messages.at(-1),
      'daemonix contract broken: app.init() called done more than once. A method reports its outcome once.',
    );
  });

  it('handles what init throws after it called done as an uncaught exception', () => {
    const failure = new Error('thrown after done');
    const app = untypedApp({
      init: done => {
        done();
        throw failure;
      },
    });
    const { daemonix, system, log } = create({ isPrimary: false, app });

    void daemonix.run();

    assert.deepEqual(system.process.exits, [1]);
    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message:
        'UNCAUGHT EXCEPTION in app.init() after it called done: thrown after done',
      meta: failure.stack,
    });
  });

  it('logs what init throws after it called done, and keeps running, when exitOnUncaughtException is off', () => {
    const app = untypedApp({
      init: done => {
        done();
        throw new Error('thrown after done');
      },
    });
    const { daemonix, system, log } = create({
      isPrimary: false,
      exitOnUncaughtException: false,
      app,
    });

    void daemonix.run();

    assert.deepEqual(system.process.exits, []);
    assert.equal(
      log.at('error').at(-1),
      'UNCAUGHT EXCEPTION in app.init() after it called done: thrown after done',
    );
  });
});

const NOT_TOLD =
  'could not tell the primary process that app.init() finished, so it will end this worker when workers.initTimeout is up: ';

describe('a worker process that cannot tell the primary process that app.init() finished', () => {
  it('logs the error that Node.js reports, and keeps running', async () => {
    const failure = new Error('Channel closed');
    const { daemonix, system, log } = create({ isPrimary: false });
    system.process.sendOutcome = { reports: failure };

    await daemonix.run();

    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message: `${NOT_TOLD}Channel closed`,
      meta: failure.stack,
    });
    assert.deepEqual(system.process.exits, []);
  });

  it('logs the error that sending throws, and keeps running', async () => {
    const failure = new Error('cannot serialize');
    const { daemonix, system, log } = create({ isPrimary: false });
    system.process.sendOutcome = { throws: failure };

    await daemonix.run();

    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message: `${NOT_TOLD}cannot serialize`,
      meta: failure.stack,
    });
    assert.deepEqual(system.process.exits, []);
  });

  it('logs that this process has no channel to a primary process', async () => {
    const { daemonix, system, log } = create({ isPrimary: false });
    system.process.sendOutcome = 'no channel';

    await daemonix.run();

    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message: `${NOT_TOLD}this process has no channel to a primary process`,
    });
  });
});

describe('the memory profile a worker process sends to the primary process', () => {
  it('is sent once the worker starts, before app.init() runs', async () => {
    const { daemonix, system, app } = create({
      isPrimary: false,
      app: asyncApp({ init: 'never' }),
    });

    void daemonix.run();
    await promiseCallbacksHaveRun();

    assert.deepEqual(system.process.sent, [
      {
        daemonix: 'worker memory',
        heapUsedBytes: 20_000_000,
        heapLimitBytes: 2_100_000_000,
        oldSpaceUsedBytes: 15_000_000,
        oldSpaceLimitBytes: 2_000_000_000,
        externalBytes: 5_000_000,
        residentBytes: 60_000_000,
      },
    ]);
    assert.deepEqual(app.calls, ['init']);
  });

  it('is sent again every 2 seconds, with the memory of that moment', async () => {
    const { system } = await start({ isPrimary: false });
    assert.deepEqual(system.timers.periods, [PROFILE_PERIOD]);
    const later = {
      heapUsedBytes: 35_000_000,
      heapLimitBytes: 2_100_000_000,
      oldSpaceUsedBytes: 28_000_000,
      oldSpaceLimitBytes: 2_000_000_000,
      externalBytes: 7_000_000,
      residentBytes: 90_000_000,
    };

    system.memorySample = later;
    system.timers.firePeriod(PROFILE_PERIOD);
    system.timers.firePeriod(PROFILE_PERIOD);

    assert.deepEqual(system.process.sent, [
      FIRST_PROFILE,
      INIT_FINISHED,
      memoryProfile(later),
      memoryProfile(later),
    ]);
  });

  it('keeps being sent while the app stops', async () => {
    const { system } = await start({
      isPrimary: false,
      app: asyncApp({ dinit: 'never' }),
    });

    system.process.signal('SIGTERM');
    system.timers.firePeriod(PROFILE_PERIOD);

    assert.equal(system.process.sent.length, 3);
  });

  it('is logged as a warning when it cannot be sent, and the worker keeps running', async () => {
    const failure = new Error('Channel closed');
    const { daemonix, system, log } = create({ isPrimary: false });
    await daemonix.run();
    system.process.sendOutcome = { reports: failure };

    system.timers.firePeriod(PROFILE_PERIOD);

    assert.deepEqual(log.lines.at(-1), {
      level: 'warning',
      message:
        'could not send the memory profile of this worker to the primary process: Channel closed',
      meta: failure.stack,
    });
    assert.deepEqual(system.process.exits, []);
    assert.deepEqual(system.timers.periods, [PROFILE_PERIOD]);
  });
});

describe('a worker process whose primary process is gone', () => {
  const GONE =
    'the primary process is gone without stopping this worker, so it stops its app';

  it('logs it, stops the app, and exits with code 0', async () => {
    const { daemonix, system, app, log } = await start({ isPrimary: false });

    system.primaryGone();
    await daemonix.waitForShutdown();
    system.timers.passEventLoop();

    assert.deepEqual(app.calls, ['init', 'dinit']);
    assert.deepEqual(system.process.exits, [0]);
    assert.deepEqual(log.at('error'), [GONE]);
  });

  it('stops sending its memory profile, which nobody can receive', async () => {
    const { system } = await start({
      isPrimary: false,
      app: asyncApp({ dinit: 'never' }),
    });

    system.primaryGone();

    assert.deepEqual(system.timers.periods, []);
  });

  it('holds the app to the shutdown timeout', async () => {
    const { system, app } = await start({
      isPrimary: false,
      app: asyncApp({ dinit: 'never' }),
    });

    system.primaryGone();
    system.timers.fire(SHUTDOWN_TIMEOUT);
    system.timers.passEventLoop();

    assert.deepEqual(app.calls, ['init', 'dinit']);
    assert.deepEqual(system.process.exits, [0]);
  });

  it('keeps stopping the app it was already stopping, once', async () => {
    const { daemonix, system, app } = await start({ isPrimary: false });

    system.process.signal('SIGTERM');
    system.primaryGone();
    await daemonix.waitForShutdown();
    system.timers.passEventLoop();

    assert.deepEqual(app.calls, ['init', 'dinit']);
    assert.deepEqual(system.process.exits, [0]);
  });
});

// The line the kill from outside Node.js writes before it kills the worker.
function blocked(milliseconds: number): string {
  return `daemonix: app.dinit() blocked the event loop of worker ${String(PRIMARY_PID)} past workers.shutdownTimeout (${String(milliseconds)}ms), killing it`;
}

describe('the kill a worker process arms outside Node.js when it stops its app', () => {
  it('is armed on SIGTERM for 1 second after the shutdown timeout', async () => {
    const { system } = await start({
      isPrimary: false,
      app: asyncApp({ dinit: 'never' }),
    });

    system.process.signal('SIGTERM');

    assert.deepEqual(system.watchdogs, [
      {
        milliseconds: SHUTDOWN_TIMEOUT + 1000,
        line: blocked(SHUTDOWN_TIMEOUT),
      },
    ]);
  });

  it('is armed when the primary process is gone, with the shutdown timeout of the config', async () => {
    const { system } = await start({
      isPrimary: false,
      app: asyncApp({ dinit: 'never' }),
      workers: { shutdownTimeout: 500 },
    });

    system.primaryGone();

    assert.deepEqual(system.watchdogs, [
      { milliseconds: 1500, line: blocked(500) },
    ]);
  });

  it('is stopped once the app has stopped', async () => {
    const { daemonix, system } = await start({ isPrimary: false });

    system.process.signal('SIGTERM');
    await daemonix.waitForShutdown();

    assert.deepEqual(system.watchdogs, []);
  });

  it('is stopped when the worker ends itself at the shutdown timeout', async () => {
    const { system } = await start({
      isPrimary: false,
      app: asyncApp({ dinit: 'never' }),
    });

    system.process.signal('SIGTERM');
    system.timers.fire(SHUTDOWN_TIMEOUT);

    assert.deepEqual(system.watchdogs, []);
  });
});
