// Prints whether the release queue may merge a pull request: "ready", "ready without: " and
// the outside checks whose service is down (outside-rules.mts), "wait: " and the required checks that have not passed yet, "failed: " and the required checks that failed,
// or "rerun: " and the ids of the workflow runs to start again, because their required checks
// failed before this turn. REQUIRED is a JSON list of the names of the checks the branch
// requires, CHECKS the JSON list that `gh pr checks --json name,bucket,startedAt,completedAt,link` prints,
// SINCE the time this turn began, and RERUN true once the queue ran the old failures again.

import { z } from 'zod';
import {
  type OutsideCheck,
  partsDown,
  readinessWithOutside,
  statusPageSchema,
} from './outside-rules.mts';
import { parseWith } from './parse.mts';

const MAX_TEXT = 200;
const MAX_LINK = 2000;
const MAX_CHECKS = 512;
const MAX_INPUT = 200_000;

// Only ends a request that hangs.
const HANG_LIMIT_MS = 10_000;

const environmentSchema = z.object({
  REQUIRED: z.string().max(MAX_INPUT),
  CHECKS: z.string().max(MAX_INPUT),
  SINCE: z.iso.datetime(),
  RERUN: z.enum(['true', 'false']),
});

const requiredSchema = z.array(z.string().max(MAX_TEXT)).max(MAX_CHECKS);

const checksSchema = z
  .array(
    z.object({
      name: z.string().max(MAX_TEXT),
      bucket: z.string().max(MAX_TEXT),
      startedAt: z.string().max(MAX_TEXT),
      completedAt: z.string().max(MAX_TEXT),
      link: z.string().max(MAX_LINK),
    }),
  )
  .max(MAX_CHECKS);

// Whether the company behind the check says that its service is down. A page that cannot be
// read says nothing, so the queue goes on waiting.
async function isDown({ check, page, parts }: OutsideCheck): Promise<boolean> {
  try {
    const response = await fetch(page, {
      signal: AbortSignal.timeout(HANG_LIMIT_MS),
    });
    const down = partsDown(
      { check, page, parts },
      parseWith(
        statusPageSchema,
        await response.json(),
        `${page} is not known`,
      ),
    );
    const state = down.length === 0 ? 'works' : down.join(', ');
    console.error(`${check} is late. ${page}: ${state}`);
    return down.length > 0;
  } catch (caught) {
    if (!(caught instanceof Error)) {
      throw caught;
    }
    console.error(`${check} is late. ${page}: ${caught.message}`);
    return false;
  }
}

// What to do about outside checks that had their time: merge without them only when the
// service of each one is down.
async function withoutLate(late: readonly OutsideCheck[]): Promise<string> {
  const down = await Promise.all(late.map(isDown));
  const names = late.map(each => each.check).join(', ');
  return down.every(Boolean) ? `ready without: ${names}` : `wait: ${names}`;
}

try {
  const input = parseWith(
    environmentSchema,
    // Only these variables, read by name: the rest of the environment may hold secrets.
    {
      REQUIRED: process.env['REQUIRED'],
      CHECKS: process.env['CHECKS'],
      SINCE: process.env['SINCE'],
      RERUN: process.env['RERUN'],
    },
    'REQUIRED, CHECKS, SINCE or RERUN is not valid',
  );
  const required = parseWith(
    requiredSchema,
    JSON.parse(input.REQUIRED),
    'REQUIRED is not a list of check names',
  );
  const checks = parseWith(
    checksSchema,
    JSON.parse(input.CHECKS),
    'CHECKS is not a list of checks',
  );
  const readiness = readinessWithOutside(required, checks, {
    now: Date.now(),
    since: input.SINCE,
    rerun: input.RERUN === 'true',
  });
  if (readiness.state === 'ready') {
    console.log('ready');
  } else if (readiness.state === 'late') {
    console.log(await withoutLate(readiness.late));
  } else if (readiness.state === 'wait') {
    console.log(`wait: ${readiness.waiting.join(', ')}`);
  } else if (readiness.state === 'rerun') {
    console.log(`rerun: ${readiness.runs.join(' ')}`);
  } else {
    console.log(`failed: ${readiness.failed.join(', ')}`);
  }
} catch (caught) {
  if (!(caught instanceof Error)) {
    throw caught;
  }
  console.error(caught.message);
  process.exitCode = 1;
}
