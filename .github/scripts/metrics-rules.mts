// The rules for the health metrics kept in .github/metrics.json. Each metric holds what the
// file records or gets better.
//
// - Coverage, lint warnings and known vulnerabilities fail CI when they get worse.
// - The Scorecard score, the Best Practices level and the time from the merge to npm only
//   warn: they measure main and outside services, not the pull request.
// - The count of the tests is recorded and never judged: fewer, better tests are fine.
// - testTimeMinutes is the limit of the Test time job of CI (test-time-rules.mts).
// - The size of the package may grow freely up to its ceiling, 125 percent of the median of
//   the comparable packages the file names. CI fails a package above the ceiling, so it is
//   never released.
//
// The comparable packages are the five on npm with the most of the features of Daemonix. Each
// can run a worker for each CPU, replaces a worker that stops, and gives a worker a limited time
// to stop. They are compared again at each major release, and when Daemonix gets a feature
// they lack.

import { z } from 'zod';

export const METRICS_FILE = '.github/metrics.json';

const CEILING_PERCENT = 125;
const PERCENT = 100;

const MAX_COUNT = 1_000_000;
const MAX_MINUTES = 600;
const MAX_SCORE = 10;
const MAX_BYTES = 1_000_000_000;
const MAX_NAME = 214;
const MAX_WHY = 400;
const MIN_COMPARABLES = 2;
const MAX_COMPARABLES = 5;

const bytes = z.number().int().min(1).max(MAX_BYTES);

// A published package that does the same job.
const comparableSchema = z
  .object({
    name: z.string().min(1).max(MAX_NAME),
    version: z.string().min(1).max(MAX_NAME),
    // Its unpacked size on npm (dist.unpackedSize).
    bytes,
    // One line on why it compares.
    why: z.string().min(1).max(MAX_WHY),
  })
  .readonly();

/** The levels of the OpenSSF Best Practices badge, from the lowest. */
const LEVELS = ['none', 'in_progress', 'passing', 'silver', 'gold'] as const;

export const levelSchema = z.enum(LEVELS);

type Level = z.infer<typeof levelSchema>;

const percent = z.number().min(0).max(PERCENT);
const count = z.number().int().min(0).max(MAX_COUNT);

export const coverageSchema = z
  .object({
    lines: percent,
    branches: percent,
    functions: percent,
    statements: percent,
  })
  .readonly();

/** The schema of the file. */
export const metricsFileSchema = z
  .strictObject({
    coverage: coverageSchema,
    tests: count,
    // The limit on the minutes a run of CI takes.
    testTimeMinutes: z.number().int().min(1).max(MAX_MINUTES),
    // The limit on the minutes from the merge of a pull request to its version on npm.
    releaseMinutes: z.number().int().min(1).max(MAX_MINUTES),
    lintWarnings: count,
    vulnerabilities: count,
    scorecard: z.number().min(0).max(MAX_SCORE),
    bestPracticesLevel: levelSchema,
    // The number of the project on bestpractices.dev.
    bestPracticesProject: z.number().int().min(1),
    size: z
      .object({
        // The unpacked size of this package, as npm pack --dry-run reports it.
        bytes,
        // The most bytes the package may have: sizeCeiling of the comparable packages.
        ceiling: bytes,
        comparables: z
          .array(comparableSchema)
          .min(MIN_COMPARABLES)
          .max(MAX_COMPARABLES)
          .readonly(),
      })
      .readonly(),
  })
  .readonly();

export type MetricsFile = z.infer<typeof metricsFileSchema>;

type Coverage = z.infer<typeof coverageSchema>;

/** What was measured. A metric of a service that did not answer is undefined. */
export interface Measured {
  readonly coverage: Coverage;
  readonly tests: number;
  readonly lintWarnings: number;
  readonly vulnerabilities: number | undefined;
  readonly scorecard: number | undefined;
  readonly bestPracticesLevel: Level | undefined;
  readonly releaseMinutes: number | undefined;
  /** The unpacked size of the package. */
  readonly bytes: number;
}

export interface Line {
  readonly level: 'error' | 'warning' | 'notice';
  readonly text: string;
}

type Comparable = z.infer<typeof comparableSchema>;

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
      text: `${METRICS_FILE} records a ceiling of ${String(size.ceiling)} bytes, and its comparable packages give ${String(ceiling)}. Run npm run metrics -- --write and commit ${METRICS_FILE}.`,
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
        : `${within}. ${METRICS_FILE} records ${String(size.bytes)} bytes: npm run metrics -- --write updates it.`,
  };
}

/** Minutes from `from` to `to`, two ISO times, to one decimal. */
export function minutesBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 6000) / 10;
}

/** One metric that has a better direction: what the file holds and what was measured. */
interface Ratchet {
  readonly name: string;
  readonly recorded: number;
  readonly measured: number | undefined;
  readonly better: 'higher' | 'lower';
  /** The level of the line when the metric got worse. */
  readonly worse: 'error' | 'warning';
  /** How a value is shown. */
  readonly show?: (value: number) => string;
}

function ratchetLine(metric: Ratchet): Line {
  const { name, recorded, measured, better, worse, show = String } = metric;
  if (measured === undefined) {
    return { level: 'warning', text: `${name}: not measured.` };
  }
  const said = `${name}: ${show(measured)}`;
  if (measured === recorded) {
    return { level: 'notice', text: `${said}, as ${METRICS_FILE} records.` };
  }
  return measured > recorded === (better === 'higher')
    ? {
        level: 'notice',
        text: `${said}, better than the ${show(recorded)} in ${METRICS_FILE}: npm run metrics -- --write records it.`,
      }
    : {
        level: worse,
        text: `${said}, worse than the ${show(recorded)} in ${METRICS_FILE}.`,
      };
}

function releaseLine(limit: number, measured: number | undefined): Line {
  const name = 'Minutes from the merge to npm';
  if (measured === undefined) {
    return { level: 'warning', text: `${name}: not measured.` };
  }
  return measured > limit
    ? {
        level: 'warning',
        text: `${name}: ${String(measured)}, over the limit of ${String(limit)} in ${METRICS_FILE}.`,
      }
    : {
        level: 'notice',
        text: `${name}: ${String(measured)}, within the limit of ${String(limit)} in ${METRICS_FILE}.`,
      };
}

const rank = (level: Level): number => LEVELS.indexOf(level);

const COVERAGE_KINDS = [
  ['Line coverage', 'lines'],
  ['Branch coverage', 'branches'],
  ['Function coverage', 'functions'],
  ['Statement coverage', 'statements'],
] as const;

/** The metrics of the code in the pull request: worse fails. */
function codeRatchets(
  recorded: MetricsFile,
  measured: Measured,
): readonly Ratchet[] {
  const coverage = COVERAGE_KINDS.map(([name, kind]): Ratchet => ({
    name,
    recorded: recorded.coverage[kind],
    measured: measured.coverage[kind],
    better: 'higher',
    worse: 'error',
  }));
  return [
    ...coverage,
    {
      name: 'Lint warnings',
      recorded: recorded.lintWarnings,
      measured: measured.lintWarnings,
      better: 'lower',
      worse: 'error',
    },
    {
      name: 'Known vulnerabilities',
      recorded: recorded.vulnerabilities,
      measured: measured.vulnerabilities,
      better: 'lower',
      worse: 'error',
    },
  ];
}

/** The metrics that services give for main: worse warns. */
function serviceRatchets(
  recorded: MetricsFile,
  measured: Measured,
): readonly Ratchet[] {
  const level = measured.bestPracticesLevel;
  return [
    {
      name: 'Scorecard score',
      recorded: recorded.scorecard,
      measured: measured.scorecard,
      better: 'higher',
      worse: 'warning',
    },
    {
      name: 'Best Practices level',
      recorded: rank(recorded.bestPracticesLevel),
      measured: level === undefined ? undefined : rank(level),
      better: 'higher',
      worse: 'warning',
      show: value => LEVELS[value] ?? String(value),
    },
  ];
}

/** One line for each metric, against what the file records. An error fails CI. */
export function report(
  recorded: MetricsFile,
  measured: Measured,
): readonly Line[] {
  const ratchets = [
    ...codeRatchets(recorded, measured),
    ...serviceRatchets(recorded, measured),
  ];
  const size = packageSize(recorded.size, measured.bytes);
  return [
    ...ratchets.map(ratchetLine),
    releaseLine(recorded.releaseMinutes, measured.releaseMinutes),
    {
      level: 'notice',
      text: `Tests: ${String(measured.tests)}. ${METRICS_FILE} records ${String(recorded.tests)}.`,
    },
    { level: size.fails ? 'error' : 'notice', text: size.text },
  ];
}

/** The better of two values, or the recorded one when nothing was measured. */
const higher = (recorded: number, measured = recorded): number =>
  Math.max(recorded, measured);
const lower = (recorded: number, measured = recorded): number =>
  Math.min(recorded, measured);

const higherLevel = (recorded: Level, measured = recorded): Level =>
  rank(measured) > rank(recorded) ? measured : recorded;

const higherCoverage = (recorded: Coverage, measured: Coverage): Coverage => ({
  lines: higher(recorded.lines, measured.lines),
  branches: higher(recorded.branches, measured.branches),
  functions: higher(recorded.functions, measured.functions),
  statements: higher(recorded.statements, measured.statements),
});

/**
 * The file after a measurement: each metric that got better, the count of the tests, and the
 * size with its ceiling. The time limits are set by hand.
 */
export function updated(
  recorded: MetricsFile,
  measured: Measured,
): MetricsFile {
  return {
    ...recorded,
    coverage: higherCoverage(recorded.coverage, measured.coverage),
    tests: measured.tests,
    lintWarnings: lower(recorded.lintWarnings, measured.lintWarnings),
    vulnerabilities: lower(recorded.vulnerabilities, measured.vulnerabilities),
    scorecard: higher(recorded.scorecard, measured.scorecard),
    bestPracticesLevel: higherLevel(
      recorded.bestPracticesLevel,
      measured.bestPracticesLevel,
    ),
    size: {
      ...recorded.size,
      bytes: measured.bytes,
      ceiling: sizeCeiling(recorded.size.comparables),
    },
  };
}
