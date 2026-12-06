// The messages a worker sends to the primary process. They go over the channel that the
// cluster of Node.js opens between the two. The app may send its own messages over the same
// channel, and the primary process sees those too. So the primary process acts only on a
// message that fits a schema here exactly, and leaves every other message to the app.

import { z } from 'zod';
import type { Unchecked } from './parse';
import type { MemorySample } from './system';

const initFinishedSchema = z.strictObject({
  daemonix: z.literal('app.init() finished'),
});

/**
 * The worker has finished app.init(). The primary process holds the time limit of init(),
 * because a worker whose init() blocks its event loop cannot run a timer of its own.
 */
export const INIT_FINISHED: z.output<typeof initFinishedSchema> = {
  daemonix: 'app.init() finished',
};

export function isInitFinished(message: Unchecked): boolean {
  return initFinishedSchema.safeParse(message).success;
}

// Bytes: whole, and never below 0.
const bytesSchema = z.int().min(0);

const memoryProfileSchema = z.strictObject({
  daemonix: z.literal('worker memory'),
  heapUsedBytes: bytesSchema,
  heapLimitBytes: bytesSchema,
  oldSpaceUsedBytes: bytesSchema,
  // At least 1: the percent of the limit divides by it.
  oldSpaceLimitBytes: z.int().min(1),
  externalBytes: bytesSchema,
  residentBytes: bytesSchema,
});

/**
 * The memory of a worker, which only the worker can read: the V8 heap is inside the process,
 * where the operating system cannot see it. A worker sends one when it starts, and again
 * every 2 seconds. The primary process replaces a worker whose old space grows toward its
 * limit.
 */
export type MemoryProfile = z.output<typeof memoryProfileSchema>;

export function memoryProfile(sample: MemorySample): MemoryProfile {
  return { daemonix: 'worker memory', ...sample };
}

/** The message as a memory profile, or undefined when it is some other message. */
export function asMemoryProfile(message: Unchecked): MemoryProfile | undefined {
  return memoryProfileSchema.safeParse(message).data;
}
