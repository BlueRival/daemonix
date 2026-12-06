import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { availableCpus, type CpuCount } from '../../src/cpu-count';
import type { OsLike, ReadFile } from '../../src/system';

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

// A host with this many cores. Inside a container with a CPU limit, Node.js reports fewer
// CPUs to run on than the host has cores.
function hostWith(cores: number, runnable: number = cores): OsLike {
  return {
    availableParallelism: () => runnable,
    cpus: () => ({ length: cores }),
  };
}

function v2(cpuMax: string, cgroup = '/'): Files {
  return {
    '/proc/self/cgroup': `0::${cgroup}\n`,
    '/sys/fs/cgroup/cpu.max': cpuMax,
  };
}

function v1(quota: number, period: number): Files {
  return {
    '/proc/self/cgroup': '5:cpu,cpuacct:/\n4:memory:/\n',
    '/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_quota_us': `${String(quota)}\n`,
    '/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_period_us': `${String(period)}\n`,
  };
}

function count(files: Files, cores: number): CpuCount {
  return availableCpus({ os: hostWith(cores), readFile: reader(files) });
}

describe('availableCpus', () => {
  it('uses a cgroup v2 limit of 1 CPU on a 16 core host', () => {
    assert.deepEqual(count(v2('100000 100000\n'), 16), {
      count: 1,
      source: 'cgroup quota',
    });
  });

  it('uses a cgroup v2 limit of 4 CPUs on a 16 core host', () => {
    assert.equal(count(v2('400000 100000\n'), 16).count, 4);
  });

  it('rounds a limit of 2.5 CPUs up to 3', () => {
    assert.equal(count(v2('250000 100000\n'), 16).count, 3);
  });

  it('rounds a limit of 0.5 CPU up to 1', () => {
    assert.equal(count(v2('50000 100000\n'), 16).count, 1);
  });

  it('uses the CPUs the process can run on when cgroup v2 sets no limit', () => {
    assert.deepEqual(count(v2('max 100000\n'), 8), {
      count: 8,
      source: 'availableParallelism',
    });
  });

  it('uses the limit of a parent cgroup when the child has none', () => {
    const files = {
      '/proc/self/cgroup': '0::/pods/app\n',
      '/sys/fs/cgroup/pods/app/cpu.max': 'max 100000\n',
      '/sys/fs/cgroup/pods/cpu.max': '200000 100000\n',
    };
    assert.deepEqual(count(files, 16), { count: 2, source: 'cgroup quota' });
  });

  it('uses the smallest limit of all levels', () => {
    const files = {
      '/proc/self/cgroup': '0::/pods/app\n',
      '/sys/fs/cgroup/pods/app/cpu.max': '400000 100000\n',
      '/sys/fs/cgroup/pods/cpu.max': '800000 100000\n',
      '/sys/fs/cgroup/cpu.max': '300000 100000\n',
    };
    assert.equal(count(files, 16).count, 3);
  });

  it('uses a cgroup v1 limit of 2 CPUs', () => {
    assert.deepEqual(count(v1(200000, 100000), 16), {
      count: 2,
      source: 'cgroup quota',
    });
  });

  it('uses the CPUs the process can run on when cgroup v1 sets no limit', () => {
    assert.deepEqual(count(v1(-1, 100000), 6), {
      count: 6,
      source: 'availableParallelism',
    });
  });

  it('uses the CPUs the process can run on when there are no cgroup files', () => {
    assert.deepEqual(count({}, 4), {
      count: 4,
      source: 'availableParallelism',
    });
  });

  it('uses the limit, not the lower count Node.js reports under that limit', () => {
    const cpus = availableCpus({
      os: hostWith(4, 2),
      readFile: reader(v2('250000 100000\n')),
    });
    assert.deepEqual(cpus, { count: 3, source: 'cgroup quota' });
  });

  it('uses the cores of the host when the limit is above them', () => {
    assert.deepEqual(count(v2('800000 100000\n'), 2), {
      count: 2,
      source: 'cgroup quota',
    });
  });

  it('ignores a limit file it cannot read as numbers', () => {
    assert.equal(count(v2('garbage\n'), 5).count, 5);
    assert.equal(count(v2('100000 0\n'), 5).count, 5);
    assert.equal(count(v2('100000\n'), 5).count, 5);
    assert.equal(count(v1(100000, 0), 5).count, 5);
  });

  it('ignores a line of /proc/self/cgroup that is not a cgroup line', () => {
    const files = {
      ...v2('100000 100000\n'),
      '/proc/self/cgroup': 'garbage\n',
    };
    assert.equal(count(files, 5).count, 5);
  });

  it('stays inside the cgroup mount when the cgroup path points above it', () => {
    assert.equal(count(v2('100000 100000\n', '/../..'), 16).count, 1);
  });
});
