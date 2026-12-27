// Whether the system has the memory its workers can need. docs/sizing.md has the rule.

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

// What a worker needs besides its heap: code, Buffers and native memory.
const OUTSIDE_HEAP_BYTES = 500 * MIB;

// For the operating system and the primary process.
const SYSTEM_BYTES = GIB;

// Below this part of the need, the memory is too little. Not the whole of it: V8 reports a
// heap limit up to 192 MiB above the round number, and a machine reports less memory than
// it is sold with. The sizes docs/sizing.md recommends must not give a warning.
const ENOUGH = 0.9;

export interface MemoryNeed {
  readonly workers: number;
  /** The most the heap of each worker may grow to. */
  readonly heapLimitBytes: number;
  /** The memory limit of the container, or the memory of the machine without one. */
  readonly systemBytes: number;
}

function gb(bytes: number): string {
  return `${(bytes / GIB).toFixed(1)} GB`;
}

/** The warning to log when the workers can need more memory than there is. */
export function memoryWarning(need: MemoryNeed): string | undefined {
  const { workers, heapLimitBytes, systemBytes } = need;
  const neededBytes =
    workers * (heapLimitBytes + OUTSIDE_HEAP_BYTES) + SYSTEM_BYTES;
  if (systemBytes >= neededBytes * ENOUGH) {
    return undefined;
  }
  const who = workers === 1 ? '1 worker' : `${String(workers)} workers`;
  return `${who} can need up to ${gb(neededBytes)} of memory, including 1 GB for the system, and there is ${gb(systemBytes)}. When memory runs out, the system kills processes. Add memory, lower workers.count, or lower the heap limit with --max-old-space-size.`;
}
