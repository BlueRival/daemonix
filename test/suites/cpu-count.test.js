'use strict';

const assert = require('assert');
const { availableCpus } = require('../../lib/cpu-count');

// A reader over a fixed set of files. Any other path fails, as a missing file does.
const reader = files => path => {
  if (!(path in files)) {
    throw new Error('ENOENT: ' + path);
  }
  return files[path];
};

// A host with this many cores. Inside a container with a CPU limit, Node.js reports fewer
// CPUs to run on than the host has cores.
const hostWith = (cores, runnable = cores) => ({
  availableParallelism: () => runnable,
  cpus: () => new Array(cores).fill({}),
});

const v2 = (cpuMax, cgroup = '/') => ({
  '/proc/self/cgroup': `0::${cgroup}\n`,
  '/sys/fs/cgroup/cpu.max': cpuMax,
});

const v1 = (quota, period) => ({
  '/proc/self/cgroup': '5:cpu,cpuacct:/\n4:memory:/\n',
  '/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_quota_us': `${quota}\n`,
  '/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_period_us': `${period}\n`,
});

const count = (files, cores) =>
  availableCpus({ os: hostWith(cores), readFile: reader(files) });

describe('availableCpus', function () {
  it('uses a cgroup v2 limit of 1 CPU on a 16 core host', function () {
    assert.deepStrictEqual(count(v2('100000 100000\n'), 16), {
      count: 1,
      source: 'cgroup quota',
    });
  });

  it('uses a cgroup v2 limit of 4 CPUs on a 16 core host', function () {
    assert.strictEqual(count(v2('400000 100000\n'), 16).count, 4);
  });

  it('rounds a limit of 2.5 CPUs up to 3', function () {
    assert.strictEqual(count(v2('250000 100000\n'), 16).count, 3);
  });

  it('rounds a limit of 0.5 CPU up to 1', function () {
    assert.strictEqual(count(v2('50000 100000\n'), 16).count, 1);
  });

  it('uses the CPUs the process can run on when cgroup v2 sets no limit', function () {
    assert.deepStrictEqual(count(v2('max 100000\n'), 8), {
      count: 8,
      source: 'availableParallelism',
    });
  });

  it('uses the limit of a parent cgroup when the child has none', function () {
    const files = {
      '/proc/self/cgroup': '0::/pods/app\n',
      '/sys/fs/cgroup/pods/app/cpu.max': 'max 100000\n',
      '/sys/fs/cgroup/pods/cpu.max': '200000 100000\n',
    };
    assert.deepStrictEqual(count(files, 16), {
      count: 2,
      source: 'cgroup quota',
    });
  });

  it('uses the smallest limit of all levels', function () {
    const files = {
      '/proc/self/cgroup': '0::/pods/app\n',
      '/sys/fs/cgroup/pods/app/cpu.max': '400000 100000\n',
      '/sys/fs/cgroup/pods/cpu.max': '800000 100000\n',
      '/sys/fs/cgroup/cpu.max': '300000 100000\n',
    };
    assert.strictEqual(count(files, 16).count, 3);
  });

  it('uses a cgroup v1 limit of 2 CPUs', function () {
    assert.deepStrictEqual(count(v1(200000, 100000), 16), {
      count: 2,
      source: 'cgroup quota',
    });
  });

  it('uses the CPUs the process can run on when cgroup v1 sets no limit', function () {
    assert.deepStrictEqual(count(v1(-1, 100000), 6), {
      count: 6,
      source: 'availableParallelism',
    });
  });

  it('uses the CPUs the process can run on when there are no cgroup files', function () {
    assert.deepStrictEqual(count({}, 4), {
      count: 4,
      source: 'availableParallelism',
    });
  });

  it('uses the limit, not the lower count Node.js reports under that limit', function () {
    const os = hostWith(4, 2);
    const cpus = availableCpus({ os, readFile: reader(v2('250000 100000\n')) });
    assert.deepStrictEqual(cpus, { count: 3, source: 'cgroup quota' });
  });

  it('uses the cores of the host when the limit is above them', function () {
    assert.deepStrictEqual(count(v2('800000 100000\n'), 2), {
      count: 2,
      source: 'cgroup quota',
    });
  });

  it('ignores a limit file it cannot read as numbers', function () {
    assert.strictEqual(count(v2('garbage\n'), 5).count, 5);
    assert.strictEqual(count(v2('100000 0\n'), 5).count, 5);
    assert.strictEqual(count(v1(100000, 0), 5).count, 5);
  });

  it('stays inside the cgroup mount when the cgroup path points above it', function () {
    assert.strictEqual(count(v2('100000 100000\n', '/../..'), 16).count, 1);
  });

  it('counts cores on a Node.js version without availableParallelism', function () {
    const os = { cpus: () => [{}, {}, {}] };
    assert.deepStrictEqual(availableCpus({ os, readFile: reader({}) }), {
      count: 3,
      source: 'os.cpus',
    });
  });
});
