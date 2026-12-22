import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { attemptsOf } from './attempts.mts';
import type { Outcome } from './spawn.mts';

// A run whose output is how long it took. Above 10 it is too slow; "crash" is another fault.
const TIMED = {
  faults: ({ output }: Outcome['ran']) =>
    output === 'crash' || Number(output) > 10 ? [`fault ${output}`] : [],
  onlySlow: ({ output }: Outcome['ran']) => output !== 'crash',
};

// Starts a run that leaves each of these outputs in turn.
function outputs(
  ...texts: readonly string[]
): (faults?: readonly string[]) => () => Outcome {
  const left = [...texts];
  return (faults = []) =>
    () => ({
      ran: { exitCode: 0, output: left.shift() ?? 'none left', errors: '' },
      faults,
    });
}

const shown = (attempts: ReturnType<typeof attemptsOf>) =>
  attempts.map(({ ran, faults }) => [ran.output, ...faults]);

describe('attemptsOf', () => {
  it('makes a run once when nothing is wrong', () => {
    assert.deepEqual(shown(attemptsOf(TIMED, outputs('5', '6')())), [['5']]);
  });

  it('makes a slow run again, and ends with the first that is fast enough', () => {
    assert.deepEqual(shown(attemptsOf(TIMED, outputs('50', '5', '6')())), [
      ['50', 'fault 50'],
      ['5'],
    ]);
  });

  it('ends with a fault when 3 attempts were too slow', () => {
    assert.deepEqual(
      shown(attemptsOf(TIMED, outputs('50', '60', '70', '5')())),
      [
        ['50', 'fault 50'],
        ['60', 'fault 60'],
        ['70', 'fault 70'],
      ],
    );
  });

  it('never makes a run again that has another fault', () => {
    assert.deepEqual(shown(attemptsOf(TIMED, outputs('crash', '5')())), [
      ['crash', 'fault crash'],
    ]);
  });

  it('never makes a run again that did not run to its end', () => {
    assert.deepEqual(shown(attemptsOf(TIMED, outputs('50', '5')(['no end']))), [
      ['50', 'no end', 'fault 50'],
    ]);
  });

  it('never makes a run again that does not say when it was only slow', () => {
    const { faults } = TIMED;

    assert.deepEqual(shown(attemptsOf({ faults }, outputs('50', '5')())), [
      ['50', 'fault 50'],
    ]);
  });
});
