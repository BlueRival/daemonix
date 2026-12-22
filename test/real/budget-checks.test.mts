import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  budgetFaults,
  budgetOnlySlow,
  budgetSummary,
} from './budget-checks.mts';
import type { Ran } from './checks.mts';

function ran(output: string, errors = ''): Ran {
  return { exitCode: 0, output, errors };
}

const WITHIN = {
  readyMs: 60,
  rssMiB: 70,
  idleCpuPercent: 0.1,
  restartMs: 1002,
  stopMs: 7,
};

function measured(changes: Readonly<Record<string, number>>): Ran {
  return ran(JSON.stringify({ ...WITHIN, ...changes }));
}

describe('the run that measures what Daemonix costs', () => {
  it('has no fault when every number is within its budget', () => {
    assert.deepEqual(budgetFaults(measured({})), []);
  });

  it('was only slow when a time is above its budget and nothing else is wrong', () => {
    assert.equal(budgetOnlySlow(measured({ readyMs: 2238.8 })), true);
    assert.equal(budgetOnlySlow(measured({ stopMs: 1001 })), true);
  });

  it.each([
    ['uses too much memory', measured({ readyMs: 2001, rssMiB: 201 })],
    [
      'starts a worker again too early',
      measured({ readyMs: 2001, restartMs: 998 }),
    ],
    ['ends with an error', { ...measured({ readyMs: 2001 }), exitCode: 1 }],
    ['prints no numbers', ran('')],
  ])('was not only slow when it %s', (_, result) => {
    assert.equal(budgetOnlySlow(result), false);
  });

  it('names each number above its budget', () => {
    assert.deepEqual(
      budgetFaults(
        measured({
          readyMs: 2001,
          rssMiB: 201,
          idleCpuPercent: 2.1,
          restartMs: 1501,
          stopMs: 1001,
        }),
      ),
      [
        'readyMs is 2001, above its budget of 2000',
        'rssMiB is 201, above its budget of 200',
        'idleCpuPercent is 2.1, above its budget of 2',
        'restartMs is 1501, above its budget of 1500',
        'stopMs is 1001, above its budget of 1000',
      ],
    );
  });

  it('wants the restart no sooner than workers.restartTimeout', () => {
    assert.deepEqual(budgetFaults(measured({ restartMs: 998 })), [
      'restartMs is 998, below workers.restartTimeout of 1000',
    ]);
  });

  it('wants the numbers and exit code 0', () => {
    assert.deepEqual(budgetFaults(ran('')), [
      'expected the numbers on the output: it is not JSON',
    ]);
    assert.deepEqual(budgetFaults({ ...measured({}), exitCode: 2 }), [
      'exit code 2, expected exit code 0',
    ]);
  });
});

describe('the summary of the run that measures what Daemonix costs', () => {
  it('is a table of each number and its budget', () => {
    assert.equal(
      budgetSummary(JSON.stringify(WITHIN)),
      [
        '| Measure | Measured | Budget |',
        '| --- | ---: | ---: |',
        '| readyMs | 60 | 2000 |',
        '| rssMiB | 70 | 200 |',
        '| idleCpuPercent | 0.1 | 2 |',
        '| restartMs | 1002 | 1500 |',
        '| stopMs | 7 | 1000 |',
        '',
      ].join('\n'),
    );
  });

  it('says that the numbers are missing when the output holds none', () => {
    assert.equal(
      budgetSummary(''),
      'No numbers: the output is not the numbers of budget.js: it is not JSON\n',
    );
  });
});
