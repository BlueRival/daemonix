import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { containerRuns, hostRuns, pidOneRuns, type Setup } from './runs.mts';

const SETUP: Setup = {
  root: '/repository',
  cores: 4,
  node: '/bin/node',
  packageFolder: '.real/node_modules/daemonix',
};

// What a run of app.js printed that is wrong in the workers, the source and the memory, so
// the faults name what each run wants. Its heap limit fits its memory.
const WRONG = {
  exitCode: 0,
  output:
    '{"workers":1,"source":"none","memoryMiB":2,"heapMiB":[1],"oldSpaceMiB":[1],"primaryHeapMiB":1}',
  errors: '',
};

describe('the runs in containers', () => {
  const runs = containerRuns(SETUP, 'node:22-slim');

  it('are one run of docker for each limit, named by the image and the limit', () => {
    assert.deepEqual(
      runs.map(run => [run.command, run.cwd, run.label]),
      [
        ['docker', '/repository', 'node:22-slim no limit'],
        ['docker', '/repository', 'node:22-slim --cpus=0.5'],
        ['docker', '/repository', 'node:22-slim --cpus=1'],
        ['docker', '/repository', 'node:22-slim --cpus=1.5'],
        ['docker', '/repository', 'node:22-slim --cpus=2.5'],
        ['docker', '/repository', 'node:22-slim --cpus=4'],
        ['docker', '/repository', 'node:22-slim --cpuset-cpus=0'],
        ['docker', '/repository', 'node:22-slim --cpuset-cpus=0 --cpus=0.5'],
        ['docker', '/repository', 'node:22-slim --memory=1g'],
        ['docker', '/repository', 'node:22-slim --memory=6g'],
        [
          'docker',
          '/repository',
          'node:22-slim --memory=2g --env=NODE_OPTIONS=--max-old-space-size=768',
        ],
      ],
    );
  });

  it('run app.js in the image, with the limit and the repository mounted read-only', () => {
    assert.deepEqual(runs.at(-1)?.args, [
      'run',
      '--rm',
      '--memory=2g',
      '--env=NODE_OPTIONS=--max-old-space-size=768',
      '--volume',
      '/repository:/app:ro',
      '--workdir',
      '/app',
      'node:22-slim',
      'node',
      'test/real/app.js',
      '.real/node_modules/daemonix',
    ]);
  });

  it('want the workers, the source, the memory and the heap limit of their limit', () => {
    const byCpus = 'expected source availableParallelism';
    const byLimit = 'expected source cgroup quota';

    assert.deepEqual(
      runs.map(run => run.faults(WRONG)),
      [
        ['expected 4 workers', byCpus],
        ['expected 2 workers', byLimit],
        ['expected 2 workers', byLimit],
        ['expected 2 workers', byLimit],
        ['expected 3 workers', byLimit],
        ['expected 4 workers', byLimit],
        ['expected 2 workers', byCpus],
        ['expected 2 workers', byLimit],
        ['expected 4 workers', byCpus, 'expected to see 1024 MiB of memory'],
        ['expected 4 workers', byCpus, 'expected to see 6144 MiB of memory'],
        [
          'expected 4 workers',
          byCpus,
          'expected to see 2048 MiB of memory',
          'expected a heap limit from 768 to 883 MiB',
          'expected every worker to have an old space limit of 768 MiB',
        ],
      ],
    );
  });
});

describe('the runs in containers where the primary process is PID 1', () => {
  const runs = pidOneRuns(SETUP, 'node:22-slim');

  it('are named by the image and what they show', () => {
    assert.deepEqual(
      runs.map(run => [run.command, run.cwd, run.label]),
      [
        [
          'docker',
          '/repository',
          'node:22-slim, primary process as PID 1: an uncaught exception in the primary process stops its workers with app.dinit(), then ends it with exit code 1',
        ],
        [
          'docker',
          '/repository',
          'node:22-slim, primary process as PID 1: after an uncaught exception the primary process kills a worker whose app.dinit() does not finish within workers.shutdownTimeout, then exits with code 1',
        ],
      ],
    );
  });

  it('run the app as the first process of the container, with the repository mounted read-only', () => {
    assert.deepEqual(
      runs.map(run => run.args),
      [
        [
          'run',
          '--rm',
          '--volume',
          '/repository:/app:ro',
          '--workdir',
          '/app',
          'node:22-slim',
          'node',
          'test/real/uncaught.js',
          '.real/node_modules/daemonix',
          '/tmp/notes',
        ],
        [
          'run',
          '--rm',
          '--volume',
          '/repository:/app:ro',
          '--workdir',
          '/app',
          'node:22-slim',
          'node',
          'test/real/dinit-hangs.js',
          '.real/node_modules/daemonix',
          'throws',
        ],
      ],
    );
  });

  it('are judged as the same runs on this machine', () => {
    const wrong = { exitCode: 0, output: '', errors: '' };
    assert.deepEqual(
      runs.map(run => run.faults(wrong)),
      [
        [
          'exit code 0, expected exit code 1',
          'expected the output {"workers":2}\n{"stopped":"worker"}\n{"stopped":"worker"}',
        ],
        [
          'exit code 0, expected exit code 1',
          'expected the output {"workers":1}',
          'expected the primary process to log that it signaled the worker with SIGKILL',
        ],
      ],
    );
  });
});

describe('the runs on this machine', () => {
  const runs = hostRuns(SETUP, '/scratch/notes');

  it('are in this order', () => {
    assert.deepEqual(
      runs.map(run => run.label),
      [
        "require('daemonix')",
        "import Daemonix from 'daemonix'",
        'workers and heap limit on this machine',
        'stop() and waitForShutdown() report before the exit',
        'the primary process keeps running while a worker cannot be started',
        'a log function that fails stops neither the primary process nor the worker',
        'without a log function Daemonix writes each line as one JSON object to the error stream',
        'an app that breaks the contract ends its worker with exit code 1',
        'the primary process kills a worker whose init() never reports when workers.initTimeout is up',
        'the primary process kills a worker whose init() blocks its event loop when workers.initTimeout is up',
        'the primary process replaces a worker whose old space grows toward its limit, before it runs out',
        'a worker whose primary process is killed stops its app with app.dinit()',
        'an uncaught exception in the primary process stops its workers with app.dinit(), then ends it with exit code 1',
        'after an uncaught exception the primary process kills a worker whose app.dinit() does not finish within workers.shutdownTimeout, then exits with code 1',
        'a worker whose app.dinit() blocks its event loop after its primary process is killed kills itself from another thread',
      ],
    );
  });

  it('load the package by its name from the folder of the package', () => {
    assert.deepEqual(
      runs
        .slice(0, 2)
        .map(run => [run.command, run.cwd, run.args.slice(0, -1)]),
      [
        ['/bin/node', '/repository/.real/node_modules/daemonix', ['-e']],
        [
          '/bin/node',
          '/repository/.real/node_modules/daemonix',
          ['--input-type=module', '-e'],
        ],
      ],
    );
  });

  it('run each app from the folder of the repository, with the folder of the package', () => {
    const packageFolder = '.real/node_modules/daemonix';
    assert.deepEqual(
      runs.slice(2).map(run => [run.command, run.cwd, run.args]),
      [
        ['app.js'],
        ['wait.js'],
        ['start-fails.js'],
        ['log-fails.js'],
        ['own-log.js'],
        ['contract-broken.js'],
        ['init-hangs.js', 'waits'],
        ['init-hangs.js', 'blocks'],
        ['memory-grows.js'],
        ['primary-killed.js'],
        ['uncaught.js', '/scratch/notes'],
        ['dinit-hangs.js', 'throws'],
        ['dinit-hangs.js', 'killed'],
      ].map(([app, ...more]) => [
        '/bin/node',
        '/repository',
        [`test/real/${String(app)}`, packageFolder, ...more],
      ]),
    );
  });

  it('want one worker for each CPU of this machine from app.js', () => {
    assert.deepEqual(runs[2]?.faults(WRONG), [
      'expected 4 workers',
      'expected source availableParallelism',
    ]);
  });
});
