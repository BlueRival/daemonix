import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { oldSpaceLimitMiB } from '../../src/old-space-limit';

const MIB = 1024 * 1024;
const NO_CONTAINER_LIMIT = 0;
const MACHINE = 1000 * MIB;

function limit(
  nodeOptions: string | undefined,
  ...execArgv: readonly string[]
) {
  return oldSpaceLimitMiB({
    nodeOptions,
    execArgv,
    constrainedBytes: NO_CONTAINER_LIMIT,
    totalBytes: MACHINE,
  });
}

// The limit for --max-old-space-size-percentage=50 in a container with this memory limit.
function inContainer(constrainedBytes: number) {
  return oldSpaceLimitMiB({
    nodeOptions: '--max-old-space-size-percentage=50',
    execArgv: [],
    constrainedBytes,
    totalBytes: MACHINE,
  });
}

describe('the old space limit a worker was started with', () => {
  it('is unknown without an option that sets it', () => {
    assert.equal(limit(undefined), undefined);
    assert.equal(limit('--max-semi-space-size=4', '--inspect'), undefined);
  });

  it('is not read from other heap options, such as --max-heap-size', () => {
    assert.equal(
      limit('--max-heap-size=512', '--max-heap-size=256'),
      undefined,
    );
    assert.equal(limit(undefined, '--max-semi-space-size=64'), undefined);
    assert.equal(
      limit(undefined, '--max-heap-size=256', '--max-old-space-size=64'),
      64,
    );
  });

  it('is the size given on the command line or in NODE_OPTIONS, in MiB', () => {
    assert.equal(limit(undefined, '--max-old-space-size=64'), 64);
    assert.equal(limit('--trace-gc --max-old-space-size=768'), 768);
  });

  it('takes the V8 spelling with underscores, and the size as the next argument', () => {
    assert.equal(limit(undefined, '--max_old_space_size=96'), 96);
    assert.equal(limit(undefined, '--max-old-space-size', '128'), 128);
  });

  it('is the one on the command line when NODE_OPTIONS sets one too', () => {
    assert.equal(
      limit('--max-old-space-size=768', '--max-old-space-size=64'),
      64,
    );
  });

  it('is the last one given when one place sets it twice', () => {
    assert.equal(
      limit(undefined, '--max-old-space-size=64', '--max-old-space-size=32'),
      32,
    );
  });

  it('is a percent of the memory, in whole MiB rounded down, for the percentage option', () => {
    assert.equal(limit(undefined, '--max-old-space-size-percentage=10'), 100);
    assert.equal(limit('--max-old-space-size-percentage=33.3'), 333);
  });

  it('is a percent of the memory limit of the container when there is one', () => {
    assert.equal(inContainer(400 * MIB), 200);
    // How an older Node.js reports no limit.
    assert.equal(inContainer(2 ** 64), 500);
  });

  it('is the percentage, which Node.js prefers, when both options are given', () => {
    assert.equal(
      limit('--max-old-space-size-percentage=50', '--max-old-space-size=64'),
      500,
    );
  });

  it('is unknown for a value Node.js would not start with', () => {
    assert.equal(limit(undefined, '--max-old-space-size=lots'), undefined);
    assert.equal(limit(undefined, '--max-old-space-size=0'), undefined);
    assert.equal(limit(undefined, '--max-old-space-size'), undefined);
    assert.equal(
      limit(undefined, '--max-old-space-size-percentage=101'),
      undefined,
    );
  });
});
