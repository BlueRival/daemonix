import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { parseConfig } from '../../src/config';
import {
  asMemoryProfile,
  INIT_FINISHED,
  isInitFinished,
} from '../../src/messages';
import type { Unchecked } from '../../src/validate';

// The problems parseConfig lists, without the first line.
function problems(input: Unchecked): readonly string[] {
  try {
    parseConfig(input);
  } catch (error) {
    assert.ok(error instanceof Error);
    return error.message.split('\n').slice(1);
  }
  return [];
}

describe('a config', () => {
  it.each([
    [null, 'null'],
    [[], 'array'],
    ['auto', 'string'],
    [() => {}, 'function'],
  ])('is refused when it is not an object: %o', (input, kind) => {
    assert.deepEqual(problems(input), [
      `  Invalid input: expected object, received ${kind}`,
    ]);
    assert.deepEqual(problems({ workers: input }), [
      `  workers: Invalid input: expected object, received ${kind}`,
    ]);
  });

  it.each([
    [1.5, 'expected int, received number'],
    [Number.NaN, 'expected number, received NaN'],
    [-Infinity, 'expected number, received -Infinity'],
    ['5', 'expected number, received string'],
    [5n, 'expected number, received bigint'],
    [null, 'expected number, received null'],
    [[5], 'expected number, received array'],
    [{}, 'expected number, received object'],
  ])('takes no %o as a whole number', (restartTimeout, problem) => {
    assert.deepEqual(problems({ workers: { restartTimeout } }), [
      `  workers.restartTimeout: Invalid input: ${problem}`,
    ]);
  });

  it.each([
    [{ a: 1, log: undefined }, 'Unrecognized key: "a"'],
    [{ a: undefined, b: 2 }, 'Unrecognized keys: "a", "b"'],
    [Object.create({ inherited: 1 }), 'Unrecognized key: "inherited"'],
    [JSON.parse('{"__proto__":1}'), 'Unrecognized key: "__proto__"'],
  ])('may hold no name Daemonix does not know: %o', (input, problem) => {
    assert.deepEqual(problems(input), [`  ${problem}`]);
  });

  it('may inherit its settings, as an instance of a class does', () => {
    const config = parseConfig(Object.create({ workers: { count: 3 } }));
    assert.equal(config.workers.count, 3);
  });

  it('lists the problems of every level, each with its path', () => {
    assert.deepEqual(
      problems({
        x: 1,
        log: null,
        exitOnUncaughtException: 0,
        workers: {
          y: 1,
          count: 0,
          initTimeout: 'a',
          memory: { killAtPercent: 200, z: 1 },
        },
      }),
      [
        '  log: expected a function',
        '  exitOnUncaughtException: Invalid input: expected boolean, received number',
        '  workers.count: Too small: expected number to be >=1',
        '  workers.initTimeout: Invalid input: expected number, received string',
        '  workers.memory.killAtPercent: Too big: expected number to be <=100',
        '  workers.memory: Unrecognized key: "z"',
        '  workers: Unrecognized key: "y"',
        '  Unrecognized key: "x"',
      ],
    );
  });
});

const PROFILE = {
  daemonix: 'worker memory',
  heapUsedBytes: 0,
  heapLimitBytes: 0,
  oldSpaceUsedBytes: 0,
  oldSpaceLimitBytes: 1,
  externalBytes: 0,
  residentBytes: Number.MAX_SAFE_INTEGER,
};

describe('a message', () => {
  it('is a memory profile when it holds every number of one', () => {
    assert.deepEqual(asMemoryProfile(PROFILE), PROFILE);
  });

  it.each([
    ['nothing', undefined],
    ['text', 'worker memory'],
    ['a list', [PROFILE]],
    ['another message', INIT_FINISHED],
    ['a name too many', { ...PROFILE, extra: 1 }],
    ['a number missing', { daemonix: 'worker memory', heapUsedBytes: 0 }],
    ['a number below 0', { ...PROFILE, externalBytes: -1 }],
    ['an old space limit of 0', { ...PROFILE, oldSpaceLimitBytes: 0 }],
    ['a part of a byte', { ...PROFILE, heapUsedBytes: 0.5 }],
    ['a number too large to be exact', { ...PROFILE, heapUsedBytes: 2 ** 53 }],
    ['a number as text', { ...PROFILE, heapUsedBytes: '0' }],
  ])('is no memory profile with %s', (_name, message) => {
    assert.equal(asMemoryProfile(message), undefined);
  });

  it('says that init() finished only when it says that and no more', () => {
    assert.ok(isInitFinished(INIT_FINISHED));
    assert.ok(!isInitFinished({ ...INIT_FINISHED, extra: 1 }));
    assert.ok(!isInitFinished(PROFILE));
    assert.ok(!isInitFinished(null));
  });
});
