'use strict';

// How many CPUs this process may use.
//
// On Linux a container's CPU limit is a cgroup quota. The process still sees every core of
// the host, so the quota has to be read from the cgroup files. See cgroups(7) for
// /proc/self/cgroup, and the kernel's cgroup-v2.rst (cpu.max) and sched-bwc.rst
// (cpu.cfs_quota_us, cpu.cfs_period_us) for the limit files.

const path = require('path').posix;

const CGROUP_MOUNT = '/sys/fs/cgroup';

// The file's text, or null when it is missing or unreadable. Every such case means the same
// thing here: no limit is known from this file.
function read(readFile, file) {
  try {
    return String(readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

// The CPUs a quota allows per period, or null when the pair is not a limit.
function cpusOf(quota, period) {
  return quota > 0 && period > 0 ? quota / period : null;
}

// cpu.max holds "<quota> <period>", or "max <period>" when there is no limit.
function limitV2(readFile, dir) {
  const match = /^(\d+) (\d+)/.exec(read(readFile, `${dir}/cpu.max`) || '');
  return match ? cpusOf(Number(match[1]), Number(match[2])) : null;
}

// A quota of -1 means no limit.
function limitV1(readFile, dir) {
  const quota = parseInt(read(readFile, `${dir}/cpu.cfs_quota_us`), 10);
  const period = parseInt(read(readFile, `${dir}/cpu.cfs_period_us`), 10);
  return cpusOf(quota, period);
}

// Every directory from the cgroup's own up to the mount. A parent can limit a child, so
// each level counts.
function levels(mount, cgroupPath) {
  const dirs = [mount];
  let dir = path.join(mount, cgroupPath);
  while (dir.startsWith(mount + '/')) {
    dirs.push(dir);
    dir = path.dirname(dir);
  }
  return dirs;
}

// The limits that apply through one line of /proc/self/cgroup,
// "<hierarchy id>:<controllers>:<cgroup path>". cgroup v2 is the line with no controllers.
// cgroup v1 has one line per hierarchy; the one that lists "cpu" is mounted in a directory
// named after its controllers.
function limitsOf(readFile, line) {
  const match = /^\d+:([^:]*):(.*)$/.exec(line);
  if (!match) {
    return [];
  }
  const [, controllers, cgroupPath] = match;
  if (controllers === '') {
    return levels(CGROUP_MOUNT, cgroupPath).map(dir => limitV2(readFile, dir));
  }
  if (controllers.split(',').includes('cpu')) {
    return levels(`${CGROUP_MOUNT}/${controllers}`, cgroupPath).map(dir =>
      limitV1(readFile, dir),
    );
  }
  return [];
}

// The smallest CPU quota that applies to this process, or null when there is none.
function quotaCpus(readFile) {
  const lines = (read(readFile, '/proc/self/cgroup') || '').split('\n');
  const limits = lines
    .flatMap(line => limitsOf(readFile, line))
    .filter(limit => limit !== null);
  return limits.length > 0 ? Math.min(...limits) : null;
}

// The CPUs this process can run on, before any quota.
function runnableCpus(os) {
  return typeof os.availableParallelism === 'function'
    ? { count: os.availableParallelism(), source: 'availableParallelism' }
    : { count: os.cpus().length, source: 'os.cpus' };
}

// The number of CPUs this process may use, and what decided it. A quota decides whenever
// one applies. A part of a CPU counts as a whole one, and a quota above the cores of the
// host counts as those cores. The quota is not compared with os.availableParallelism():
// under a quota, Node.js already lowers that number, and rounds it down.
function availableCpus({ os, readFile }) {
  const quota = quotaCpus(readFile);
  return quota === null
    ? runnableCpus(os)
    : {
        count: Math.min(Math.ceil(quota), os.cpus().length),
        source: 'cgroup quota',
      };
}

module.exports = { availableCpus };
