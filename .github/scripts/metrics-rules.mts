// The rules for the numbers kept in .github/metrics.json. It holds the size of what a user
// downloads: npm's unpacked size of the package. The size may grow freely up to its ceiling,
// 125 percent of the median of the comparable packages the file names. CI fails a package
// above the ceiling, so it is never released.
//
// The comparable packages are the five on npm with the most of the features of Daemonix. Each
// can run a worker for each CPU, replaces a worker that stops, and gives a worker a limited time
// to stop. They are compared again at each major release, and when Daemonix gets a feature
// they lack.

import { z } from 'zod';

export const METRICS_FILE = '.github/metrics.json';

const CEILING_PERCENT = 125;
const PERCENT = 100;

const MAX_BYTES = 1_000_000_000;
const MAX_NAME = 214;
const MAX_WHY = 400;
const MIN_COMPARABLES = 2;
const MAX_COMPARABLES = 5;

const bytes = z.number().int().min(1).max(MAX_BYTES);

// A published package that does the same job.
const comparableSchema = z.object({
  name: z.string().min(1).max(MAX_NAME),
  version: z.string().min(1).max(MAX_NAME),
  // Its unpacked size on npm (dist.unpackedSize).
  bytes,
  // One line on why it compares.
  why: z.string().min(1).max(MAX_WHY),
});

/** The schema of the file. */
export const metricsFileSchema = z.object({
  size: z.object({
    // The unpacked size of this package, as npm pack --dry-run reports it.
    bytes,
    // The most bytes the package may have: sizeCeiling of the comparable packages.
    ceiling: bytes,
    comparables: z
      .array(comparableSchema)
      .min(MIN_COMPARABLES)
      .max(MAX_COMPARABLES),
  }),
});

type Comparable = Readonly<z.infer<typeof comparableSchema>>;

interface Size {
  readonly bytes: number;
  readonly ceiling: number;
  readonly comparables: readonly Comparable[];
}

/** 125 percent of the median size of the comparable packages, in whole bytes. */
export function sizeCeiling(comparables: readonly Comparable[]): number {
  const sizes = comparables.map(each => each.bytes).toSorted((a, b) => a - b);
  // One middle size for an odd number of packages, two for an even number.
  const middle = sizes.slice(
    Math.ceil(sizes.length / 2) - 1,
    Math.floor(sizes.length / 2) + 1,
  );
  const median = middle.reduce((sum, each) => sum + each, 0) / middle.length;
  return Math.floor((median * CEILING_PERCENT) / PERCENT);
}

/** What the size of the packed package says against the file. */
interface SizeReport {
  /** True when the package is above its ceiling, or the ceiling in the file is wrong. */
  readonly fails: boolean;
  readonly text: string;
}

/** The unpacked size of the packed package against the ceiling. */
export function packageSize(size: Size, measured: number): SizeReport {
  const ceiling = sizeCeiling(size.comparables);
  if (size.ceiling !== ceiling) {
    return {
      fails: true,
      text: `${METRICS_FILE} records a ceiling of ${String(size.ceiling)} bytes, and its comparable packages give ${String(ceiling)}. Run npm run metrics and commit ${METRICS_FILE}.`,
    };
  }
  if (measured > ceiling) {
    return {
      fails: true,
      text: `The package is ${String(measured)} bytes, above its ceiling of ${String(ceiling)}: ${String(CEILING_PERCENT)} percent of the median of ${String(size.comparables.length)} comparable packages. Make the package smaller.`,
    };
  }
  const within = `The package is ${String(measured)} bytes, within its ceiling of ${String(ceiling)}`;
  return {
    fails: false,
    text:
      measured === size.bytes
        ? `${within}, as ${METRICS_FILE} records.`
        : `${within}. ${METRICS_FILE} records ${String(size.bytes)} bytes: npm run metrics updates it.`,
  };
}
