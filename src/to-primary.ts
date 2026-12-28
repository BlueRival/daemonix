// Sends a message from a worker to the primary process, over the channel that the cluster
// of Node.js opens between the two.

import type { Unchecked } from './validate';
import type { ProcessLike } from './system';
import { describeThrown } from './thrown';

/** Is told why a message was not sent, with the stack trace when there is one. */
export type NotSent = (reason: string, stack?: string) => void;

/**
 * Sends the message to the primary process. A message that cannot be sent is reported to
 * `notSent` and never thrown: what a message that did not arrive costs differs per message,
 * so the caller decides what to do about it.
 */
export function sendToPrimary(
  process: ProcessLike,
  message: Unchecked,
  notSent: NotSent,
): void {
  if (process.send === undefined) {
    notSent('this process has no channel to a primary process');
    return;
  }
  try {
    // send() is called on the process, not taken off it: Node.js reads the channel from
    // `this` inside send().
    process.send(message, error => {
      if (error !== null) {
        notSent(error.message, error.stack);
      }
    });
  } catch (caught) {
    const { message: reason, stack } = describeThrown(caught);
    notSent(reason, stack);
  }
}
