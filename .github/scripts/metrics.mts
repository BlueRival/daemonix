// Compares the size of the package with .github/metrics.json. Run from the root of the
// repository, with the report of `npm pack --dry-run --json` on standard input.
//
//   write  records the size in the file, and the ceiling its comparable packages give
//          (npm run metrics does this).
//   check  fails when the package is above the ceiling (CI does this).

import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import {
  METRICS_FILE,
  metricsFileSchema,
  packageSize,
  sizeCeiling,
} from './metrics-rules.mts';
import { parseWith } from './parse.mts';

const STANDARD_INPUT = 0;

// One entry for the one package.
const packSchema = z.tuple([
  z.object({
    unpackedSize: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  }),
]);

try {
  const action = parseWith(
    z.enum(['write', 'check']),
    process.argv[2],
    'Usage: npm pack --dry-run --json | node .github/scripts/metrics.mts write|check',
  );
  const [{ unpackedSize }] = parseWith(
    packSchema,
    JSON.parse(readFileSync(STANDARD_INPUT, 'utf8')),
    'Standard input is not the report of npm pack --dry-run --json',
  );
  const recorded = parseWith(
    metricsFileSchema,
    JSON.parse(readFileSync(METRICS_FILE, 'utf8')),
    `${METRICS_FILE} is not valid`,
  );
  if (action === 'write') {
    const size = {
      ...recorded.size,
      bytes: unpackedSize,
      ceiling: sizeCeiling(recorded.size.comparables),
    };
    writeFileSync(METRICS_FILE, `${JSON.stringify({ size }, null, 2)}\n`);
  } else {
    const report = packageSize(recorded.size, unpackedSize);
    console.log(`::${report.fails ? 'error' : 'notice'}::${report.text}`);
    if (report.fails) {
      process.exitCode = 1;
    }
  }
} catch (caught) {
  if (!(caught instanceof Error)) {
    throw caught;
  }
  console.error(caught.message);
  process.exitCode = 1;
}
