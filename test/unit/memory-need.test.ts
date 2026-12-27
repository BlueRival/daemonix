import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { memoryWarning } from '../../src/memory-need';

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

// The most V8 reports for a heap without options, on the maintained lines of Node.js: the
// limit of the old space plus the room for new objects, which is largest on Node.js 24.
const SMALL_HEAP = 2240 * MIB;
const LARGE_HEAP = 4288 * MIB;

function warns(workers: number, heapLimitBytes: number, gib: number): boolean {
  const warning = memoryWarning({
    workers,
    heapLimitBytes,
    systemBytes: gib * GIB,
  });
  return warning !== undefined;
}

describe('memoryWarning', () => {
  it('says what the workers can need, what the system has, and what to do', () => {
    assert.equal(
      memoryWarning({
        workers: 8,
        heapLimitBytes: 4096 * MIB,
        systemBytes: 16 * GIB,
      }),
      '8 workers can need up to 36.9 GB of memory, including 1 GB for the system, and there is 16.0 GB. When memory runs out, the system kills processes. Add memory, lower workers.count, or lower the heap limit with --max-old-space-size.',
    );
  });

  it('speaks of one worker as one', () => {
    assert.match(
      memoryWarning({
        workers: 1,
        heapLimitBytes: 4096 * MIB,
        systemBytes: 2 * GIB,
      }) ?? '',
      /^1 worker can need up to 5\.5 GB/u,
    );
  });

  // The tables of docs/sizing.md.
  it.each([
    [2, 6, SMALL_HEAP],
    [3, 9, SMALL_HEAP],
    [4, 11, SMALL_HEAP],
    [5, 14, SMALL_HEAP],
    [2, 15, LARGE_HEAP],
    [4, 19, LARGE_HEAP],
    [8, 37, LARGE_HEAP],
    [16, 73, LARGE_HEAP],
  ])(
    'gives no warning for %i workers on the recommended %i GB',
    (workers, gib, heap) => {
      assert.equal(warns(workers, heap, gib), false);
    },
  );

  it('warns for the example of docs/sizing.md: 4 workers on a large machine with 16 GB', () => {
    assert.equal(warns(4, 4096 * MIB, 16), true);
  });

  it('gives no warning when a lower heap limit makes the workers fit', () => {
    assert.equal(warns(4, 1024 * MIB, 8), false);
    assert.equal(warns(4, 4096 * MIB, 8), true);
  });
});
