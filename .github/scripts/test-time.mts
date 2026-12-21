// Writes how long a CI run took into the summary of the run, and a warning or a notice with
// the limit testTimeMinutes of .github/metrics.json. JOBS is a JSON list of the completed jobs
// of the run, each with its name and GitHub's times of it. See test-time-rules.mts.

import { appendFileSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { METRICS_FILE, metricsFileSchema } from './metrics-rules.mts';
import { parseWith } from './parse.mts';
import { ratchetReport, testTime } from './test-time-rules.mts';

const MAX_TEXT = 1000;
const MAX_JOBS = 256;
const MAX_INPUT = 1_000_000;

const environmentSchema = z.object({
  JOBS: z.string().max(MAX_INPUT),
  GITHUB_STEP_SUMMARY: z.string().max(MAX_TEXT).optional(),
});

const jobsSchema = z
  .array(
    z.object({
      name: z.string().max(MAX_TEXT),
      createdAt: z.iso.datetime(),
      startedAt: z.iso.datetime(),
      completedAt: z.iso.datetime(),
    }),
  )
  .max(MAX_JOBS);

const minutes = (seconds: number): string => (seconds / 60).toFixed(1);

try {
  const input = parseWith(
    environmentSchema,
    // Only these variables, read by name: the rest of the environment may hold secrets.
    {
      JOBS: process.env['JOBS'],
      GITHUB_STEP_SUMMARY: process.env['GITHUB_STEP_SUMMARY'],
    },
    'JOBS or GITHUB_STEP_SUMMARY is not valid',
  );
  const jobs = parseWith(
    jobsSchema,
    JSON.parse(input.JOBS),
    'JOBS is not a list of jobs',
  );
  const { testTimeMinutes } = parseWith(
    metricsFileSchema,
    JSON.parse(readFileSync(METRICS_FILE, 'utf8')),
    `${METRICS_FILE} is not valid`,
  );
  const time = testTime(jobs);
  const report = ratchetReport(time, testTimeMinutes);
  console.log(`::${report.level}::${report.text}`);
  if (input.GITHUB_STEP_SUMMARY !== undefined) {
    appendFileSync(
      input.GITHUB_STEP_SUMMARY,
      [
        '### Test time',
        '',
        report.text,
        '',
        `- From the first job created to the last job completed: ${minutes(time.wallSeconds)} minutes`,
        `- Time on runners, every job added up: ${minutes(time.runnerSeconds)} minutes`,
        `- Longest job: ${time.longest.name}, ${minutes(time.longest.seconds)} minutes`,
        '',
      ].join('\n'),
    );
  }
} catch (caught) {
  if (!(caught instanceof Error)) {
    throw caught;
  }
  console.error(caught.message);
  process.exitCode = 1;
}
