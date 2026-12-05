// The messages a worker sends to the primary process. They go over the channel that the
// cluster of Node.js opens between the two. The app may send its own messages over the same
// channel, and the primary process sees those too. So the primary process acts only on a
// message that fits a schema here exactly, and leaves every other message to the app.

import { z } from 'zod';
import type { Unchecked } from './parse';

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
