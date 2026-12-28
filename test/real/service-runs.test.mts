import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, onTestFinished } from 'vitest';
import { scratchIn } from '../../.github/scripts/scratch.mts';
import type { Ran } from './checks.mts';
import {
  SERVICE_EVENTS,
  serviceFaults,
  serviceLimitsFaults,
} from './service-checks.mts';
import type { Setup } from './runs.mts';
import {
  SERVICE_SCRIPT,
  launchdRuns,
  rcdRuns,
  serviceLimitsRuns,
  serviceRuns,
  systemdLimitCases,
} from './service-runs.mts';
import { HANG_LIMIT_MS } from './spawn.mts';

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
        'alpine:3.25, s6-overlay',
        'alpine:3.25, supervisord',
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
      '/app/test/real/services/scenario.sh',
      '/app/test/real/services/openrc.sh',
      '.real/node_modules/daemonix',
    ]);
  });

  it('boot systemd with the options of Docker it needs, and Node.js of the line asked for from nodejs.org', () => {
    const args = runs[4]?.args.slice(3) ?? [];
    assert.deepEqual(
      [args[0], args[1], args[2], args[4], args[5], args[6]],
      [
        '/repository',
        'debian:13',
        '--privileged --cgroupns=host --tmpfs /run --tmpfs /run/lock --tmpfs /tmp --env container=docker',
        'case "$(systemctl is-system-running 2>/dev/null)" in running | degraded) echo booted ;; esac',
        'booted',
        '/app/test/real/services/scenario.sh',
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

describe('the service run under s6-overlay', () => {
  const args = serviceRuns(SETUP, 26).at(-2)?.args.slice(3) ?? [];

  it('boots s6-overlay of a fixed release, checked against its checksums, with the service defined', () => {
    assert.ok(
      (args[3] ?? '')
        .split('\n')
        .map(line => line.trim())
        .includes(
          'base=https://github.com/just-containers/s6-overlay/releases/download/v3.2.3.2',
        ),
    );
    assert.match(args[3] ?? '', /sha256sum -c/u);
    assert.match(
      args[3] ?? '',
      /cp -R \/app\/test\/real\/services\/s6-rc\.d\/daemonix-service \/etc\/s6-overlay\/s6-rc\.d\//u,
    );
    assert.match(args[3] ?? '', /exec \/init$/u);
  });

  it('waits until s6-overlay has started its services, then runs the scenario with the commands of s6', () => {
    assert.deepEqual(args.slice(4), [
      '/command/s6-rc -a list 2>/dev/null | grep -qx legacy-services && echo booted',
      'booted',
      '/app/test/real/services/scenario.sh',
      '/app/test/real/services/s6.sh',
      '.real/node_modules/daemonix',
    ]);
  });
});

describe('the service run under supervisord', () => {
  it('boots supervisord with the configuration of the service runs, and runs the scenario with its commands', () => {
    assert.deepEqual(serviceRuns(SETUP, 26).at(-1)?.args.slice(5), [
      '',
      'apk add -q nodejs supervisor || exit 1\nexec supervisord -c /app/test/real/services/supervisord.conf',
      "supervisorctl -c /app/test/real/services/supervisord.conf pid 2>/dev/null | grep -q '^[0-9]' && echo booted",
      'booted',
      '/app/test/real/services/scenario.sh',
      '/app/test/real/services/supervisord.sh',
      '.real/node_modules/daemonix',
    ]);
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
    // Issue #202: without a least speed, one slow mirror held an install for over 4 minutes.
    assert.match(
      boot('opensuse/leap:16.0'),
      /download\.min_download_speed = 200000[^\n]*\n[^\n]*zypper .*install/u,
    );
  });
});

// The report of app.js, as limits.sh passes it on.
interface Report {
  readonly workers: number;
  readonly source: string;
  readonly memoryMiB: number;
  readonly heapMiB: readonly number[];
  readonly oldSpaceMiB: readonly number[];
  readonly primaryHeapMiB: number;
  readonly tooLittleMemory: 'none' | 'warning' | 'error';
}

const REPORT: Report = {
  workers: 2,
  source: 'cgroup quota',
  memoryMiB: 8192,
  heapMiB: [2096],
  oldSpaceMiB: [2096],
  primaryHeapMiB: 2096,
  tooLittleMemory: 'none',
};

// What limits.sh printed for each set of limits: the limits, the exit code, the report.
function limitsLine(limits: string, report: Readonly<typeof REPORT>): string {
  return `${limits}\t0\t${JSON.stringify(report)}`;
}

const LIMITS_LINES = [
  limitsLine('CPUQuota=50%', REPORT),
  limitsLine('CPUQuota=150%', REPORT),
  limitsLine('CPUQuota=250%', {
    ...REPORT,
    workers: 3,
    tooLittleMemory: 'warning',
  }),
  limitsLine('MemoryMax=1G', {
    ...REPORT,
    workers: 4,
    source: 'availableParallelism',
    memoryMiB: 1024,
    heapMiB: [536],
    oldSpaceMiB: [536],
    primaryHeapMiB: 536,
    tooLittleMemory: 'error',
  }),
  limitsLine('MemoryMax=2G Environment=NODE_OPTIONS=--max-old-space-size=768', {
    ...REPORT,
    workers: 4,
    source: 'availableParallelism',
    memoryMiB: 2048,
    heapMiB: [816],
    oldSpaceMiB: [768],
    primaryHeapMiB: 816,
    tooLittleMemory: 'error',
  }),
];

describe('the run of systemd limits', () => {
  const runs = serviceLimitsRuns(SETUP, 26);

  it('is one run on Debian 13 that runs limits.sh with each set of limits', () => {
    assert.deepEqual(
      runs.map(run => run.label),
      [
        'debian:13, systemd: a unit with CPUQuota= or MemoryMax= decides the workers and the heap limit',
      ],
    );
    const args = runs.at(0)?.args ?? [];
    assert.deepEqual(args.slice(3, 5), ['/repository', 'debian:13']);
    assert.deepEqual(args.slice(8), [
      'booted',
      '/app/test/real/services/limits.sh',
      '.real/node_modules/daemonix',
      'CPUQuota=50%',
      'CPUQuota=150%',
      'CPUQuota=250%',
      'MemoryMax=1G',
      'MemoryMax=2G Environment=NODE_OPTIONS=--max-old-space-size=768',
    ]);
  });

  it('has no fault when each report fits its limits', () => {
    assert.deepEqual(
      serviceLimitsFaults(systemdLimitCases(4))(notes(LIMITS_LINES)),
      [],
    );
  });

  it('names the limits of a report that does not fit them', () => {
    const wrong = LIMITS_LINES.map(line =>
      line.startsWith('CPUQuota=250%')
        ? limitsLine('CPUQuota=250%', REPORT)
        : line,
    );
    assert.deepEqual(serviceLimitsFaults(systemdLimitCases(4))(notes(wrong)), [
      'CPUQuota=250%: expected 3 workers',
    ]);
  });

  it('names the exit code of a service that failed, and limits with no report', () => {
    const failedLine = 'CPUQuota=50%\t1\t';
    assert.deepEqual(
      serviceLimitsFaults(systemdLimitCases(4))(notes([failedLine])),
      [
        'CPUQuota=50%: exit code 1, expected exit code 0',
        'CPUQuota=50%: expected the report of app.js on the output: it is not JSON',
        'CPUQuota=150%: no report',
        'CPUQuota=250%: no report',
        'MemoryMax=1G: no report',
        'MemoryMax=2G Environment=NODE_OPTIONS=--max-old-space-size=768: no report',
      ],
    );
  });
});

describe('the run of rc.d on FreeBSD', () => {
  it('runs the scenario on this machine with the commands of rc.d', () => {
    assert.deepEqual(
      rcdRuns(SETUP).map(run => [run.label, run.command, run.cwd, run.args]),
      [
        [
          'FreeBSD, rc.d: the service starts, stops, restarts, and starts again after a crash of the primary process',
          'sh',
          '/repository',
          [
            'test/real/services/scenario.sh',
            'test/real/services/rcd.sh',
            '.real/node_modules/daemonix',
          ],
        ],
      ],
    );
  });
});

describe('the run of launchd on macOS', () => {
  it('runs the scenario on this machine as root, with the commands of launchd and this Node.js', () => {
    assert.deepEqual(
      launchdRuns(SETUP).map(run => [
        run.label,
        run.command,
        run.cwd,
        run.args,
      ]),
      [
        [
          'macOS, launchd: the service starts, stops, restarts, and starts again after a crash of the primary process',
          'sudo',
          '/repository',
          [
            'env',
            'NODE=/bin/node',
            'sh',
            'test/real/services/scenario.sh',
            'test/real/services/launchd.sh',
            '.real/node_modules/daemonix',
          ],
        ],
      ],
    );
  });
});

describe('the boot wait of a service run', () => {
  it('gives up, with the log of the container, before the hang limit ends the run', () => {
    const tries = /-ge (?<tries>\d+)\b/u.exec(SERVICE_SCRIPT)?.groups?.[
      'tries'
    ];
    assert.ok(tries !== undefined);
    // One try a second, and docker exec takes time of its own: at most 2 s a try.
    assert.ok(Number(tries) * 2000 < HANG_LIMIT_MS);
    assert.match(
      SERVICE_SCRIPT,
      /docker logs --tail 30 "\$container" >&2; exit 1/u,
    );
  });

  it('ends at once when the container has exited, with its exit code and the end of its log', () => {
    // A mock of docker: a container that ended with exit code 7 before it was ready.
    const scratch = scratchIn(tmpdir());
    const folder = scratch.make();
    onTestFinished(() => {
      scratch.remove(folder);
    });
    const docker = join(folder, 'docker');
    writeFileSync(
      docker,
      [
        '#!/bin/sh',
        'case "$1" in',
        '  run) echo container-1 ;;',
        '  exec) exit 1 ;;',
        '  inspect) echo "exited 7" ;;',
        '  logs) echo "+ zypper install" ;;',
        'esac',
      ].join('\n'),
    );
    chmodSync(docker, 0o755);
    const ran = spawnSync(
      'sh',
      ['-c', SERVICE_SCRIPT, 'name', '/r', 'image', '', 'boot', 'ready', 'up'],
      {
        encoding: 'utf8',
        env: { PATH: `${folder}:/usr/bin:/bin` },
        timeout: 20_000,
      },
    );
    assert.equal(ran.status, 1);
    assert.match(ran.stderr, /\+ zypper install/u);
    assert.match(ran.stderr, /not ready after 1 tries: exited 7/u);
  });

  it('boots with a trace, so the log ends with the step the boot was in', () => {
    assert.match(SERVICE_SCRIPT, /"\$2" sh -xc "\$4"/u);
  });
});
