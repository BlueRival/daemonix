// Where the heap of a worker is heading: a line through its recent readings, extended a
// little into the future.

/** One reading of a heap: its size, and when the primary process received it. */
export interface Reading {
  readonly atMs: number;
  readonly bytes: number;
}

// Long enough to see a trend through the saw-tooth of garbage collection, short enough to
// follow a change in how fast the heap grows.
const WINDOW_MS = 30_000;

// How far ahead the line is extended: time for a replacement worker to start.
const AHEAD_MS = 10_000;

// A line through fewer readings than this follows noise more than a trend.
const LEAST_READINGS = 5;

/** The readings with this one added, and the ones more than 30 seconds older dropped. */
export function addReading(
  readings: readonly Reading[],
  reading: Reading,
): readonly Reading[] {
  return [...readings, reading].filter(
    kept => reading.atMs - kept.atMs <= WINDOW_MS,
  );
}

// The middle value, or the mean of the two middle values. Callers pass at least one value.
function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.slice(
    Math.floor((sorted.length - 1) / 2),
    Math.floor(sorted.length / 2) + 1,
  );
  return middle.reduce((sum, value) => sum + value, 0) / middle.length;
}

// The median of the slopes between every pair of readings (the Theil-Sen line). A least-
// squares line is not used: one high reading taken just before the garbage is collected
// pulls it far up, while it moves the median of the slopes very little.
function slope(readings: readonly Reading[]): number {
  const slopes: number[] = [];
  for (let first = 0; first < readings.length; first += 1) {
    for (let second = first + 1; second < readings.length; second += 1) {
      const a = readings[first];
      const b = readings[second];
      if (a !== undefined && b !== undefined && a.atMs !== b.atMs) {
        slopes.push((b.bytes - a.bytes) / (b.atMs - a.atMs));
      }
    }
  }
  return slopes.length === 0 ? 0 : median(slopes);
}

/**
 * The size of the heap 10 seconds after the newest reading, in whole bytes, on the line
 * through the readings. Undefined while there are fewer than 5 readings.
 */
export function project(readings: readonly Reading[]): number | undefined {
  const newest = readings.at(-1);
  if (newest === undefined || readings.length < LEAST_READINGS) {
    return undefined;
  }
  const rate = slope(readings);
  const offset = median(readings.map(({ atMs, bytes }) => bytes - rate * atMs));
  return Math.round(offset + rate * (newest.atMs + AHEAD_MS));
}
