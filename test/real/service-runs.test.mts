import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import type { Ran } from './checks.mts';
import { SERVICE_EVENTS, serviceFaults } from './service-checks.mts';
import type { Setup } from './runs.mts';
import { SERVICE_SCRIPT, serviceRuns } from './service-runs.mts';

const SETUP: Setup = {
  root: '/repository',
  cores: 4,
  node: '/bin/node',
  packageFolder: '.real/node_modules/daemonix',
};

// The notes of a run that went as wanted, with a process id on each line that has one.
const NOTES = [
  'step start',
  'primary 10',
  'init 11',
  'init 12',
  'status started',
  'step stop',
  'dinit 12',
  'dinit 11',
  'exit 0',
  'status stopped',
  'step start',
  'primary 20',
  'init 21',
  'init 22',
  'status started',
  'step restart',
  'dinit 21',
  'dinit 22',
  'exit 0',
  'primary 30',
  'init 31',
  'init 32',
  'status started',
  'step crash',
  'dinit 31',
  'dinit 32',
  'exit 1',
  'primary 40',
  'init 41',
  'init 42',
  'status started',
  'step stop',
  'dinit 41',
  'dinit 42',
  'exit 0',
  'status stopped',
];

function notes(lines: readonly string[], exitCode = 0): Ran {
  return { exitCode, output: `${lines.join('\n')}\n`, errors: '' };
}

describe('the service runs', () => {
  const runs = serviceRuns(SETUP, 26);

  it('are one run for each system, named by the system and its service manager', () => {
    assert.deepEqual(
      runs.map(run => run.label),
      [
        'alpine:3.25, OpenRC',
        'alpine:3.24, OpenRC',
        'alpine:3.23, OpenRC',
        'alpine:3.22, OpenRC',
        'debian:13, systemd',
        'debian:12, systemd',
        'ubuntu:26.04, systemd',
        'ubuntu:24.04, systemd',
        'ubuntu:22.04, systemd',
        'registry.access.redhat.com/ubi10/ubi-init, systemd',
        'registry.access.redhat.com/ubi9/ubi-init, systemd',
        'registry.access.redhat.com/ubi8/ubi-init, systemd',
        'amazonlinux:2023, systemd',
        'opensuse/leap:16.0, systemd',
      ].map(
        system =>
          `${system}: the service starts, stops, restarts, and starts again after a crash of the primary process`,
      ),
    );
  });

  it('run the script with the repository, the image, how to boot the service manager, and the package', () => {
    assert.deepEqual(
      runs.map(run => [run.command, run.cwd, run.args.slice(0, 3)]),
      runs.map(() => [
        'sh',
        '/repository',
        ['-c', SERVICE_SCRIPT, 'daemonix-service'],
      ]),
    );
    assert.deepEqual(runs[0]?.args.slice(3), [
      '/repository',
      'alpine:3.25',
      '',
      '[ -x /sbin/openrc ] || apk add -q openrc nodejs\nsed -i "/^#*rc_sys=/d" /etc/rc.conf\necho "rc_sys=docker" >>/etc/rc.conf\nexec /sbin/init',
      'rc-status --runlevel',
      'default',
      'openrc.sh',
      '.real/node_modules/daemonix',
    ]);
  });

  it('boot systemd with the options of Docker it needs, and Node.js of the line asked for from nodejs.org', () => {
    const args = runs[4]?.args.slice(3) ?? [];
    assert.deepEqual(
      [args[0], args[1], args[2], args[4], args[5], args[6], args[7]],
      [
        '/repository',
        'debian:13',
        '--privileged --cgroupns=host --tmpfs /run --tmpfs /run/lock --tmpfs /tmp --env container=docker',
        'case "$(systemctl is-system-running 2>/dev/null)" in running | degraded) echo booted ;; esac',
        'booted',
        'systemd.sh',
        '.real/node_modules/daemonix',
      ],
    );
    assert.ok(
      (args[3] ?? '')
        .split('\n')
        .map(line => line.trim())
        .includes('base=https://nodejs.org/dist/latest-v26.x'),
    );
    assert.match(args[3] ?? '', /sha256sum -c/u);
    assert.match(args[3] ?? '', /apt-get install .* systemd curl/u);
    assert.match(args[3] ?? '', /exec \/usr\/lib\/systemd\/systemd$/u);
  });
});

describe('a service run', () => {
  it('has no fault when every event happens in order', () => {
    assert.deepEqual(serviceFaults(notes(NOTES)), []);
  });

  it('wants these events, without the process ids', () => {
    assert.deepEqual(
      NOTES.map(line =>
        line.replace(/^(?<event>primary|init|dinit) \d+$/u, '$<event>'),
      ),
      SERVICE_EVENTS,
    );
  });

  it('names the first event that differs', () => {
    const crashNotRestarted = NOTES.slice(0, NOTES.indexOf('primary 40'));
    assert.deepEqual(serviceFaults(notes(crashNotRestarted)), [
      'expected "primary" as event 28, saw "nothing"',
    ]);
    const killed = NOTES.map(line => (line === 'exit 1' ? 'exit 0' : line));
    assert.deepEqual(serviceFaults(notes(killed)), [
      'expected "exit 1" as event 27, saw "exit 0"',
    ]);
  });

  it('wants a new primary process each time the service starts', () => {
    const same = NOTES.map(line =>
      line === 'primary 40' ? 'primary 30' : line,
    );
    assert.deepEqual(serviceFaults(notes(same)), [
      'expected a new primary process each time, saw process 30 twice',
    ]);
  });

  it('wants exit code 0 from the script', () => {
    assert.deepEqual(serviceFaults(notes(NOTES, 1)), [
      'exit code 1, expected exit code 0',
    ]);
  });
});

describe('the service runs under systemd', () => {
  const runs = serviceRuns(SETUP, 26);
  const boot = (image: string): string =>
    runs.find(run => run.args[4] === image)?.args[6] ?? '';

  it('install with the package manager of each system', () => {
    assert.match(boot('ubuntu:22.04'), /apt-get install/u);
    assert.match(
      boot('registry.access.redhat.com/ubi8/ubi-init'),
      /dnf install/u,
    );
    assert.match(boot('amazonlinux:2023'), /dnf install/u);
    assert.match(boot('opensuse/leap:16.0'), /zypper .*install/u);
  });
});
