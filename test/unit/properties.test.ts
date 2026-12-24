// Property-based tests: fast-check makes up many inputs, also strange ones, and checks that
// a rule holds for each. A failure is shrunk to the smallest input that breaks the rule.
// These cover the code that reads what Daemonix cannot choose: the cgroup files of the
// system, and the options Node.js was started with.

import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { describe, it } from 'vitest';
import { availableCpus } from '../../src/cpu-count';
import { oldSpaceLimitMiB } from '../../src/old-space-limit';
import type { ReadFile } from '../../src/system';

const MIB = 1024 * 1024;
const MAX_CORES = 1024;
// A quota or a period as the kernel may write it, in microseconds.
const MAX_MICROSECONDS = 2 ** 40;

type Files = Readonly<Record<string, string>>;

// A reader over a fixed set of files. Any other path fails, as a missing file does.
function reader(files: Files): ReadFile {
  return file => {
    const text = files[file];
    if (text === undefined) {
      throw new Error(`ENOENT: ${file}`);
    }
    return text;
  };
}

function host(cores: number, runnable: number) {
  return {
    availableParallelism: () => runnable,
    cpus: () => ({ length: cores }),
  };
}

const cores = fc.integer({ min: 1, max: MAX_CORES });
const microseconds = fc.integer({ min: 1, max: MAX_MICROSECONDS });

// Text that looks like what the kernel writes, and text that does not.
const cgroupText = fc.oneof(
  fc.string(),
  fc.constantFrom('0::/\n', '0::/a/b\n', '5:cpu,cpuacct:/\n', '0::/a:b\n'),
);
const cpuMaxText = fc.oneof(
  fc.string(),
  fc.constantFrom('max 100000', '-1', '0 100000', '1.5 100000'),
  fc
    .tuple(microseconds, microseconds)
    .map(([q, p]) => `${String(q)} ${String(p)}\n`),
);

describe('availableCpus, for any input', () => {
  it('counts a cgroup v2 quota as its CPUs rounded up, at most the cores of the host', async () => {
    await fc.assert(
      fc.property(microseconds, microseconds, cores, (quota, period, n) => {
        const files = {
          '/proc/self/cgroup': '0::/\n',
          '/sys/fs/cgroup/cpu.max': `${String(quota)} ${String(period)}\n`,
        };
        assert.deepEqual(
          availableCpus({ os: host(n, n), readFile: reader(files) }),
          {
            count: Math.min(Math.ceil(quota / period), n),
            source: 'cgroup quota',
          },
        );
      }),
    );
  });

  it('never throws, and gives a whole number of CPUs from 1 to what the host has', async () => {
    await fc.assert(
      fc.property(
        cgroupText,
        cpuMaxText,
        cores,
        cores,
        (cgroup, cpuMax, n, runnable) => {
          const files = {
            '/proc/self/cgroup': cgroup,
            '/sys/fs/cgroup/cpu.max': cpuMax,
            '/sys/fs/cgroup/a/cpu.max': cpuMax,
            '/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_quota_us': cpuMax,
            '/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_period_us': cpuMax,
          };
          const { count } = availableCpus({
            os: host(n, runnable),
            readFile: reader(files),
          });
          assert.ok(Number.isInteger(count), `count ${String(count)}`);
          assert.ok(count >= 1 && count <= Math.max(n, runnable));
        },
      ),
    );
  });
});

// Machines and container limits from 1 MiB to 1 PiB.
const memoryBytes = fc.integer({ min: 1, max: 2 ** 30 }).map(m => m * MIB);
const sizeFlag = fc.constantFrom(
  '--max-old-space-size',
  '--max_old_space_size',
);
const percentageFlag = fc.constantFrom(
  '--max-old-space-size-percentage',
  '--max_old_space_size_percentage',
);

describe('oldSpaceLimitMiB, for any input', () => {
  it('gives the size of the last --max-old-space-size, in either spelling and form', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.tuple(sizeFlag, fc.integer({ min: 1, max: 2 ** 31 })), {
          minLength: 1,
        }),
        fc.boolean(),
        (sizes, withEquals) => {
          const args = sizes.flatMap(([flag, size]) =>
            withEquals ? [`${flag}=${String(size)}`] : [flag, String(size)],
          );
          const last = sizes.at(-1)?.[1];
          assert.equal(
            oldSpaceLimitMiB({
              nodeOptions: args.join(' '),
              execArgv: [],
              constrainedBytes: 0,
              totalBytes: MIB,
            }),
            last,
          );
        },
      ),
    );
  });

  it('gives a percentage of the container limit, or of the machine without one, in whole MiB', async () => {
    await fc.assert(
      fc.property(
        percentageFlag,
        fc.integer({ min: 1, max: 100 }),
        memoryBytes,
        memoryBytes,
        fc.boolean(),
        (flag, percent, machine, container, inContainer) => {
          const memory = inContainer ? container : machine;
          assert.equal(
            oldSpaceLimitMiB({
              nodeOptions: undefined,
              execArgv: [`${flag}=${String(percent)}`],
              constrainedBytes: inContainer ? container : 0,
              totalBytes: machine,
            }),
            Math.floor(((memory / MIB) * percent) / 100),
          );
        },
      ),
    );
  });

  it('never throws, and gives no limit or a whole number of MiB', async () => {
    const token = fc.oneof(
      fc.string(),
      sizeFlag,
      percentageFlag,
      fc
        .tuple(fc.oneof(sizeFlag, percentageFlag), fc.string())
        .map(([flag, value]) => `${flag}=${value}`),
    );
    await fc.assert(
      fc.property(
        fc.array(token),
        fc.option(fc.array(token).map(tokens => tokens.join(' '))),
        memoryBytes,
        (execArgv, nodeOptions, machine) => {
          const limit = oldSpaceLimitMiB({
            nodeOptions: nodeOptions ?? undefined,
            execArgv,
            constrainedBytes: 0,
            totalBytes: machine,
          });
          assert.ok(
            limit === undefined || (Number.isInteger(limit) && limit >= 0),
            `limit ${String(limit)}`,
          );
        },
      ),
    );
  });
});
