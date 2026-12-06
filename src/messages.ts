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

const memoryProfileSchema = z.strictObject({
  daemonix: z.literal('worker memory'),
  heapUsedBytes: z.number(),
  heapLimitBytes: z.number(),
  residentBytes: z.number(),
});

/**
 * The memory of a worker, which only the worker can read: the V8 heap is inside the process,
 * where the operating system cannot see it. A worker sends one when it starts, and again
 * every 30 seconds. Daemonix does not act on it in the primary process: it is for the app.
 */
export type MemoryProfile = z.output<typeof memoryProfileSchema>;

export function memoryProfile(sample: MemorySample): MemoryProfile {
  return { daemonix: 'worker memory', ...sample };
}
