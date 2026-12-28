import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { callTrapped, follow, invoke, watch } from '../../src/outside';
import type { Unchecked } from '../../src/validate';
import {
  NOT_AN_ERROR,
  promiseCallbacksHaveRun,
  promiseWithThen,
  type Settle,
} from './mocks';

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

// What watch handed over, once every promise callback has run.
interface Watched {
  readonly resolved: readonly Unchecked[];
  readonly rejected: readonly Unchecked[];
  /** How many times the promise reported after its outcome. */
  readonly again: number;
}

// Watches a promise and keeps what watch hands over, also while watch is still running.
class Watching {
  readonly resolved: Unchecked[] = [];
  readonly rejected: Unchecked[] = [];
  again = 0;

  constructor(promise: object) {
    assert.ok(promise instanceof Promise);
    watch(promise, {
      resolved: value => {
        this.resolved.push(value);
      },
      rejected: reason => {
        this.rejected.push(reason);
      },
      again: () => {
        this.again += 1;
      },
    });
  }

  get seen(): Watched {
    return {
      resolved: [...this.resolved],
      rejected: [...this.rejected],
      again: this.again,
    };
  }
}

async function watched(promise: object): Promise<Watched> {
  const watching = new Watching(promise);
  await promiseCallbacksHaveRun();
  return watching.seen;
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

describe('watch', () => {
  it('hands over what a promise resolves with', async () => {
    assert.deepEqual(await watched(Promise.resolve('ready')), {
      resolved: ['ready'],
      rejected: [],
      again: 0,
    });
  });

  it('hands over what a promise is rejected with', async () => {
    assert.deepEqual(await watched(Promise.reject(failure)), {
      resolved: [],
      rejected: [failure],
      again: 0,
    });
  });

  it('hands over nothing while it is called: a promise of Node.js reports later', () => {
    const watching = new Watching(Promise.resolve('ready'));

    assert.deepEqual(watching.seen, { resolved: [], rejected: [], again: 0 });
  });

  it('hands over the first outcome, and says so each time the then method reports again', async () => {
    const promise = promiseWithThen({
      value: (resolve: Settle, reject: Settle): void => {
        resolve('first');
        resolve('second');
        reject(failure);
      },
    });

    assert.deepEqual(await watched(promise), {
      resolved: ['first'],
      rejected: [],
      again: 2,
    });
  });

  it('hands over what the then method throws, as what the promise is rejected with', async () => {
    const promise = promiseWithThen({ value: throwsFailure });

    assert.deepEqual(await watched(promise), {
      resolved: [],
      rejected: [failure],
      again: 0,
    });
  });

  it('hands over what reading the then method throws, as what the promise is rejected with', async () => {
    const promise = promiseWithThen({ get: throwsFailure });

    assert.deepEqual(await watched(promise), {
      resolved: [],
      rejected: [failure],
      again: 0,
    });
  });

  it('says the promise reported again when the then method throws after it reported', async () => {
    const promise = promiseWithThen({
      value: (resolve: Settle): void => {
        resolve('first');
        throw failure;
      },
    });

    assert.deepEqual(await watched(promise), {
      resolved: ['first'],
      rejected: [],
      again: 1,
    });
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
