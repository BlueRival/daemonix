// How often a run is made. Most are made once. A run that measures time can be made again: the
// machine may stand still for a moment, and one measurement cannot tell that from Daemonix
// getting slower. A real slowdown is there in every attempt.

import type { Ran } from './checks.mts';
import type { Outcome } from './spawn.mts';

const MOST_ATTEMPTS = 3;

/** What a run was, and the reasons it differs from what is wanted. */
export interface Attempt {
  readonly ran: Ran;
  readonly faults: readonly string[];
}

/** How a run is judged, and when it may be made again. */
interface Judged {
  readonly faults: (ran: Ran) => readonly string[];
  /** True when nothing is wrong with the run but that it was slow. */
  readonly onlySlow?: (ran: Ran) => boolean;
}

/**
 * Makes the run, and again while it was only slow, up to 3 times. Returns every attempt. The
 * last one is the result.
 */
export function attemptsOf(
  { faults, onlySlow }: Judged,
  start: () => Outcome,
): readonly Attempt[] {
  const attempts: Attempt[] = [];
  let again = true;
  while (again) {
    const { ran, faults: early } = start();
    const found = [...early, ...faults(ran)];
    attempts.push({ ran, faults: found });
    again =
      found.length > 0 &&
      early.length === 0 &&
      attempts.length < MOST_ATTEMPTS &&
      onlySlow?.(ran) === true;
  }
  return attempts;
}
