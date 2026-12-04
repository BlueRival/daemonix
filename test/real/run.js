'use strict';

// Runs test/real/app.js for real and checks the number of workers it starts.
//
//   node test/real/run.js                  on this machine, which has no CPU limit
//   node test/real/run.js node:22-slim     in containers of that image, with CPU limits
//
// Exits with 1 when any run starts another number of workers than expected.

const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '../..');
const cores = os.availableParallelism();

// What 'auto' must report for a process that can run on `runnable` CPUs under a limit of
// `limit` CPUs. No limit is Infinity.
function expected({ runnable, limit }) {
  const limited = Math.ceil(limit) < runnable;
  return {
    workers: Math.max(2, limited ? Math.ceil(limit) : runnable),
    source: limited ? 'cgroup quota' : 'availableParallelism',
  };
}

// Docker options for each container run, with the CPUs the process can run on and its limit.
const containerCases = [
  { options: [], runnable: cores, limit: Infinity },
  { options: ['--cpus=0.5'], runnable: cores, limit: 0.5 },
  { options: ['--cpus=1'], runnable: cores, limit: 1 },
  { options: ['--cpus=1.5'], runnable: cores, limit: 1.5 },
  { options: ['--cpus=2.5'], runnable: cores, limit: 2.5 },
  { options: [`--cpus=${cores}`], runnable: cores, limit: cores },
  { options: ['--cpuset-cpus=0'], runnable: 1, limit: Infinity },
  { options: ['--cpuset-cpus=0', '--cpus=0.5'], runnable: 1, limit: 0.5 },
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

// Runs one case. Returns true when it started the expected workers. The timeout only ends
// a run that hangs.
function check({ label, command, args }, want) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000,
  });
  const got = (result.stdout || '').trim();
  const pass = result.status === 0 && got === JSON.stringify(want);
  console.log(`${pass ? 'pass' : 'FAIL'}  ${label}: ${got || 'no output'}`);
  if (!pass) {
    console.log(
      `      expected ${JSON.stringify(want)}, exit ${result.status}\n${result.stderr}`,
    );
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
