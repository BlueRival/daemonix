import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { stopCutOffFaults, stopFinishedFaults } from './checks.mts';
import { DUMB_INIT, TINI, type Setup } from './runs.mts';
import {
  DOCKER_STOP_SCRIPT,
  dockerStopRuns,
  POD_STOP_SCRIPT,
  podStopRuns,
} from './stop-runs.mts';

const SETUP: Setup = {
  root: '/repository',
  cores: 4,
  node: '/bin/node',
  packageFolder: '.real/node_modules/daemonix',
};

describe('the runs that docker stop ends', () => {
  const runs = dockerStopRuns(SETUP, 'node:22-slim');

  it('run the script with the repository, the image, the package, the mode and the grace period', () => {
    assert.deepEqual(
      runs.map(run => [run.command, run.cwd, run.label, run.args]),
      [
        [
          'sh',
          '/repository',
          'node:22-slim, stopped by docker stop with its default grace period: every worker finishes app.dinit(), then the primary process exits with code 0',
          [
            '-c',
            DOCKER_STOP_SCRIPT,
            'daemonix-docker-stop',
            '/repository',
            'node:22-slim',
            '.real/node_modules/daemonix',
            'finishes',
            '',
            '',
          ],
        ],
        [
          'sh',
          '/repository',
          'node:22-slim, stopped by docker stop -t 2: app.dinit() never finishes, so Docker kills the container when the grace period is up',
          [
            '-c',
            DOCKER_STOP_SCRIPT,
            'daemonix-docker-stop',
            '/repository',
            'node:22-slim',
            '.real/node_modules/daemonix',
            'hangs',
            '2',
            '',
          ],
        ],
      ],
    );
  });

  it('judge a finished stop and a stop cut off by the runtime', () => {
    assert.deepEqual(
      runs.map(run => run.faults),
      [stopFinishedFaults, stopCutOffFaults],
    );
  });
});

describe('the runs that docker stop ends, under dumb-init', () => {
  it('name dumb-init and start the app with the command that installs and starts it', () => {
    assert.deepEqual(
      dockerStopRuns(SETUP, 'node:22-slim', DUMB_INIT).map(run => [
        run.label,
        run.args.slice(6),
      ]),
      [
        [
          'node:22-slim, under dumb-init, stopped by docker stop with its default grace period: every worker finishes app.dinit(), then the primary process exits with code 0',
          ['finishes', '', '', ...DUMB_INIT.command],
        ],
        [
          'node:22-slim, under dumb-init, stopped by docker stop -t 2: app.dinit() never finishes, so Docker kills the container when the grace period is up',
          ['hangs', '2', '', ...DUMB_INIT.command],
        ],
      ],
    );
  });
});

describe('the runs that docker stop ends, under tini', () => {
  const runs = dockerStopRuns(SETUP, 'node:22-slim', TINI);

  it('name tini and pass --init to docker run', () => {
    assert.deepEqual(
      runs.map(run => [run.label, run.args.slice(-3)]),
      [
        [
          'node:22-slim, under tini (docker --init), stopped by docker stop with its default grace period: every worker finishes app.dinit(), then the primary process exits with code 0',
          ['finishes', '', '--init'],
        ],
        [
          'node:22-slim, under tini (docker --init), stopped by docker stop -t 2: app.dinit() never finishes, so Docker kills the container when the grace period is up',
          ['hangs', '2', '--init'],
        ],
      ],
    );
  });
});

// The overrides of the pod of a stop run, as podStopRuns must give them.
function overrides(mode: string, grace: object): string {
  return JSON.stringify({
    apiVersion: 'v1',
    metadata: { finalizers: ['daemonix.test/keep-until-read'] },
    spec: {
      ...grace,
      containers: [
        {
          name: mode === 'finishes' ? 'daemonix-stop-0' : 'daemonix-stop-1',
          image: 'node:22-slim',
          command: [
            'node',
            'test/real/stopped.js',
            '.real/node_modules/daemonix',
            mode,
          ],
          workingDir: '/app',
          volumeMounts: [
            { name: 'repository', mountPath: '/app', readOnly: true },
          ],
        },
      ],
      volumes: [{ name: 'repository', hostPath: { path: '/repository' } }],
    },
  });
}
describe('the runs in pods that are deleted', () => {
  const runs = podStopRuns(SETUP, 'node:22-slim');

  it('run the script with the name of the pod, the image and the pod', () => {
    assert.deepEqual(
      runs.map(run => [run.command, run.cwd, run.label, run.args]),
      [
        [
          'sh',
          '/repository',
          'Kubernetes, node:22-slim, pod deleted with the default grace period: every worker finishes app.dinit(), then the primary process exits with code 0',
          [
            '-c',
            POD_STOP_SCRIPT,
            'daemonix-pod-stop',
            'daemonix-stop-0',
            'node:22-slim',
            overrides('finishes', {}),
          ],
        ],
        [
          'sh',
          '/repository',
          'Kubernetes, node:22-slim, pod deleted with a grace period of 2 s: app.dinit() never finishes, so the kubelet kills the container when the grace period is up',
          [
            '-c',
            POD_STOP_SCRIPT,
            'daemonix-pod-stop',
            'daemonix-stop-1',
            'node:22-slim',
            overrides('hangs', { terminationGracePeriodSeconds: 2 }),
          ],
        ],
      ],
    );
  });

  it('judge a finished stop and a stop cut off by the runtime', () => {
    assert.deepEqual(
      runs.map(run => run.faults),
      [stopFinishedFaults, stopCutOffFaults],
    );
  });
});
