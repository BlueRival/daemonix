import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import {
  type Measured,
  METRICS_FILE,
  type MetricsFile,
  metricsFileSchema,
  minutesBetween,
  packageSize,
  report,
  sizeCeiling,
  updated,
} from '../../.github/scripts/metrics-rules.mts';

const comparable = (bytes: number) => ({
  name: `package-of-${String(bytes)}`,
  version: '1.0.0',
  bytes,
  why: 'Does the same job.',
});

const size = (bytes: number, ceiling: number) => ({
  bytes,
  ceiling,
  comparables: [comparable(300), comparable(100), comparable(200)],
});

describe('sizeCeiling', () => {
  it('is 125 percent of the middle size of an odd number of packages, in any order', () => {
    assert.equal(
      sizeCeiling([comparable(300), comparable(100), comparable(200)]),
      250,
    );
  });

  it('is 125 percent of the mean of the two middle sizes of an even number of packages', () => {
    assert.equal(
      sizeCeiling([
        comparable(1000),
        comparable(100),
        comparable(200),
        comparable(300),
      ]),
      312,
    );
  });

  it('orders the sizes as numbers, not as text', () => {
    assert.equal(
      sizeCeiling([comparable(1000), comparable(200), comparable(30)]),
      250,
    );
  });
});

describe('packageSize', () => {
  it('passes a package of exactly the ceiling', () => {
    assert.deepEqual(packageSize(size(250, 250), 250), {
      fails: false,
      text: `The package is 250 bytes, within its ceiling of 250, as ${METRICS_FILE} records.`,
    });
  });

  it('passes a package that grew below the ceiling, and names the size on record', () => {
    assert.deepEqual(packageSize(size(200, 250), 240), {
      fails: false,
      text: `The package is 240 bytes, within its ceiling of 250. ${METRICS_FILE} records 200 bytes: npm run metrics -- --write updates it.`,
    });
  });

  it('fails a package one byte above the ceiling', () => {
    assert.deepEqual(packageSize(size(250, 250), 251), {
      fails: true,
      text: 'The package is 251 bytes, above its ceiling of 250: 125 percent of the median of 3 comparable packages. Make the package smaller.',
    });
  });

  it('fails a ceiling that does not follow from the comparable packages', () => {
    assert.deepEqual(packageSize(size(250, 9999), 250), {
      fails: true,
      text: `${METRICS_FILE} records a ceiling of 9999 bytes, and its comparable packages give 250. Run npm run metrics -- --write and commit ${METRICS_FILE}.`,
    });
  });
});

const recorded: MetricsFile = {
  coverageFloor: 90,
  releaseMinutes: 5,
  lintWarnings: 1,
  vulnerabilities: 1,
  scorecard: 9,
  size: size(250, 250),
};

const same: Measured = {
  coverage: { lines: 100, branches: 100, functions: 100, statements: 100 },
  releaseMinutes: 5,
  lintWarnings: 1,
  vulnerabilities: 1,
  scorecard: 9,
  bytes: 250,
};

/** The lines of the report that are not notices. */
const raisedBy = (measured: Partial<Measured>) =>
  report(recorded, { ...same, ...measured }).filter(
    line => line.level !== 'notice',
  );

describe('report', () => {
  it('has no error and no warning when every metric is as recorded', () => {
    assert.deepEqual(raisedBy({}), []);
  });

  it('gives a line for each metric', () => {
    assert.deepEqual(
      report(recorded, same).map(line => line.text.split(':')[0]),
      [
        'Line coverage',
        'Branch coverage',
        'Function coverage',
        'Statement coverage',
        'Lint warnings',
        'Known vulnerabilities',
        'Scorecard score',
        'Minutes from the merge to npm',
        'The package is 250 bytes, within its ceiling of 250, as .github/metrics.json records.',
      ],
    );
  });

  it.each([
    [
      'coverage of one kind below the floor',
      { coverage: { ...same.coverage, branches: 89.9 } },
      `Branch coverage: 89.9, below the floor of 90 in ${METRICS_FILE}.`,
    ],
    [
      'a new lint warning',
      { lintWarnings: 2 },
      `Lint warnings: 2, worse than the 1 in ${METRICS_FILE}.`,
    ],
    [
      'a new vulnerability',
      { vulnerabilities: 2 },
      `Known vulnerabilities: 2, worse than the 1 in ${METRICS_FILE}.`,
    ],
  ])('fails on %s', (_what, measured, text) => {
    assert.deepEqual(raisedBy(measured), [{ level: 'error', text }]);
  });

  it('passes coverage that fell and is still at the floor, and asks for nothing', () => {
    const coverage = { ...same.coverage, lines: 90 };
    assert.deepEqual(report(recorded, { ...same, coverage })[0], {
      level: 'notice',
      text: `Line coverage: 90, at or above the floor of 90 in ${METRICS_FILE}.`,
    });
  });

  // These measure main and outside services, not the pull request, so they never block it.
  it.each([
    [
      'a lower Scorecard score',
      { scorecard: 8.9 },
      `Scorecard score: 8.9, worse than the 9 in ${METRICS_FILE}.`,
    ],
    [
      'a slower release',
      { releaseMinutes: 5.1 },
      `Minutes from the merge to npm: 5.1, over the limit of 5 in ${METRICS_FILE}.`,
    ],
    [
      'a service that did not answer',
      { scorecard: undefined },
      'Scorecard score: not measured.',
    ],
  ])('only warns on %s', (_what, measured, text) => {
    assert.deepEqual(raisedBy(measured), [{ level: 'warning', text }]);
  });

  it('fails on a package above its ceiling', () => {
    assert.deepEqual(
      raisedBy({ bytes: 251 }).map(line => line.level),
      ['error'],
    );
  });

  it('says when a metric is better than recorded', () => {
    assert.ok(
      report(recorded, { ...same, scorecard: 9.5 }).some(
        line =>
          line.text ===
          `Scorecard score: 9.5, better than the 9 in ${METRICS_FILE}: npm run metrics -- --write records it.`,
      ),
    );
  });
});

describe('updated', () => {
  it('records what got better and the size', () => {
    assert.deepEqual(
      updated(recorded, {
        ...same,
        lintWarnings: 0,
        vulnerabilities: 0,
        scorecard: 10,
        bytes: 240,
      }),
      {
        ...recorded,
        lintWarnings: 0,
        vulnerabilities: 0,
        scorecard: 10,
        size: size(240, 250),
      },
    );
  });

  it('keeps what got worse or was not measured, and never moves the coverage floor or the time limit', () => {
    assert.deepEqual(
      updated(recorded, {
        ...same,
        coverage: { ...same.coverage, lines: 80 },
        lintWarnings: 2,
        vulnerabilities: undefined,
        scorecard: undefined,
        releaseMinutes: 2,
      }),
      recorded,
    );
  });

  it('sets the ceiling from the comparable packages', () => {
    assert.equal(
      updated({ ...recorded, size: size(250, 1) }, same).size.ceiling,
      250,
    );
  });
});

describe('minutesBetween', () => {
  it('gives the minutes between two times to one decimal', () => {
    assert.equal(
      minutesBetween('2026-12-21T22:34:07Z', '2026-12-21T22:37:57.693Z'),
      3.8,
    );
  });
});

describe(METRICS_FILE, () => {
  const metrics = metricsFileSchema.parse(
    JSON.parse(
      readFileSync(
        fileURLToPath(new URL(`../../${METRICS_FILE}`, import.meta.url)),
        'utf8',
      ),
    ),
  );

  it('records the ceiling its comparable packages give, and a size within it', () => {
    assert.equal(metrics.size.ceiling, sizeCeiling(metrics.size.comparables));
    assert.ok(metrics.size.bytes <= metrics.size.ceiling);
  });

  it.each([1, 6])('refuses %i comparable packages', count => {
    const comparables = Array.from({ length: count }, () => comparable(100));
    assert.equal(
      metricsFileSchema.safeParse({
        ...metrics,
        size: { ...metrics.size, comparables },
      }).success,
      false,
    );
  });
});
