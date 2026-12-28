import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import DefaultExport, {
  CONSTANTS,
  Daemonix,
  type Types,
} from '../../src/index';
import ImportEntry, * as importEntry from '../../src/index.mjs';
import type { Unchecked } from '../../src/validate';
import {
  asyncApp,
  MockSystem,
  NOT_AN_ERROR,
  promiseCallbacksHaveRun,
} from './mocks';
import { create, start } from './setup';

// The methods of Daemonix that take a callback.
const METHODS = ['run', 'stop', 'waitForShutdown'] as const;

// Calls a method the way code written in JavaScript can: nothing checks the argument.
function callUntyped(
  daemonix: Daemonix,
  method: (typeof METHODS)[number],
  given: Unchecked,
): string {
  // typeof: 'undefined' for nothing, 'object' for a promise.
  return typeof Reflect.apply(daemonix[method], daemonix, [given]);
}

describe('Daemonix', () => {
  it('is the default export and a named export', () => {
    assert.equal(DefaultExport, Daemonix);
  });

  it('is the same class for import as for require', () => {
    assert.equal(ImportEntry, Daemonix);
    assert.equal(importEntry.Daemonix, Daemonix);
    assert.equal(importEntry.CONSTANTS, CONSTANTS);
  });

  it('names the two kinds of process', () => {
    const { daemonix } = create({ isPrimary: true });

    assert.deepEqual(CONSTANTS.PROCESS_TYPES, { PRIMARY: 0, WORKER: 1 });
    assert.equal(daemonix.CONSTANTS.PROCESS_TYPES, CONSTANTS.PROCESS_TYPES);
  });

  it('takes an app whose methods are written as a class', () => {
    class App implements Types.App {
      async init(): Promise<void> {}
      dinit(done: (error?: Error | null) => void): void {
        done();
      }
    }

    assert.ok(new Daemonix(new App()) instanceof Daemonix);
  });

  it('refuses an app without init and dinit', () => {
    // Constructed the way code written in JavaScript can: nothing checks the argument.
    assert.throws(
      () => {
        Reflect.construct(Daemonix, [{}]);
      },
      { message: /^daemonix requires an App instance:/ },
    );
  });

  it('refuses a config that is not valid', () => {
    const config = { workers: { count: 0 } };

    assert.throws(() => new Daemonix(asyncApp(), config), {
      message: /^daemonix config is not valid:\n {2}workers\.count: /,
    });
  });

  it('does nothing before run() is called', () => {
    const { system, log, app } = create({ isPrimary: true });

    assert.deepEqual(log.lines, []);
    assert.deepEqual(app.calls, []);
    assert.equal(system.cluster.forked.length, 0);
    assert.equal(system.process.listenerCount('SIGTERM'), 0);
  });

  it('runs only once', async () => {
    const { daemonix, system } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });

    await assert.rejects(daemonix.run(), {
      message: 'daemonix can run only once in a process',
    });
    assert.equal(system.cluster.forked.length, 1);
  });

  it('warns at the start when exitOnUncaughtException is off', async () => {
    const { log } = await start({
      isPrimary: true,
      exitOnUncaughtException: false,
      workers: { count: 1 },
    });

    assert.equal(log.at('error').length, 1);
    assert.match(
      log.at('error')[0] ?? '',
      /exitOnUncaughtException set to FALSE/,
    );
  });

  it('exits when stop() is called before run()', async () => {
    const { daemonix, system, log } = create({ isPrimary: true });

    await daemonix.stop();

    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
    assert.deepEqual(log.at('warning'), [
      'stop() was called before run(), exiting',
    ]);
  });

  it('reports at once from waitForShutdown() when it is not running', async () => {
    const { daemonix } = create({ isPrimary: true });

    await assert.doesNotReject(daemonix.waitForShutdown());
  });

  it('exits one pass of the event loop after it told those who wait, so their code runs first', async () => {
    const { daemonix, system } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });

    const stopped = daemonix.stop();
    system.cluster.exitAll();
    await stopped;
    await daemonix.waitForShutdown();

    assert.deepEqual(system.process.exits, []);
    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [0]);
  });

  it('tells everyone who waits for the shutdown', async () => {
    const { daemonix, system } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });

    const waiting = [daemonix.waitForShutdown(), daemonix.waitForShutdown()];
    system.process.signal('SIGTERM');
    system.cluster.exitAll();

    assert.deepEqual(await Promise.all(waiting), [undefined, undefined]);
  });
});

describe('Daemonix with callbacks', () => {
  it('reports the kind of process from run()', async () => {
    const { daemonix } = create({ isPrimary: true, workers: { count: 1 } });

    const reported = await new Promise<
      readonly [Error | null, number | undefined]
    >(resolve => {
      daemonix.run((error, type) => {
        resolve([error, type]);
      });
    });

    assert.deepEqual(reported, [null, CONSTANTS.PROCESS_TYPES.PRIMARY]);
  });

  it('returns nothing from a method given a callback', async () => {
    const { daemonix, system } = create({
      isPrimary: true,
      workers: { count: 1 },
    });
    // Called untyped: the types say void, and this checks the value itself.
    const returned: string[] = [];

    await new Promise<void>(resolve => {
      returned.push(
        callUntyped(daemonix, 'run', () => {
          resolve();
        }),
      );
    });
    const reported = new Promise<void>(resolve => {
      returned.push(
        callUntyped(daemonix, 'stop', () => {}),
        callUntyped(daemonix, 'waitForShutdown', () => {
          resolve();
        }),
      );
    });
    system.cluster.exitAll();
    await reported;

    assert.deepEqual(returned, ['undefined', 'undefined', 'undefined']);
  });

  it('reports the error of a second run()', async () => {
    const { daemonix } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });

    const error = await new Promise<Error | null>(resolve => {
      daemonix.run(resolve);
    });

    assert.equal(error?.message, 'daemonix can run only once in a process');
  });

  it('reports a failure that is not an Error as an Error', async () => {
    const { daemonix, system } = create({
      isPrimary: true,
      workers: { count: 1 },
    });
    // Code outside Daemonix may throw anything, also a value that is not an Error.
    system.cluster.on = () => {
      throw NOT_AN_ERROR;
    };

    const error = await new Promise<Error | null>(resolve => {
      daemonix.run(resolve);
    });

    assert.ok(error instanceof Error);
    assert.equal(
      error.message,
      "a value that is not an Error was thrown: { name: 'NotAnError', message: 'only looks like an Error' }",
    );
  });

  it('reports from stop() and from waitForShutdown() when the workers have exited', async () => {
    const { daemonix, system } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });

    const stopped = new Promise<Error | null>(resolve => {
      daemonix.stop(resolve);
    });
    const waited = new Promise<Error | null>(resolve => {
      daemonix.waitForShutdown(resolve);
    });
    system.cluster.exitAll();

    assert.deepEqual(await Promise.all([stopped, waited]), [null, null]);
  });
});

describe('Daemonix: a method given something that is not a callback', () => {
  it.each(METHODS)(
    '%s() throws a ContractError that shows what it was given',
    method => {
      const { daemonix } = create({ isPrimary: true, workers: { count: 1 } });

      assert.throws(
        () => {
          callUntyped(daemonix, method, 'yes');
        },
        {
          name: 'ContractError',
          message: `daemonix contract broken: ${method}() was called with 'yes'. ${method}() takes a callback function, or no argument.`,
        },
      );
    },
  );

  it('takes null for something that is not a callback', () => {
    const { daemonix } = create({ isPrimary: true, workers: { count: 1 } });

    assert.throws(
      () => {
        callUntyped(daemonix, 'run', null);
      },
      {
        name: 'ContractError',
        message:
          'daemonix contract broken: run() was called with null. run() takes a callback function, or no argument.',
      },
    );
  });

  it.each(METHODS)('%s() starts nothing', method => {
    const { daemonix, system, log } = create({
      isPrimary: true,
      workers: { count: 1 },
    });

    assert.throws(() => {
      callUntyped(daemonix, method, 42);
    });

    assert.deepEqual(log.lines, []);
    assert.deepEqual(system.cluster.forked, []);
    assert.deepEqual(system.timers.delays, []);
    assert.deepEqual(system.process.exits, []);
  });

  it('runs all the same when it is called correctly afterwards', async () => {
    const { daemonix } = create({ isPrimary: true, workers: { count: 1 } });

    assert.throws(() => {
      callUntyped(daemonix, 'run', 'yes');
    });

    assert.equal(await daemonix.run(), CONSTANTS.PROCESS_TYPES.PRIMARY);
  });
});

const callbackFailure = new Error('the callback failed');

function throwsFailure(): never {
  throw callbackFailure;
}

async function rejectsWithFailure(): Promise<void> {
  await Promise.reject(callbackFailure);
}

// Code written in JavaScript can throw any value, also one that is not an Error.
function throwsWhatIsNotAnError(): never {
  throw NOT_AN_ERROR;
}

async function resolvesWithValue(): Promise<number> {
  return await Promise.resolve(42);
}

describe('Daemonix: a callback that fails', () => {
  it.each(METHODS)(
    'logs what the callback given to %s() threw, with where it was thrown, and exits with code 1',
    async method => {
      const { daemonix, system, log } = create({
        isPrimary: true,
        workers: { count: 1 },
      });

      callUntyped(daemonix, method, throwsFailure);
      await promiseCallbacksHaveRun();

      // The primary process logs that it signals its workers after the exception.
      assert.deepEqual(log.at('error'), [
        `UNCAUGHT EXCEPTION in the callback given to ${method}(): the callback failed`,
      ]);
      assert.deepEqual(
        log.lines.find(line => line.level === 'error'),
        {
          level: 'error',
          message: `UNCAUGHT EXCEPTION in the callback given to ${method}(): the callback failed`,
          meta: callbackFailure.stack,
        },
      );
      // The primary process exits once its workers have exited.
      system.cluster.exitAll();
      system.timers.passEventLoop();
      assert.deepEqual(system.process.exits.at(0), 1);
    },
  );

  it.each(METHODS)(
    'does the same when the callback given to %s() returns a promise that is rejected',
    async method => {
      const { daemonix, system, log } = create({
        isPrimary: true,
        workers: { count: 1 },
      });

      callUntyped(daemonix, method, rejectsWithFailure);
      await promiseCallbacksHaveRun();

      // The primary process logs that it signals its workers after the exception.
      assert.deepEqual(log.at('error'), [
        `UNCAUGHT EXCEPTION in the callback given to ${method}(): the callback failed`,
      ]);
      assert.deepEqual(
        log.lines.find(line => line.level === 'error'),
        {
          level: 'error',
          message: `UNCAUGHT EXCEPTION in the callback given to ${method}(): the callback failed`,
          meta: callbackFailure.stack,
        },
      );
      // The primary process exits once its workers have exited.
      system.cluster.exitAll();
      system.timers.passEventLoop();
      assert.deepEqual(system.process.exits.at(0), 1);
    },
  );

  it('shows what the callback threw when that is not an Error', async () => {
    const { daemonix, system, log } = create({ isPrimary: true });

    callUntyped(daemonix, 'waitForShutdown', throwsWhatIsNotAnError);
    await promiseCallbacksHaveRun();

    assert.deepEqual(log.lines, [
      {
        level: 'error',
        message:
          "UNCAUGHT EXCEPTION in the callback given to waitForShutdown(): a value that is not an Error was thrown: { name: 'NotAnError', message: 'only looks like an Error' }",
      },
    ]);
    assert.deepEqual(system.process.exits, [1]);
  });

  it('logs it and keeps running when exitOnUncaughtException is off', async () => {
    const { daemonix, system, log } = create({
      isPrimary: true,
      exitOnUncaughtException: false,
      workers: { count: 1 },
    });

    callUntyped(daemonix, 'run', throwsFailure);
    await promiseCallbacksHaveRun();

    assert.deepEqual(log.lines.at(-1), {
      level: 'error',
      message:
        'UNCAUGHT EXCEPTION in the callback given to run(): the callback failed',
      meta: callbackFailure.stack,
    });
    assert.deepEqual(system.process.exits, []);
  });

  it.each([
    ['a value', (): number => 42],
    ['a promise that resolves with a value', resolvesWithValue],
  ])(
    'does not look at what a callback returns: %s',
    async (_what, callback) => {
      const { daemonix, system, log } = create({ isPrimary: true });

      callUntyped(daemonix, 'waitForShutdown', callback);
      await promiseCallbacksHaveRun();

      assert.deepEqual(log.lines, []);
      assert.deepEqual(system.process.exits, []);
    },
  );
});

describe('Daemonix: an uncaught exception', () => {
  it.each([
    ['the primary process', true],
    ['a worker process', false],
  ])(
    'logs a thrown value that is not an Error, and exits with code 1, in %s',
    async (_kind, isPrimary) => {
      const { system, log } = await start({ isPrimary });

      system.process.throwUncaught(null);

      assert.deepEqual(
        log.lines.find(line => line.level === 'error'),
        {
          level: 'error',
          message:
            'UNCAUGHT EXCEPTION: a value that is not an Error was thrown: null',
        },
      );
      // The primary process exits once its workers have exited.
      system.cluster.exitAll();
      system.timers.passEventLoop();
      assert.deepEqual(system.process.exits, [1]);
    },
  );
});

function logsNothing(): void {}

describe('Daemonix: the log function', () => {
  const uncaught = new Error('boom');

  it('uses its own when the config gives none: only the lines of level error, each one JSON object on the error stream', async () => {
    const system = new MockSystem({ isPrimary: true });
    const daemonix = new Daemonix(
      asyncApp(),
      { workers: { count: 1 } },
      system,
    );

    // The start of the primary process and of its worker log at level info: nothing is written.
    await daemonix.run();
    system.process.throwUncaught(uncaught);

    assert.deepEqual(system.errors, [
      JSON.stringify({
        source: 'daemonix',
        level: 'error',
        pid: 1,
        message: 'UNCAUGHT EXCEPTION: boom',
        stack: uncaught.stack,
      }),
    ]);
    // The primary process exits once its workers have exited.
    system.cluster.exitAll();
    system.timers.passEventLoop();
    assert.deepEqual(system.process.exits, [1]);
  });

  it('writes nothing itself when the config gives a log function that does nothing', async () => {
    const system = new MockSystem({ isPrimary: true });
    const daemonix = new Daemonix(
      asyncApp(),
      { log: logsNothing, workers: { count: 1 } },
      system,
    );

    await daemonix.run();
    system.process.throwUncaught(uncaught);

    // The primary process exits once its workers have exited.
    system.cluster.exitAll();
    system.timers.passEventLoop();
    assert.deepEqual(system.errors, []);
    assert.deepEqual(system.process.exits, [1]);
  });

  it('does not wait for a promise from the log function: a worker exits while every line is still pending', async () => {
    const system = new MockSystem({ isPrimary: false });
    const pending: string[] = [];
    // The types say a log function returns nothing. Code in JavaScript can still give one
    // that returns a promise, and this one never settles: a line it would write later is lost.
    const neverSettles = async (_level: string, message: string) => {
      pending.push(message);
      await new Promise<void>(() => {});
    };
    const config = { log: neverSettles };
    const daemonix = new Daemonix(asyncApp(), config, system);

    await daemonix.run();
    system.process.signal('SIGTERM');
    await daemonix.waitForShutdown();
    system.timers.passEventLoop();

    assert.deepEqual(system.process.exits, [0]);
    assert.ok(pending.includes('starting app.dinit()'));
  });
});

describe('Daemonix: a log function that fails', () => {
  const failure = new Error('disk full');
  const lost = (line: string): string =>
    `daemonix: the log function (config.log) failed: ${String(failure.stack)}\n` +
    `daemonix: the line it did not log: ${line}`;

  it('replaces a worker that died all the same, and writes the line to the error stream', async () => {
    const { system, log } = await start({
      isPrimary: true,
      workers: { count: 1 },
    });
    log.failure = failure;

    system.cluster.exitAll();

    assert.deepEqual(system.timers.delays, [1000]);
    assert.deepEqual(system.errors, [
      lost('warning: worker 100 exited unexpectedly, restarting in 1000ms'),
    ]);
    assert.deepEqual(system.process.exits, []);
  });

  it.each([
    ['the primary process', true],
    ['a worker process', false],
  ])(
    'still exits with code 1 on an uncaught exception in %s',
    async (_kind, isPrimary) => {
      const { system, log } = await start({ isPrimary });
      const uncaught = new Error('boom');
      log.failure = failure;

      system.process.throwUncaught(uncaught);

      assert.deepEqual(
        system.errors.at(0),
        [lost(`error: UNCAUGHT EXCEPTION: boom\n${String(uncaught.stack)}`)].at(
          0,
        ),
      );
      // The primary process exits once its workers have exited.
      system.cluster.exitAll();
      system.timers.passEventLoop();
      assert.deepEqual(system.process.exits, [1]);
    },
  );
});
