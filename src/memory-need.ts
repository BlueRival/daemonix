// Whether the system has the memory its workers need. docs/sizing.md has the rule.

import type { MemorySample } from './system';

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

// What a worker needs besides its heap: code, Buffers and native memory.
const OUTSIDE_HEAP_BYTES = 500 * MIB;

// For the operating system and the primary process.
const SYSTEM_BYTES = GIB;

// Without a heap option V8 reports the limit Node.js picked plus its room for new objects,
// 48 to 192 MiB, and gives that room nowhere. The limits Node.js picks on common sizes of
// memory are multiples of this, so rounding down to one leaves the room out.
const PICKED_STEP_BYTES = 256 * MIB;

// With less than this part of the minimum, the shortage is an error.
const HALF = 0.5;

export interface MemoryNeed {
  readonly workers: number;
  /** The heap limits of each worker, as a process started like it reports them. */
  readonly heap: Pick<MemorySample, 'heapLimitBytes' | 'oldSpaceLimitBytes'>;
  /** The memory limit of the container, or the memory of the machine without one. */
  readonly systemBytes: number;
}

/** The line to log. */
export interface MemoryShortage {
  readonly level: 'error' | 'warning';
  readonly message: string;
}

// The two limits differ only when an option sets the one of the old space.
function heapBytes({ heap }: MemoryNeed): number {
  const { heapLimitBytes, oldSpaceLimitBytes } = heap;
  if (oldSpaceLimitBytes !== heapLimitBytes) {
    return oldSpaceLimitBytes;
  }
  const picked =
    Math.floor(heapLimitBytes / PICKED_STEP_BYTES) * PICKED_STEP_BYTES;
  return picked > 0 ? picked : heapLimitBytes;
}

const TENTHS = 10;

// The memory there is rounds down and the minimum rounds up, so a line never shows the same
// number for both.
function gb(bytes: number, round: (tenths: number) => number): string {
  return `${(round((bytes / GIB) * TENTHS) / TENTHS).toFixed(1)} GB`;
}

/** The line to log when the system has less memory than the workers need at least. */
export function memoryShortage(need: MemoryNeed): MemoryShortage | undefined {
  const { workers, systemBytes } = need;
  const minimumBytes =
    workers * (heapBytes(need) + OUTSIDE_HEAP_BYTES) + SYSTEM_BYTES;
  if (systemBytes >= minimumBytes) {
    return undefined;
  }
  const count = workers === 1 ? '1 worker' : `${String(workers)} workers`;
  return {
    level: systemBytes < minimumBytes * HALF ? 'error' : 'warning',
    message: `too little memory for ${count}: the system has ${gb(systemBytes, Math.floor)}, and the minimum for ${count} is ${gb(minimumBytes, Math.ceil)}, 1 GB of it for the system. When memory runs out, the system kills processes. Add memory, lower workers.count, or lower the heap limit with --max-old-space-size.`,
  };
}
