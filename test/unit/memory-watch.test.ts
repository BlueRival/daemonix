import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { memoryProfile } from '../../src/messages';
import {
  FRESH,
  judgePercent,
  MemoryWatch,
  type Standing,
} from '../../src/memory-watch';

const LIMITS = { restartAtPercent: 90, killAtPercent: 95 };

// The verdicts for these projected percents, one after another, for one worker.
function verdicts(...percents: readonly number[]): readonly string[] {
  let standing: Standing = FRESH;
  return percents.map(percent => {
    const judged = judgePercent(standing, percent, LIMITS);
    standing = judged.standing;
    return judged.verdict;
  });
}

describe('the verdict on a projected percent', () => {
  it('is none below the restart percent', () => {
    assert.deepEqual(verdicts(50, 89.9, 89.9), ['none', 'none', 'none']);
  });

  it('is restart at the restart percent in the second projection in a row, and again after', () => {
    assert.deepEqual(verdicts(50, 90, 91, 94), [
      'none',
      'none',
      'restart',
      'restart',
    ]);
  });

  it('starts counting again when a projection falls below the restart percent', () => {
    assert.deepEqual(verdicts(50, 92, 80, 92, 80), [
      'none',
      'none',
      'none',
      'none',
      'none',
    ]);
  });

  it('is kill at the kill percent, in one projection', () => {
    assert.deepEqual(verdicts(50, 95), ['none', 'kill']);
  });

  it('is kill also in the first projection', () => {
    assert.deepEqual(verdicts(99), ['kill']);
  });

  it('is heap too small when the first projection is at the restart percent, and never restart after', () => {
    assert.deepEqual(verdicts(91, 92, 93, 50, 92, 92), [
      'heap too small',
      'none',
      'none',
      'none',
      'none',
      'none',
    ]);
  });

  it('is kill for a heap that is too small, at the kill percent', () => {
    assert.deepEqual(verdicts(91, 96), ['heap too small', 'kill']);
  });
});

// A profile of an old space of `usedBytes` out of a limit of 1000 bytes. The whole heap is
// larger, and its numbers must not count.
function profileOf(usedBytes: number) {
  return memoryProfile({
    heapUsedBytes: usedBytes + 50,
    heapLimitBytes: 1100,
    oldSpaceUsedBytes: usedBytes,
    oldSpaceLimitBytes: 1000,
    externalBytes: 0,
    residentBytes: 2000,
  });
}

describe('the memory watch of the primary process', () => {
  it('judges nothing about a worker it does not watch', () => {
    const watch = new MemoryWatch<string>(LIMITS);

    assert.equal(watch.judge('a', profileOf(500), 0), undefined);
  });

  it('judges a worker once it has 5 readings, against its heap limit', () => {
    const watch = new MemoryWatch<string>(LIMITS);
    watch.watch('a');

    // 10 bytes every 2 seconds: the projection is 50 bytes above the newest reading.
    const judged = [800, 810, 820, 830, 840, 850, 860, 870, 880, 890, 900].map(
      (used, index) => watch.judge('a', profileOf(used), index * 2000),
    );

    assert.deepEqual(
      judged.map(judgment => judgment?.verdict),
      [
        undefined,
        undefined,
        undefined,
        undefined,
        'none',
        'none',
        'restart',
        'restart',
        'restart',
        'restart',
        'kill',
      ],
    );
    assert.deepEqual(judged.at(-1), {
      verdict: 'kill',
      projectedBytes: 950,
      limitBytes: 1000,
    });
  });

  it('keeps the readings of each worker apart', () => {
    const watch = new MemoryWatch<string>(LIMITS);
    watch.watch('a');
    watch.watch('b');

    for (let index = 0; index < 5; index += 1) {
      watch.judge('a', profileOf(990), index * 2000);
    }

    assert.equal(watch.judge('b', profileOf(100), 10_000), undefined);
  });

  it('forgets a worker, and starts over when it watches it again', () => {
    const watch = new MemoryWatch<string>(LIMITS);
    watch.watch('a');
    for (let index = 0; index < 5; index += 1) {
      watch.judge('a', profileOf(500), index * 2000);
    }

    watch.forget('a');
    assert.equal(watch.judge('a', profileOf(500), 10_000), undefined);
    watch.watch('a');
    assert.equal(watch.judge('a', profileOf(500), 12_000), undefined);
  });
});
