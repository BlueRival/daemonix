// Decides, from the memory profiles of a worker, whether the primary process must replace
// it before its heap runs out.

import type { MemoryLimits } from './config';
import { addReading, project, type Reading } from './memory-trend';
import type { MemoryProfile } from './messages';

/**
 * What the primary process must do about a worker:
 * - none: nothing.
 * - restart: start a replacement, then stop this worker with SIGTERM.
 * - kill: SIGKILL now, before the heap runs out on its own.
 * - heap too small: the heap is already near its limit right after app.init(). A new
 *   worker would start the same way, so a restart cannot help; only a larger limit can.
 */
export type MemoryVerdict = 'heap too small' | 'kill' | 'none' | 'restart';

/** What the watch knows about one worker besides its readings. */
export interface Standing {
  // Projections in a row at or above the restart percent.
  readonly above: number;
  // A projection has been judged.
  readonly judged: boolean;
  // The heap was too small from the start: never restarted for memory.
  readonly exempt: boolean;
}

export const FRESH: Standing = { above: 0, judged: false, exempt: false };

// A heap reading can be high only because the garbage has not been collected yet. Two
// projections in a row show the growth is real; a graceful restart then has time.
const ABOVE_IN_A_ROW = 2;

/** The verdict on one projection, as a percent of the heap limit. */
export function judgePercent(
  standing: Standing,
  percent: number,
  limits: MemoryLimits,
): { readonly verdict: MemoryVerdict; readonly standing: Standing } {
  const judged = { ...standing, judged: true };
  if (percent >= limits.killAtPercent) {
    return { verdict: 'kill', standing: judged };
  }
  if (percent < limits.restartAtPercent) {
    return { verdict: 'none', standing: { ...judged, above: 0 } };
  }
  if (!standing.judged) {
    return { verdict: 'heap too small', standing: { ...judged, exempt: true } };
  }
  const above = standing.above + 1;
  const restart = !standing.exempt && above >= ABOVE_IN_A_ROW;
  return {
    verdict: restart ? 'restart' : 'none',
    standing: { ...judged, above },
  };
}

/** A verdict, with the numbers it rests on. */
export interface MemoryJudgment {
  readonly verdict: MemoryVerdict;
  readonly projectedBytes: number;
  readonly limitBytes: number;
}

interface Trend {
  readonly readings: readonly Reading[];
  readonly standing: Standing;
}

const PERCENT = 100;

/** The memory trend of each worker the primary process watches. */
export class MemoryWatch<Key> {
  readonly #limits: MemoryLimits;
  readonly #trends = new Map<Key, Trend>();

  constructor(limits: MemoryLimits) {
    this.#limits = limits;
  }

  /** Starts watching a worker, from no readings. */
  watch(key: Key): void {
    this.#trends.set(key, { readings: [], standing: FRESH });
  }

  forget(key: Key): void {
    this.#trends.delete(key);
  }

  /**
   * Adds the profile, received at `atMs`, to the readings of the worker, and judges them.
   * Undefined when the worker is not watched, or has too few readings to judge.
   */
  judge(
    key: Key,
    profile: Readonly<MemoryProfile>,
    atMs: number,
  ): MemoryJudgment | undefined {
    const trend = this.#trends.get(key);
    if (trend === undefined) {
      return undefined;
    }
    const readings = addReading(trend.readings, {
      atMs,
      bytes: profile.oldSpaceUsedBytes,
    });
    const projectedBytes = project(readings);
    if (projectedBytes === undefined) {
      this.#trends.set(key, { ...trend, readings });
      return undefined;
    }
    const percent = (projectedBytes * PERCENT) / profile.oldSpaceLimitBytes;
    const judged = judgePercent(trend.standing, percent, this.#limits);
    this.#trends.set(key, { readings, standing: judged.standing });
    return {
      verdict: judged.verdict,
      projectedBytes,
      limitBytes: profile.oldSpaceLimitBytes,
    };
  }
}
