import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { guardLog, ownLog } from '../../src/log';
import {
  MockLog,
  NOT_AN_ERROR,
  promiseCallbacksHaveRun,
  promiseWithThen,
  type Settle,
} from './mocks';

const failure = new Error('disk full');
const FAILED = `daemonix: the log function (config.log) failed: ${String(failure.stack)}`;
const NOT_LOGGED = 'daemonix: the line it did not log:';

function throwsFailure(): void {
  throw failure;
}

// Code written in JavaScript can throw any value, also one that is not an Error.
function throwsWhatIsNotAnError(): void {
  throw NOT_AN_ERROR;
}

async function failsLater(): Promise<void> {
  await Promise.resolve();
  throw failure;
}

async function succeedsLater(): Promise<void> {
  await Promise.resolve();
}

// An error stream that cannot be written, and what Daemonix tried to write to it.
function closedErrorStream(): {
  readonly tried: string[];
  readonly writeError: (text: string) => void;
} {
  const tried: string[] = [];
  return {
    tried,
    writeError: text => {
      tried.push(text);
      throw new Error('the error stream is closed');
    },
  };
}

// What was written to the error stream, and the function that writes to it.
function errorStream(): {
  readonly written: string[];
  readonly writeError: (text: string) => void;
} {
  const written: string[] = [];
  return {
    written,
    writeError: text => {
      written.push(text);
    },
  };
}

describe('guardLog', () => {
  it('passes every line on to the log function, and writes nothing to the error stream', async () => {
    const log = new MockLog();
    const { written, writeError } = errorStream();
    const guarded = guardLog(log.log, writeError);

    guarded('info', 'worker 100 started');
    guarded('info', 'primary process started', { pid: 1 });
    await promiseCallbacksHaveRun();

    assert.deepEqual(log.lines, [
      { level: 'info', message: 'worker 100 started' },
      { level: 'info', message: 'primary process started', meta: { pid: 1 } },
    ]);
    assert.deepEqual(written, []);
  });

  it('does not throw when the log function throws: it writes the failure and the line to the error stream', () => {
    const { written, writeError } = errorStream();

    guardLog(throwsFailure, writeError)('warning', 'worker 100 exited');

    assert.deepEqual(written, [
      `${FAILED}\n${NOT_LOGGED} warning: worker 100 exited`,
    ]);
  });

  it.each([
    [
      'a stack trace',
      'Error: boom\n    at somewhere',
      'Error: boom\n    at somewhere',
    ],
    ['the id of a process', { pid: 7 }, '{ pid: 7 }'],
  ])(
    'writes what the line carries besides its message: %s',
    (_what, meta, shown) => {
      const { written, writeError } = errorStream();

      guardLog(throwsFailure, writeError)('error', 'something failed', meta);

      assert.deepEqual(written, [
        `${FAILED}\n${NOT_LOGGED} error: something failed\n${shown}`,
      ]);
    },
  );

  it('shows what the log function threw when that is not an Error', () => {
    const { written, writeError } = errorStream();

    guardLog(throwsWhatIsNotAnError, writeError)('info', 'worker 100 started');

    assert.deepEqual(written, [
      "daemonix: the log function (config.log) failed: a value that is not an Error was thrown: { name: 'NotAnError', message: 'only looks like an Error' }\n" +
        `${NOT_LOGGED} info: worker 100 started`,
    ]);
  });

  it('writes the failure and the line when the log function returns a promise that fails', async () => {
    const { written, writeError } = errorStream();

    guardLog(failsLater, writeError)('info', 'worker 100 started');
    await promiseCallbacksHaveRun();

    assert.deepEqual(written, [
      `${FAILED}\n${NOT_LOGGED} info: worker 100 started`,
    ]);
  });

  it('writes the failure once when the promise the log function returns reports it twice', async () => {
    const { written, writeError } = errorStream();
    const promise = promiseWithThen({
      value: (_resolve: Settle, reject: Settle): void => {
        reject(failure);
        reject(failure);
      },
    });

    guardLog(() => promise, writeError)('info', 'worker 100 started');
    await promiseCallbacksHaveRun();

    assert.deepEqual(written, [
      `${FAILED}\n${NOT_LOGGED} info: worker 100 started`,
    ]);
  });

  it('writes nothing when the log function returns a promise that succeeds', async () => {
    const { written, writeError } = errorStream();

    guardLog(succeedsLater, writeError)('info', 'worker 100 started');
    await promiseCallbacksHaveRun();

    assert.deepEqual(written, []);
  });

  it('does not throw when the log function throws and the error stream cannot be written', () => {
    const { tried, writeError } = closedErrorStream();

    assert.doesNotThrow(() => {
      guardLog(throwsFailure, writeError)('info', 'worker 100 started');
    });
    assert.deepEqual(tried, [
      `${FAILED}\n${NOT_LOGGED} info: worker 100 started`,
    ]);
  });

  it('raises no exception when the log function returns a promise that fails and the error stream cannot be written', async () => {
    const { tried, writeError } = closedErrorStream();

    guardLog(failsLater, writeError)('info', 'worker 100 started');

    // A promise that fails with nothing handling it is an uncaught exception in Node.js,
    // and fails this run.
    await promiseCallbacksHaveRun();
    assert.deepEqual(tried, [
      `${FAILED}\n${NOT_LOGGED} info: worker 100 started`,
    ]);
  });
});

describe('ownLog', () => {
  it('writes a line of level error to the error stream as one JSON object, with the id of the process that logs', () => {
    const { written, writeError } = errorStream();

    ownLog(writeError, 7)('error', 'worker 100 exited');

    assert.deepEqual(written, [
      '{"source":"daemonix","level":"error","pid":7,"message":"worker 100 exited"}',
    ]);
  });

  it.each(['info', 'warning'] as const)(
    'writes nothing for a line of level %s',
    level => {
      const { written, writeError } = errorStream();

      ownLog(writeError, 7)(level, 'worker 100 exited');

      assert.deepEqual(written, []);
    },
  );

  it('writes a stack trace into the same JSON object, so the line stays one line', () => {
    const { written, writeError } = errorStream();

    ownLog(writeError, 7)(
      'error',
      'UNCAUGHT EXCEPTION: boom',
      'Error: boom\n    at somewhere',
    );

    assert.deepEqual(written, [
      '{"source":"daemonix","level":"error","pid":7,"message":"UNCAUGHT EXCEPTION: boom","stack":"Error: boom\\n    at somewhere"}',
    ]);
  });

  it('writes the id of a process that a line carries as the id of that line', () => {
    const { written, writeError } = errorStream();

    ownLog(writeError, 7)('error', 'worker 100 exited', { pid: 100 });

    assert.deepEqual(written, [
      '{"source":"daemonix","level":"error","pid":100,"message":"worker 100 exited"}',
    ]);
  });
});
