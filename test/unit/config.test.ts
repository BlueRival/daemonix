import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { parseConfig } from '../../src/config';

const givenLog = (): void => {};

describe('parseConfig', () => {
  it('fills in every worker setting when nothing is given, and no log function', () => {
    assert.deepEqual(parseConfig(undefined), {
      exitOnUncaughtException: true,
      workers: {
        count: 'auto',
        initTimeout: 30000,
        restartTimeout: 1000,
        shutdownTimeout: 30000,
        memory: { restartAtPercent: 90, killAtPercent: 95 },
      },
    });
  });

  it('takes memory limits as given, and fills in the one that is not', () => {
    assert.deepEqual(
      parseConfig({ workers: { memory: { restartAtPercent: 80 } } }).workers
        .memory,
      { restartAtPercent: 80, killAtPercent: 95 },
    );
  });

  it('turns memory restarts off with memory: false', () => {
    assert.equal(
      parseConfig({ workers: { memory: false } }).workers.memory,
      false,
    );
  });

  it('keeps the values that are given and fills in the rest', () => {
    const config = parseConfig({ log: givenLog, workers: { count: 3 } });

    assert.equal(config.log, givenLog);
    assert.equal(config.exitOnUncaughtException, true);
    assert.deepEqual(config.workers, {
      count: 3,
      initTimeout: 30000,
      restartTimeout: 1000,
      shutdownTimeout: 30000,
      memory: { restartAtPercent: 90, killAtPercent: 95 },
    });
  });

  it('uses the default for a setting that is given as undefined', () => {
    const config = parseConfig({ workers: { count: undefined } });

    assert.equal(config.workers.count, 'auto');
  });

  it('takes exitOnUncaughtException as given', () => {
    assert.equal(
      parseConfig({ exitOnUncaughtException: false }).exitOnUncaughtException,
      false,
    );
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
      'an init timeout of 0: a worker gets at least 1 ms to start',
      { workers: { initTimeout: 0 } },
      'workers.initTimeout: Too small: expected number to be >=1',
    ],
    [
      'an init timeout a timer cannot hold',
      { workers: { initTimeout: 2147483648 } },
      'workers.initTimeout: Too big: expected number to be <=2147483647',
    ],
    [
      'an init timeout that is not whole',
      { workers: { initTimeout: 1.5 } },
      'workers.initTimeout',
    ],
    [
      'a negative restart timeout',
      { workers: { restartTimeout: -1 } },
      'workers.restartTimeout',
    ],
    [
      'a restart timeout a timer cannot hold',
      { workers: { restartTimeout: 2147483648 } },
      'workers.restartTimeout: Too big: expected number to be <=2147483647',
    ],
    [
      'a shutdown timeout a timer cannot hold',
      { workers: { shutdownTimeout: 2147483648 } },
      'workers.shutdownTimeout',
    ],
    [
      'an exitOnUncaughtException that is not true or false',
      { exitOnUncaughtException: 'no' },
      'exitOnUncaughtException: Invalid input: expected boolean, received string',
    ],
    [
      'the name the setting had in version 3, and says what to use now',
      { workers: { restartOnException: false } },
      '  workers: Unrecognized: "restartOnException". "restartOnException" is now "exitOnUncaughtException", at the top level of the config.',
    ],
    [
      'the name the setting had in version 3 next to another unknown setting, and names both',
      { workers: { cuont: 2, restartOnException: false } },
      '  workers: Unrecognized: "cuont", "restartOnException". "restartOnException" is now',
    ],
    [
      'a restart percent at the kill percent: the worker would be killed before it is replaced',
      { workers: { memory: { restartAtPercent: 95 } } },
      'workers.memory: restartAtPercent must be lower than killAtPercent',
    ],
    [
      'a kill percent above 100',
      { workers: { memory: { killAtPercent: 101 } } },
      'workers.memory.killAtPercent',
    ],
    [
      'a restart percent of 0',
      { workers: { memory: { restartAtPercent: 0 } } },
      'workers.memory.restartAtPercent',
    ],
    [
      'a percent that is not whole',
      { workers: { memory: { restartAtPercent: 90.5 } } },
      'workers.memory: expected false, or an object with restartAtPercent and killAtPercent, each a whole number from 1 to 100',
    ],
    [
      'memory: true, which would say nothing about the limits',
      { workers: { memory: true } },
      'workers.memory',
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

  it('accepts the largest time a timer can hold, and 0 where 0 is allowed', () => {
    const { workers } = parseConfig({
      workers: { restartTimeout: 2147483647, shutdownTimeout: 0 },
    });

    assert.equal(workers.restartTimeout, 2147483647);
    assert.equal(workers.shutdownTimeout, 0);
  });

  it('lists every wrong setting in one error, as the README shows it', () => {
    assert.throws(
      () =>
        parseConfig({
          logs: true,
          workers: { count: 'four', shutdownTimeout: -1 },
        }),
      {
        message: [
          'daemonix config is not valid:',
          "  workers.count: expected 'auto' or a whole number from 1 to 4096",
          '  workers.shutdownTimeout: Too small: expected number to be >=0',
          '  Unrecognized key: "logs"',
        ].join('\n'),
      },
    );
  });
});
