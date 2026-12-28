// The messages a worker sends to the primary process. They go over the channel that the
// cluster of Node.js opens between the two. The app may send its own messages over the same
// channel, and the primary process sees those too. So the primary process acts only on a
// message that has exactly the shape of one here, and leaves every other message to the app.

import {
  isInRange,
  isObject,
  isWholeNumber,
  otherNames,
  type Unchecked,
} from './validate';
import type { MemorySample } from './system';

/**
 * The worker has finished app.init(). The primary process holds the time limit of init(),
 * because a worker whose init() blocks its event loop cannot run a timer of its own.
 */
export const INIT_FINISHED = { daemonix: 'app.init() finished' } as const;

export function isInitFinished(message: Unchecked): boolean {
  return (
    isObject(message) &&
    message['daemonix'] === INIT_FINISHED.daemonix &&
    otherNames(message, ['daemonix']).length === 0
  );
}

/**
 * The memory of a worker, which only the worker can read: the V8 heap is inside the process,
 * where the operating system cannot see it. A worker sends one when it starts, and again
 * every 2 seconds. The primary process replaces a worker whose old space grows toward its
 * limit.
 */
export interface MemoryProfile {
  daemonix: 'worker memory';
  heapUsedBytes: number;
  heapLimitBytes: number;
  oldSpaceUsedBytes: number;
  oldSpaceLimitBytes: number;
  externalBytes: number;
  residentBytes: number;
}

// The least each number of a memory profile can be. All are whole.
const LEAST_BYTES: Readonly<Record<keyof MemorySample, number>> = {
  heapUsedBytes: 0,
  heapLimitBytes: 0,
  oldSpaceUsedBytes: 0,
  // At least 1: the percent of the limit divides by it.
  oldSpaceLimitBytes: 1,
  externalBytes: 0,
  residentBytes: 0,
};

export function memoryProfile(sample: MemorySample): MemoryProfile {
  return { daemonix: 'worker memory', ...sample };
}

function isMemoryProfile(message: Unchecked): message is MemoryProfile {
  return (
    isObject(message) &&
    message['daemonix'] === 'worker memory' &&
    otherNames(message, ['daemonix', ...Object.keys(LEAST_BYTES)]).length ===
      0 &&
    Object.entries(LEAST_BYTES).every(([name, min]) => {
      const bytes = message[name];
      return (
        isWholeNumber(bytes) &&
        isInRange(bytes, { min, max: Number.MAX_SAFE_INTEGER })
      );
    })
  );
}

/** The message as a memory profile, or undefined when it is some other message. */
export function asMemoryProfile(message: Unchecked): MemoryProfile | undefined {
  return isMemoryProfile(message) ? message : undefined;
}
