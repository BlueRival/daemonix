import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { memoryShortage } from '../../src/memory-need';

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

// What a process reports that was started without a heap option, on Node.js 24, where the
// room for new objects on top of the limit is largest.
const SMALL_MACHINE = {
  heapLimitBytes: 2240 * MIB,
  oldSpaceLimitBytes: 2240 * MIB,
};
const LARGE_MACHINE = {
  heapLimitBytes: 4288 * MIB,
  oldSpaceLimitBytes: 4288 * MIB,
};

// What a process reports that was started with --max-old-space-size.
function withOption(mib: number): typeof SMALL_MACHINE {
  return { heapLimitBytes: (mib + 192) * MIB, oldSpaceLimitBytes: mib * MIB };
}

describe('memoryShortage', () => {
  it('names the workers, the memory there is, the minimum, and what to do', () => {
    assert.deepEqual(
      memoryShortage({
        workers: 8,
        heap: LARGE_MACHINE,
        systemBytes: 32 * GIB,
      }),
      {
        level: 'warning',
        message:
          'too little memory for 8 workers: the system has 32.0 GB, and the minimum for 8 workers is 37.0 GB, 1 GB of it for the system. When memory runs out, the system kills processes. Add memory, lower workers.count, or lower the heap limit with --max-old-space-size.',
      },
    );
  });

  it('speaks of one worker as one', () => {
    const shortage = memoryShortage({
      workers: 1,
      heap: LARGE_MACHINE,
      systemBytes: 5 * GIB,
    });
    assert.match(
      shortage?.message ?? '',
      /^too little memory for 1 worker: .+ the minimum for 1 worker is 5\.5 GB/u,
    );
  });

  // 2 workers with a heap of 1548 MiB need 2 * (1548 + 500) + 1024 = 5120 MiB.
  it.each([
    ['nothing at the minimum', 5120 * MIB, undefined],
    ['a warning just below the minimum', 5120 * MIB - 1, 'warning'],
    ['a warning at half of the minimum', 2560 * MIB, 'warning'],
    ['an error just below half of the minimum', 2560 * MIB - 1, 'error'],
  ])('gives %s', (_name, systemBytes, level) => {
    const shortage = memoryShortage({
      workers: 2,
      heap: withOption(1548),
      systemBytes,
    });
    assert.equal(shortage?.level, level);
  });

  it('never shows the memory there is as the minimum', () => {
    const shortage = memoryShortage({
      workers: 2,
      heap: withOption(1548),
      systemBytes: 5120 * MIB - 1,
    });
    assert.match(shortage?.message ?? '', /has 4\.9 GB.+ is 5\.0 GB/u);
  });

  it('counts a heap limit below 256 MiB as it is reported', () => {
    const heap = { heapLimitBytes: 200 * MIB, oldSpaceLimitBytes: 200 * MIB };
    const minimum = 1724 * MIB;
    assert.equal(
      memoryShortage({ workers: 1, heap, systemBytes: minimum }),
      undefined,
    );
    assert.equal(
      memoryShortage({ workers: 1, heap, systemBytes: minimum - 1 })?.level,
      'warning',
    );
  });

  // The tables of docs/sizing.md.
  it.each([
    [2, 6, SMALL_MACHINE],
    [3, 9, SMALL_MACHINE],
    [4, 11, SMALL_MACHINE],
    [5, 14, SMALL_MACHINE],
    [2, 15, LARGE_MACHINE],
    [4, 19, LARGE_MACHINE],
    [5, 24, LARGE_MACHINE],
    [6, 28, LARGE_MACHINE],
    [8, 37, LARGE_MACHINE],
    [12, 55, LARGE_MACHINE],
    [16, 73, LARGE_MACHINE],
  ])(
    'gives nothing for %i workers on the recommended %i GB',
    (workers, gib, heap) => {
      assert.equal(
        memoryShortage({ workers, heap, systemBytes: gib * GIB }),
        undefined,
      );
    },
  );
});
