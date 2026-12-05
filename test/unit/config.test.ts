import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { parseConfig } from '../../src/config';

const givenLog = (): void => {};

describe('parseConfig', () => {
  it('fills in every default when nothing is given', () => {
    const config = parseConfig(undefined);

    assert.deepEqual(config.workers, {
      count: 'auto',
      restartOnException: true,
      restartTimeout: 1000,
      shutdownTimeout: 30000,
    });
    assert.doesNotThrow(() => {
      config.log('info', 'goes nowhere');
    });
  });

  it('keeps the values that are given and fills in the rest', () => {
    const config = parseConfig({ log: givenLog, workers: { count: 3 } });

    assert.equal(config.log, givenLog);
    assert.deepEqual(config.workers, {
      count: 3,
      restartOnException: true,
      restartTimeout: 1000,
      shutdownTimeout: 30000,
    });
  });

  it('uses the default for a setting that is given as undefined', () => {
    const config = parseConfig({ workers: { count: undefined } });

    assert.equal(config.workers.count, 'auto');
  });

  it('gives each call its own values', () => {
    parseConfig({ workers: { count: 7, shutdownTimeout: 5 } });

    assert.equal(parseConfig({}).workers.count, 'auto');
    assert.equal(parseConfig({}).workers.shutdownTimeout, 30000);
  });

  it.each([
    ['a count below 1', { workers: { count: 0 } }, 'workers.count'],
    ['a count that is not whole', { workers: { count: 1.5 } }, 'workers.count'],
    [
      'a count as text',
      { workers: { count: '4' } },
      "workers.count: expected 'auto' or a whole number from 1 to 4096",
    ],
    ['a count above 4096', { workers: { count: 4097 } }, 'workers.count'],
    [
      'a negative restart timeout',
      { workers: { restartTimeout: -1 } },
      'workers.restartTimeout',
    ],
    [
      'a shutdown timeout a timer cannot hold',
      { workers: { shutdownTimeout: 2147483648 } },
      'workers.shutdownTimeout',
    ],
    [
      'a restartOnException that is not true or false',
      { workers: { restartOnException: 'no' } },
      'workers.restartOnException',
    ],
    ['a log that is not a function', { log: 'console' }, 'log'],
    ['a setting it does not know', { workers: { cuont: 2 } }, 'cuont'],
    ['a config that is not an object', 'auto', 'expected object'],
  ])('refuses %s', (_name, input, expected) => {
    assert.throws(
      () => parseConfig(input),
      (error: Error) =>
        error.message.startsWith('daemonix config is not valid:') &&
        error.message.includes(expected),
    );
  });
});
