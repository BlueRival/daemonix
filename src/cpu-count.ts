// How many CPUs this process may use.
//
// On Linux a container's CPU limit is a cgroup quota. The process still sees every core of
// the host, so the quota has to be read from the cgroup files. See cgroups(7) for
// /proc/self/cgroup, and the kernel's cgroup-v2.rst (cpu.max) and sched-bwc.rst
// (cpu.cfs_quota_us, cpu.cfs_period_us) for the limit files.

import { posix as path } from 'node:path';
import { z } from 'zod';
import type { OsLike, ReadFile } from './system';

const CGROUP_MOUNT = '/sys/fs/cgroup';

// A quota or a period as the kernel writes it: whole microseconds above zero.
const microsecondsSchema = z.coerce.number().int().min(1);

// A quota and its period. "max" (cgroup v2) and -1 (cgroup v1) in place of the quota mean
// no limit, and do not pass.
const quotaSchema = z.tuple([microsecondsSchema, microsecondsSchema]);

// A line of /proc/self/cgroup, split at its colons:
// "<hierarchy id>:<controllers>:<cgroup path>". The path may hold colons of its own.
const cgroupLineSchema = z.tuple(
  [z.string().regex(/^\d+$/), z.string(), z.string()],
  z.string(),
);

/** The number of CPUs this process may use, and what decided it. */
export interface CpuCount {
  readonly count: number;
  readonly source: 'availableParallelism' | 'cgroup quota';
}

export interface CpuSources {
  readonly os: OsLike;
  readonly readFile: ReadFile;
}

// The file's text, or an empty text when it is missing or unreadable. Every such case means
// the same thing here: no limit is known from this file.
function read(readFile: ReadFile, file: string): string {
  try {
    return readFile(file, 'utf8').trim();
  } catch {
    return '';
  }
}

// The CPUs a quota allows per period, or nothing when the pair is not a limit.
function cpusOf(fields: readonly string[]): number | undefined {
  const quota = quotaSchema.safeParse(fields);
  return quota.success ? quota.data[0] / quota.data[1] : undefined;
}

// cpu.max holds "<quota> <period>", or "max <period>" when there is no limit.
function limitV2(readFile: ReadFile, dir: string): number | undefined {
  return cpusOf(read(readFile, `${dir}/cpu.max`).split(' '));
}

// A quota of -1 means no limit.
function limitV1(readFile: ReadFile, dir: string): number | undefined {
  return cpusOf([
    read(readFile, `${dir}/cpu.cfs_quota_us`),
    read(readFile, `${dir}/cpu.cfs_period_us`),
  ]);
}

// Every directory from the cgroup's own up to the mount. A parent can limit a child, so
// each level counts.
function levels(mount: string, cgroupPath: string): readonly string[] {
  const dirs = [mount];
  let dir = path.join(mount, cgroupPath);
  while (dir.startsWith(`${mount}/`)) {
    dirs.push(dir);
    dir = path.dirname(dir);
  }
  return dirs;
}

// The limits that apply through one line of /proc/self/cgroup. cgroup v2 is the line with
// no controllers. cgroup v1 has one line per hierarchy; the one that lists "cpu" is mounted
// in a directory named after its controllers.
function limitsOf(
  readFile: ReadFile,
  line: string,
): readonly (number | undefined)[] {
  const parsed = cgroupLineSchema.safeParse(line.split(':'));
  if (!parsed.success) {
    return [];
  }
  const [, controllers, ...pathParts] = parsed.data;
  const cgroupPath = pathParts.join(':');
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

// The smallest CPU quota that applies to this process, or nothing when there is none.
function quotaCpus(readFile: ReadFile): number | undefined {
  const limits = read(readFile, '/proc/self/cgroup')
    .split('\n')
    .flatMap(line => limitsOf(readFile, line))
    .filter(limit => limit !== undefined);
  return limits.length > 0 ? Math.min(...limits) : undefined;
}

/**
 * The number of CPUs this process may use, and what decided it. A quota decides whenever
 * one applies. A part of a CPU counts as a whole one, and a quota above the cores of the
 * host counts as those cores. The quota is not compared with os.availableParallelism():
 * under a quota, Node.js already lowers that number, and rounds it down.
 */
export function availableCpus({ os, readFile }: CpuSources): CpuCount {
  const quota = quotaCpus(readFile);
  return quota === undefined
    ? { count: os.availableParallelism(), source: 'availableParallelism' }
    : {
        count: Math.min(Math.ceil(quota), os.cpus().length),
        source: 'cgroup quota',
      };
}
