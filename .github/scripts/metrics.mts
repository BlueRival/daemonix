// Measures the health metrics of the project and compares each with .github/metrics.json. See
// metrics-rules.mts for which ones fail and which only warn.
//
//   npm run metrics              measure and compare (CI does this)
//   npm run metrics -- --write   also record what got better, the count of the tests and the
//                                size of the package
//
// Run npm test first: it writes the coverage and the count of the tests into coverage/. The
// other metrics come from oxlint, npm, the OpenSSF Scorecard, the OpenSSF Best Practices badge
// and GitHub. GitHub is asked through gh, which needs GH_TOKEN in a workflow. testTimeMinutes
// is not measured here: the Test time job of CI measures the run it is in.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import {
  coverageSchema,
  levelSchema,
  type Measured,
  METRICS_FILE,
  metricsFileSchema,
  minutesBetween,
  report,
  updated,
} from './metrics-rules.mts';
import { parseWith } from './parse.mts';

const PACKAGE = 'daemonix';
const REPOSITORY = 'BlueRival/daemonix';
const COVERAGE_FILE = 'coverage/coverage-summary.json';
const TESTS_FILE = 'coverage/tests.json';
const OXLINT = 'node_modules/.bin/oxlint';

// Only ends a command or a request that hangs.
const HANG_LIMIT_MS = 60_000;
const MAX_OUTPUT = 50_000_000;
const MAX_COUNT = 1_000_000;

const count = z.number().int().min(0).max(MAX_COUNT);
const covered = z.object({ pct: z.number() }).transform(each => each.pct);

const summarySchema = z.object({
  total: z
    .object({
      lines: covered,
      branches: covered,
      functions: covered,
      statements: covered,
    })
    .pipe(coverageSchema),
});
const testsSchema = z.object({ numTotalTests: count });
const lintSchema = z.object({ diagnostics: z.array(z.object({})) });
const auditSchema = z.object({
  metadata: z.object({ vulnerabilities: z.object({ total: count }) }),
});
// npm pack --dry-run --json: one entry for the one package.
const packSchema = z.tuple([
  z.object({
    unpackedSize: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  }),
]);
const scorecardSchema = z.object({ score: z.number().min(0).max(10) });
const badgeSchema = z.record(z.string(), z.json());
const commitSchema = z.object({
  commit: z.object({ committer: z.object({ date: z.iso.datetime() }) }),
});
const publishedSchema = z.object({
  'dist-tags.latest': z.string().regex(/^\d+\.\d+\.\d+$/u),
  time: z.record(z.string(), z.iso.datetime()),
});

function readWith<Schema extends z.ZodType>(
  schema: Schema,
  file: string,
): z.output<Schema> {
  return parseWith(
    schema,
    JSON.parse(readFileSync(file, 'utf8')),
    `${file} is not valid`,
  );
}

/** The JSON a command prints, also when it exits with a code other than 0, as npm audit does. */
function printed<Schema extends z.ZodType>(
  schema: Schema,
  command: string,
  args: readonly string[],
): z.output<Schema> {
  const { error, stdout, stderr } = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: MAX_OUTPUT,
    timeout: HANG_LIMIT_MS,
    killSignal: 'SIGKILL',
  });
  if (error !== undefined) {
    throw error;
  }
  const said = `${command} ${args.join(' ')}`;
  if (stdout === '') {
    throw new Error(`${said} printed nothing: ${stderr}`);
  }
  return parseWith(
    schema,
    JSON.parse(stdout),
    `${said} gave an unknown answer`,
  );
}

async function fetched<Schema extends z.ZodType>(
  schema: Schema,
  url: string,
): Promise<z.output<Schema>> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(HANG_LIMIT_MS),
  });
  if (!response.ok) {
    throw new Error(`${url} answered ${String(response.status)}`);
  }
  return parseWith(
    schema,
    await response.json(),
    `${url} gave an unknown answer`,
  );
}

/** What a service answers. When it does not, undefined, with the reason in the log. */
async function ask<T>(
  question: () => T | Promise<T>,
): Promise<Awaited<T> | undefined> {
  try {
    return await question();
  } catch (caught) {
    if (!(caught instanceof Error)) {
      throw caught;
    }
    console.log(caught.message);
    return undefined;
  }
}

const vulnerabilities = (): number =>
  printed(auditSchema, 'npm', ['audit', '--json']).metadata.vulnerabilities
    .total;

async function scorecard(): Promise<number> {
  const url = `https://api.securityscorecards.dev/projects/github.com/${REPOSITORY}`;
  return (await fetched(scorecardSchema, url)).score;
}

async function bestPracticesLevel(
  project: number,
): Promise<z.output<typeof levelSchema>> {
  const url = `https://www.bestpractices.dev/projects/${String(project)}.json`;
  const badge = await fetched(badgeSchema, url);
  return parseWith(
    levelSchema,
    badge['badge_level'],
    `${url} gave an unknown level`,
  );
}

/** From the merge that made the newest version on npm to the time npm gives for it. */
function releaseMinutes(): number {
  const { time, 'dist-tags.latest': latest } = printed(publishedSchema, 'npm', [
    'view',
    PACKAGE,
    'dist-tags.latest',
    'time',
    '--json',
  ]);
  const { commit } = printed(commitSchema, 'gh', [
    'api',
    `repos/${REPOSITORY}/commits/v${latest}`,
  ]);
  const published = time[latest];
  if (published === undefined) {
    throw new Error(`npm gave no time for ${latest}`);
  }
  return minutesBetween(commit.committer.date, published);
}

async function measure(project: number): Promise<Measured> {
  const [packed] = printed(packSchema, 'npm', ['pack', '--dry-run', '--json']);
  return {
    coverage: readWith(summarySchema, COVERAGE_FILE).total,
    tests: readWith(testsSchema, TESTS_FILE).numTotalTests,
    lintWarnings: printed(lintSchema, OXLINT, ['--format=json']).diagnostics
      .length,
    bytes: packed.unpackedSize,
    vulnerabilities: await ask(vulnerabilities),
    scorecard: await ask(scorecard),
    bestPracticesLevel: await ask(
      async () => await bestPracticesLevel(project),
    ),
    releaseMinutes: await ask(releaseMinutes),
  };
}

try {
  const recorded = readWith(metricsFileSchema, METRICS_FILE);
  const measured = await measure(recorded.bestPracticesProject);
  // The report is against the file as it is after --write.
  const write = process.argv.includes('--write');
  const file = write ? updated(recorded, measured) : recorded;
  if (write) {
    writeFileSync(METRICS_FILE, `${JSON.stringify(file, null, 2)}\n`);
  }
  const lines = report(file, measured);
  for (const line of lines) {
    console.log(`::${line.level}::${line.text}`);
  }
  if (lines.some(line => line.level === 'error')) {
    process.exitCode = 1;
  }
} catch (caught) {
  if (!(caught instanceof Error)) {
    throw caught;
  }
  console.error(caught.message);
  process.exitCode = 1;
}
