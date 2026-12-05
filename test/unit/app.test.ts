import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { callApp, parseApp } from '../../src/app';
import { NOT_AN_ERROR } from './fakes';

class App {
  async init(): Promise<void> {}
  async dinit(): Promise<void> {}
}

describe('parseApp', () => {
  it('returns the same instance, so its methods keep their own state', () => {
    const app = new App();

    assert.equal(parseApp(app), app);
  });

  it.each([
    ['nothing', undefined],
    ['a class in place of an instance', App],
    ['an object without dinit', { init: (): void => {} }],
    [
      'an object whose init is not a function',
      { init: 1, dinit: (): void => {} },
    ],
  ])('refuses %s', (_name, input) => {
    assert.throws(() => parseApp(input), {
      message: /^daemonix requires an App instance:/,
    });
  });
});

describe('callApp', () => {
  it('waits for the promise of an async method', async () => {
    let finished = false;

    await callApp(async () => {
      await Promise.resolve();
      finished = true;
    });

    assert.equal(finished, true);
  });

  it('waits for the callback of a callback method', async () => {
    let finished = false;

    await callApp(done => {
      setImmediate(() => {
        finished = true;
        done();
      });
    });

    assert.equal(finished, true);
  });

  it('takes null from a callback as success', async () => {
    await callApp(done => {
      done(null);
    });
  });

  it('fails with the error an async method rejects with', async () => {
    const failure = new Error('async failed');

    await assert.rejects(
      callApp(async () => {
        await Promise.reject(failure);
      }),
      failure,
    );
  });

  it('fails with the error a callback method passes', async () => {
    const failure = new Error('callback failed');

    await assert.rejects(
      callApp(done => {
        done(failure);
      }),
      failure,
    );
  });

  it('fails with what a callback method passes when that is not an Error', async () => {
    const calling = callApp(done => {
      done(NOT_AN_ERROR);
    });

    await assert.rejects(calling, caught => {
      assert.equal(caught, NOT_AN_ERROR);
      return true;
    });
  });

  it('fails with the error a method throws', async () => {
    const failure = new Error('thrown');

    await assert.rejects(
      callApp(() => {
        throw failure;
      }),
      failure,
    );
  });
});
