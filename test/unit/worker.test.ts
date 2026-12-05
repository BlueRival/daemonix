import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { APP_STYLES, NOT_AN_ERROR, PRIMARY_PID } from './fakes';
import { create, start } from './setup';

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

  it('keeps running after an uncaught exception when restartOnException is off', async () => {
    const { system, log } = await start({
      isPrimary: false,
      app: makeApp(),
      workers: { restartOnException: false },
    });

    system.process.throwUncaught(new Error('look at me in a debugger'));

    assert.deepEqual(system.process.kills, []);
    assert.deepEqual(system.process.exits, []);
    assert.equal(log.at('error').length, 3);
    assert.match(log.at('error')[0] ?? '', /restartOnException set to FALSE/);
    assert.match(log.at('error')[1] ?? '', /restartOnException set to FALSE/);
  });
});

// Code written in JavaScript can fail with any value, also one that is not an Error.
const NOT_AN_ERROR_SHOWN =
  "a value that is not an Error was thrown: { name: 'NotAnError', message: 'only looks like an Error' }";

describe('a worker process', () => {
  it.each(APP_STYLES)(
    'exits with code 1 and logs the value when %s fails to start with a value that is not an Error',
    async (_style, makeApp) => {
      const app = makeApp({ init: NOT_AN_ERROR });

      const { system, log } = await start({ isPrimary: false, app });

      assert.deepEqual(system.process.exits, [1]);
      assert.deepEqual(log.lines.at(-1), {
        level: 'error',
        message: `app init err: ${NOT_AN_ERROR_SHOWN}`,
      });
    },
  );

  it.each(APP_STYLES)(
    'logs the value when %s fails to stop with a value that is not an Error',
    async (_style, makeApp) => {
      const app = makeApp({ dinit: NOT_AN_ERROR });
      const { daemonix, system, log } = await start({ isPrimary: false, app });

      system.process.signal('SIGTERM');
      await daemonix.waitForShutdown();

      assert.deepEqual(log.lines.at(-1), {
        level: 'error',
        message: `app dinit err: ${NOT_AN_ERROR_SHOWN}`,
      });
      system.timers.passEventLoop();
      assert.deepEqual(system.process.exits, [0]);
    },
  );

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
