import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import DefaultExport, {
  CONSTANTS,
  Daemonix,
  type Types,
} from '../../src/index';
import ImportEntry, * as importEntry from '../../src/index.mjs';
import { asyncApp } from './fakes';
import { create, start } from './setup';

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
    assert.throws(() => new Daemonix(JSON.parse('{}')), {
      message: /^daemonix requires an App instance:/,
    });
  });

  it('refuses a config that is not valid', () => {
    const config = JSON.parse('{"workers":{"count":"4"}}');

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

  it('warns at the start when restartOnException is off', async () => {
    const { log } = await start({
      isPrimary: true,
      workers: { count: 1, restartOnException: false },
    });

    assert.equal(log.at('error').length, 1);
    assert.match(log.at('error')[0] ?? '', /restartOnException set to FALSE/);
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

    await daemonix.waitForShutdown();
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
    const thrown: string = 'the cluster is broken';
    system.cluster.fork = () => {
      throw thrown;
    };

    const error = await new Promise<Error | null>(resolve => {
      daemonix.run(resolve);
    });

    assert.ok(error instanceof Error);
    assert.equal(error.message, 'the cluster is broken');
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
