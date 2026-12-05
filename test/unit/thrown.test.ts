import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { describe, it } from 'vitest';
import { asError, describeThrown } from '../../src/thrown';
import { NOT_AN_ERROR } from './fakes';

const NOT_SHOWN = 'a value was thrown that cannot be shown';

// Printing this value throws.
const cannotBePrinted = {
  [inspect.custom]: (): string => {
    throw new Error('printing failed');
  },
};

// Asking this value whether it is an Error throws.
const cannotBeAsked = new Proxy(
  {},
  {
    getPrototypeOf: () => {
      throw new Error('asking failed');
    },
  },
);

describe('describeThrown', () => {
  it('gives the message and the stack trace of an Error', () => {
    const error = new Error('disk full');

    assert.deepEqual(describeThrown(error), {
      message: 'disk full',
      stack: error.stack,
    });
  });

  it.each([
    [null, 'null'],
    [undefined, 'undefined'],
    ['only text', "'only text'"],
    [
      NOT_AN_ERROR,
      "{ name: 'NotAnError', message: 'only looks like an Error' }",
    ],
  ])(
    'shows a value that is not an Error the way Node.js prints it: %j',
    (thrown, printed) => {
      assert.deepEqual(describeThrown(thrown), {
        message: `a value that is not an Error was thrown: ${printed}`,
      });
    },
  );

  it('leaves out a stack trace that is not text', () => {
    const error = new Error('disk full');
    Object.defineProperty(error, 'stack', { value: { frames: 3 } });

    assert.deepEqual(describeThrown(error), {
      message: 'disk full',
      stack: undefined,
    });
  });

  it('shows a message that is not text the way Node.js prints it', () => {
    const error = new Error('disk full');
    Object.defineProperty(error, 'message', { value: { code: 28 } });

    assert.deepEqual(describeThrown(error), {
      message: '{ code: 28 }',
      stack: error.stack,
    });
  });

  it.each([
    ['printing it throws', cannotBePrinted],
    ['asking whether it is an Error throws', cannotBeAsked],
  ])('says that the value cannot be shown when %s', (_why, thrown) => {
    assert.deepEqual(describeThrown(thrown), { message: NOT_SHOWN });
  });

  it('says that the value cannot be shown when reading the message of an Error throws', () => {
    const error = new Error('disk full');
    Object.defineProperty(error, 'message', {
      get: () => {
        throw new Error('reading failed');
      },
    });

    assert.deepEqual(describeThrown(error), { message: NOT_SHOWN });
  });
});

describe('asError', () => {
  it('gives back an Error as it is', () => {
    const error = new Error('disk full');

    assert.equal(asError(error), error);
  });

  it('gives an Error that shows a value that is not an Error', () => {
    const error = asError(NOT_AN_ERROR);

    assert.ok(error instanceof Error);
    assert.equal(
      error.message,
      "a value that is not an Error was thrown: { name: 'NotAnError', message: 'only looks like an Error' }",
    );
  });

  it('gives an Error that says so when the value cannot be shown', () => {
    const error = asError(cannotBeAsked);

    assert.ok(error instanceof Error);
    assert.equal(error.message, NOT_SHOWN);
  });
});
