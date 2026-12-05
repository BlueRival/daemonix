import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { callTrapped, follow, invoke } from '../../src/outside';
import type { Unchecked } from '../../src/parse';
import {
  NOT_AN_ERROR,
  promiseCallbacksHaveRun,
  promiseWithThen,
  type Settle,
} from './fakes';

const failure = new Error('failed outside');

function throwsFailure(): never {
  throw failure;
}

async function rejectsWithFailure(): Promise<void> {
  await Promise.reject(failure);
}

// How a followed value ended, once every promise callback has run: nothing while it is open.
interface Followed {
  readonly resolved: readonly Unchecked[];
  readonly rejected: readonly Unchecked[];
}

async function followed(value: Unchecked): Promise<Followed> {
  const resolved: Unchecked[] = [];
  const rejected: Unchecked[] = [];
  follow(value).then(
    (result: Unchecked) => {
      resolved.push(result);
    },
    (reason: Unchecked) => {
      rejected.push(reason);
    },
  );
  await promiseCallbacksHaveRun();
  return { resolved, rejected };
}

// What callTrapped handed to `failed`, once every promise callback has run.
async function trapped(call: () => Unchecked): Promise<readonly Unchecked[]> {
  const failed: Unchecked[] = [];
  callTrapped(thrown => {
    failed.push(thrown);
  }, call);
  await promiseCallbacksHaveRun();
  return failed;
}

describe('invoke', () => {
  it('gives the value the code returned', () => {
    assert.deepEqual(
      invoke(() => 42),
      { threw: false, value: 42 },
    );
  });

  it('gives the value the code threw, and does not throw', () => {
    assert.deepEqual(invoke(throwsFailure), { threw: true, value: failure });
  });

  it('calls the code with the given arguments', () => {
    assert.deepEqual(
      invoke((first: number, second: number) => first - second, 44, 2),
      { threw: false, value: 42 },
    );
  });
});

describe('follow', () => {
  it('resolves with a value that is not a promise', async () => {
    assert.deepEqual(await followed(42), { resolved: [42], rejected: [] });
  });

  it('resolves with what a promise resolves with', async () => {
    assert.deepEqual(await followed(Promise.resolve('ready')), {
      resolved: ['ready'],
      rejected: [],
    });
  });

  it('is rejected with what a promise is rejected with', async () => {
    assert.deepEqual(await followed(Promise.reject(failure)), {
      resolved: [],
      rejected: [failure],
    });
  });

  it('takes the first outcome only when the then method reports three', async () => {
    const promise = promiseWithThen({
      value: (resolve: Settle, reject: Settle): void => {
        reject(failure);
        reject(NOT_AN_ERROR);
        resolve(42);
      },
    });

    assert.deepEqual(await followed(promise), {
      resolved: [],
      rejected: [failure],
    });
  });

  it('is rejected with what the then method throws', async () => {
    const promise = promiseWithThen({ value: throwsFailure });

    assert.deepEqual(await followed(promise), {
      resolved: [],
      rejected: [failure],
    });
  });

  it('is rejected with what reading the then method throws', async () => {
    const promise = promiseWithThen({ get: throwsFailure });

    assert.deepEqual(await followed(promise), {
      resolved: [],
      rejected: [failure],
    });
  });

  it('hands on nothing while it is called, also when the then method reports at once', () => {
    const resolved: Unchecked[] = [];
    const promise = promiseWithThen({
      value: (resolve: Settle): void => {
        resolve('at once');
      },
    });

    void follow(promise).then((result: Unchecked) => {
      resolved.push(result);
    });

    assert.deepEqual(resolved, []);
  });
});

describe('callTrapped', () => {
  it('hands over nothing when the code returns a value', async () => {
    assert.deepEqual(await trapped(() => 42), []);
  });

  it('hands over nothing when the code returns a promise that resolves', async () => {
    assert.deepEqual(await trapped(async () => await Promise.resolve(42)), []);
  });

  it('calls the code with the given arguments', () => {
    const given: Unchecked[] = [];

    callTrapped(
      throwsFailure,
      (first: string, second: number) => {
        given.push(first, second);
      },
      'worker',
      100,
    );

    assert.deepEqual(given, ['worker', 100]);
  });

  it('hands over what the code throws', async () => {
    assert.deepEqual(await trapped(throwsFailure), [failure]);
  });

  it('hands over what the promise of the code is rejected with', async () => {
    assert.deepEqual(await trapped(rejectsWithFailure), [failure]);
  });

  it('hands over one failure when the promise of the code reports two', async () => {
    const promise = promiseWithThen({
      value: (_resolve: Settle, reject: Settle): void => {
        reject(failure);
        reject(NOT_AN_ERROR);
      },
    });

    assert.deepEqual(await trapped(() => promise), [failure]);
  });
});
