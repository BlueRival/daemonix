import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import {
  METRICS_FILE,
  metricsFileSchema,
  packageSize,
  sizeCeiling,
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
      text: `The package is 240 bytes, within its ceiling of 250. ${METRICS_FILE} records 200 bytes: npm run metrics updates it.`,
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
      text: `${METRICS_FILE} records a ceiling of 9999 bytes, and its comparable packages give 250. Run npm run metrics and commit ${METRICS_FILE}.`,
    });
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
      metricsFileSchema.safeParse({ size: { ...metrics.size, comparables } })
        .success,
      false,
    );
  });
});
