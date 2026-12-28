import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  containerRuns,
  hostRuns,
  kubernetesRuns,
  DUMB_INIT,
  pidOneRuns,
  PODMAN_ROOTFUL,
  PODMAN_ROOTLESS,
  TINI,
  type Setup,
} from './runs.mts';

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
    '{"workers":1,"source":"none","memoryMiB":2,"heapMiB":[1],"oldSpaceMiB":[1],"primaryHeapMiB":1,"tooLittleMemory":"error"}',
  errors: '',
};

describe('the runs in containers of Podman', () => {
  it('are the same runs, named by the runtime, rootless as this user and rootful through sudo', () => {
    const docker = containerRuns(SETUP, 'node:22-slim');
    const rootless = containerRuns(SETUP, 'node:22-slim', PODMAN_ROOTLESS);
    const rootful = containerRuns(SETUP, 'node:22-slim', PODMAN_ROOTFUL);
    assert.deepEqual(
      rootless.map(run => [run.command, run.label, run.args]),
      docker.map(run => ['podman', `podman rootless, ${run.label}`, run.args]),
    );
    assert.deepEqual(
      rootful.map(run => [run.command, run.label, run.args]),
      docker.map(run => [
        'sudo',
        `podman rootful, ${run.label}`,
        ['podman', ...run.args],
      ]),
    );
  });
});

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
        ['docker', '/repository', 'node:22-slim --memory=16g'],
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
          'expected to see at least 15360 MiB of memory',
        ],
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

describe('the runs in containers under dumb-init', () => {
  it('start the app with the command that installs dumb-init within 300 s and starts it as PID 1', () => {
    const runs = pidOneRuns(SETUP, 'node:22-slim', DUMB_INIT);
    assert.deepEqual(
      runs.map(run => run.args.slice(6, 11)),
      runs.map(() => [
        'node:22-slim',
        'sh',
        '-c',
        'timeout 300 sh -c "apt-get update -qq && apt-get install -y -qq --no-install-recommends dumb-init >/dev/null" || { echo "dumb-init was not installed: the install failed, or took more than 300 s" >&2; exit 1; }; exec dumb-init "$@"',
        'dumb-init',
      ]),
    );
    assert.equal(
      runs[0]?.label,
      'node:22-slim, under dumb-init: an uncaught exception in the primary process stops its workers with app.dinit(), then ends it with exit code 1',
    );
  });
});

describe('the runs in containers under tini', () => {
  const runs = pidOneRuns(SETUP, 'node:22-slim', TINI);

  it('name tini and pass --init to docker run', () => {
    assert.deepEqual(
      runs.map(run => [run.label, run.args.slice(0, 3)]),
      [
        [
          'node:22-slim, under tini (docker --init): an uncaught exception in the primary process stops its workers with app.dinit(), then ends it with exit code 1',
          ['run', '--rm', '--init'],
        ],
        [
          'node:22-slim, under tini (docker --init): after an uncaught exception the primary process kills a worker whose app.dinit() does not finish within workers.shutdownTimeout, then exits with code 1',
          ['run', '--rm', '--init'],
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

describe('the runs in pods of Kubernetes', () => {
  const runs = kubernetesRuns(SETUP, 'node:22-slim');

  it('are one pod for each limit, then one for each app whose primary process fails', () => {
    assert.deepEqual(
      runs.map(run => [run.command, run.cwd, run.label]),
      [
        ['kubectl', '/repository', 'Kubernetes, node:22-slim, no limit'],
        ['kubectl', '/repository', 'Kubernetes, node:22-slim, cpu 500m'],
        ['kubectl', '/repository', 'Kubernetes, node:22-slim, cpu 1500m'],
        ['kubectl', '/repository', 'Kubernetes, node:22-slim, memory 1Gi'],
        [
          'kubectl',
          '/repository',
          'Kubernetes, node:22-slim, memory 2Gi, NODE_OPTIONS=--max-old-space-size=768',
        ],
        [
          'kubectl',
          '/repository',
          'Kubernetes, node:22-slim, primary process as PID 1: an uncaught exception in the primary process stops its workers with app.dinit(), then ends it with exit code 1',
        ],
        [
          'kubectl',
          '/repository',
          'Kubernetes, node:22-slim, primary process as PID 1: after an uncaught exception the primary process kills a worker whose app.dinit() does not finish within workers.shutdownTimeout, then exits with code 1',
        ],
      ],
    );
  });

  it('start each app as PID 1 of its pod once kubectl has attached, with the repository mounted read-only', () => {
    const overrides = {
      apiVersion: 'v1',
      spec: {
        containers: [
          {
            name: 'daemonix-real-4',
            image: 'node:22-slim',
            stdin: true,
            stdinOnce: true,
            command: [
              'sh',
              '-c',
              'read -r go; exec node "$@"',
              'sh',
              'test/real/app.js',
              '.real/node_modules/daemonix',
            ],
            workingDir: '/app',
            volumeMounts: [
              { name: 'repository', mountPath: '/app', readOnly: true },
            ],
            env: [{ name: 'NODE_OPTIONS', value: '--max-old-space-size=768' }],
            resources: { limits: { memory: '2Gi' } },
          },
        ],
        volumes: [{ name: 'repository', hostPath: { path: '/repository' } }],
      },
    };
    assert.deepEqual(runs[4]?.args, [
      'run',
      'daemonix-real-4',
      '--rm',
      '--stdin',
      '--restart=Never',
      '--quiet',
      '--image=node:22-slim',
      `--overrides=${JSON.stringify(overrides)}`,
    ]);
  });

  it('give each failing app its arguments, and the notes file in the pod', () => {
    const commands = runs.slice(5).map(run => {
      const overrides = run.args.at(-1) ?? '';
      return overrides.slice(
        overrides.indexOf('"sh","test/real/'),
        overrides.indexOf('],"workingDir"'),
      );
    });
    assert.deepEqual(commands, [
      '"sh","test/real/uncaught.js",".real/node_modules/daemonix","/tmp/notes"',
      '"sh","test/real/dinit-hangs.js",".real/node_modules/daemonix","throws"',
    ]);
  });

  it('want what the runs in containers want', () => {
    const containers = [
      ...containerRuns(SETUP, 'node:22-slim'),
      ...pidOneRuns(SETUP, 'node:22-slim'),
    ];
    const wanted = (run: (typeof runs)[number]): readonly string[] =>
      run.faults(WRONG);
    assert.deepEqual(
      runs.map(wanted),
      [
        containers[0], // no limit
        containers[1], // --cpus=0.5
        containers[3], // --cpus=1.5
        containers[8], // --memory=1g
        containers[11], // --memory=2g with the heap option
        containers[12],
        containers[13],
      ].map(run => (run === undefined ? [] : wanted(run))),
    );
  });
});

describe('the runs on this machine', () => {
  const runs = hostRuns(SETUP, '/scratch/notes');

  it('put the numbers of only the run that measures what Daemonix costs into the summary', () => {
    assert.deepEqual(
      runs.filter(run => run.summary !== undefined).map(run => run.label),
      ['Daemonix costs no more time, memory and CPU than its budgets'],
    );
  });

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
        'a worker ignores every signal that would end it except SIGTERM, also during its shutdown, and one that gets SIGTERM or calls stop() is replaced after workers.restartTimeout',
        'Daemonix costs no more time, memory and CPU than its budgets',
        'the example of the page on bluerival.com answers with two workers, and stops with exit code 0',
        'an uncaught exception in the primary process stops its workers with app.dinit(), then ends it with exit code 1',
        'after an uncaught exception the primary process kills a worker whose app.dinit() does not finish within workers.shutdownTimeout, then exits with code 1',
        'a worker whose app.dinit() blocks its event loop after its primary process is killed is killed from outside Node.js',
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
        ['worker-signals.js'],
        ['budget.js'],
        ['site-example.js', '/scratch'],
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
