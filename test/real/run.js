'use strict';

// Runs test/real/app.js for real and checks the number of workers it starts and the heap
// limit each worker gets. run-package.sh copies both into the folder where the packed package
// is installed, and starts this one there:
//
//   node test/real/run.js                  on this machine, which has no CPU or memory limit
//   node test/real/run.js node:22-slim     in containers of that image, with CPU and memory limits
//
// Exits with 1 when any run differs from what is expected.

const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '../..');
const cores = os.availableParallelism();

// What a run must report for a process that can run on `runnable` CPUs under a limit of
// `limit` CPUs. No limit is Infinity. `memoryMiB` is the memory limit the process must see,
// and `heapOption` the value of --max-old-space-size that the run sets; each is null when
// the run sets none.
function expected({ runnable, limit, memoryMiB = null, heapOption = null }) {
  const limited = Number.isFinite(limit);
  return {
    workers: Math.max(2, limited ? Math.ceil(limit) : runnable),
    source: limited ? 'cgroup quota' : 'availableParallelism',
    memoryMiB,
    heapOption,
  };
}

// The lowest and highest heap limit, in MiB, that Node.js gives a process that can see
// `memoryMiB` of memory. `heapOption` is the value of --max-old-space-size when it is set.
// Without it Node.js takes half of the memory, at most 2 GiB, or at most 4 GiB when there
// is 15 GiB of memory or more. Both limit the old part of the heap; the limit a process
// reports also holds the young part, which is small.
function heapRange({ memoryMiB, heapOption }) {
  const most = memoryMiB >= 15 * 1024 ? 4096 : 2048;
  const old = heapOption || Math.min(memoryMiB / 2, most);
  return [old, old * 1.15];
}

// Docker options for each container run, with what `expected` needs to know about it.
const containerCases = [
  { options: [], runnable: cores, limit: Infinity },
  { options: ['--cpus=0.5'], runnable: cores, limit: 0.5 },
  { options: ['--cpus=1'], runnable: cores, limit: 1 },
  { options: ['--cpus=1.5'], runnable: cores, limit: 1.5 },
  { options: ['--cpus=2.5'], runnable: cores, limit: 2.5 },
  { options: [`--cpus=${cores}`], runnable: cores, limit: cores },
  { options: ['--cpuset-cpus=0'], runnable: 1, limit: Infinity },
  { options: ['--cpuset-cpus=0', '--cpus=0.5'], runnable: 1, limit: 0.5 },
  {
    options: ['--memory=1g'],
    runnable: cores,
    limit: Infinity,
    memoryMiB: 1024,
  },
  {
    options: ['--memory=6g'],
    runnable: cores,
    limit: Infinity,
    memoryMiB: 6144,
  },
  {
    options: ['--memory=2g', '--env=NODE_OPTIONS=--max-old-space-size=768'],
    runnable: cores,
    limit: Infinity,
    memoryMiB: 2048,
    heapOption: 768,
  },
];

function hostRun() {
  return {
    label: 'this machine',
    command: process.execPath,
    args: ['test/real/app.js'],
  };
}

function containerRun(image, options) {
  const mount = ['--volume', `${root}:/app:ro`, '--workdir', '/app'];
  return {
    label: `${image} ${options.join(' ') || 'no limit'}`,
    command: 'docker',
    args: [
      'run',
      '--rm',
      ...options,
      ...mount,
      image,
      'node',
      'test/real/app.js',
    ],
  };
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

// The reasons a run differs from what is wanted. None means it passed.
function faults(status, got, want) {
  const heaps = got.heapMiB || [];
  const [low, high] = heapRange({
    memoryMiB: got.memoryMiB,
    heapOption: want.heapOption,
  });
  const checks = [
    [status === 0, `exit ${status}`],
    [got.workers === want.workers, `expected ${want.workers} workers`],
    [got.source === want.source, `expected source ${want.source}`],
    [
      want.memoryMiB === null || got.memoryMiB === want.memoryMiB,
      `expected to see ${want.memoryMiB} MiB of memory`,
    ],
    [heaps.length === 1, 'expected one heap limit for all workers'],
    [
      heaps.every(heap => heap >= low && heap <= high),
      `expected a heap limit from ${low} to ${high} MiB`,
    ],
  ];
  return checks.filter(([pass]) => !pass).map(([, fault]) => fault);
}

// Runs one case. Returns true when it did what is wanted. The timeout only ends a run that
// hangs.
function check({ label, command, args }, want) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000,
  });
  const output = (result.stdout || '').trim();
  const found = faults(result.status, parse(output), want);
  const pass = found.length === 0;
  console.log(`${pass ? 'pass' : 'FAIL'}  ${label}: ${output || 'no output'}`);
  if (!pass) {
    console.log(`      ${found.join('; ')}\n${result.stderr}`);
  }
  return pass;
}

const image = process.argv[2];
const runs = image
  ? containerCases.map(c => [containerRun(image, c.options), expected(c)])
  : [[hostRun(), expected({ runnable: cores, limit: Infinity })]];

console.log(`${cores} CPUs on this machine`);
const results = runs.map(([run, want]) => check(run, want));
process.exitCode = results.every(Boolean) ? 0 : 1;
