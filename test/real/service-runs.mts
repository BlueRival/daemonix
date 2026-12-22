// The service runs: the app of service.js as a service of a real service manager, which is
// process 1 of a container. Nothing here starts a process.

import {
  serviceFaults,
  serviceLimitsFaults,
  type LimitCase,
} from './service-checks.mts';
import type { Run, Setup } from './runs.mts';

// How to boot a service manager in a container, and how to see that it has booted.
interface Manager {
  readonly name: string;
  /** The options of docker run that the service manager needs, as one text. */
  readonly options: string;
  /** The shell command that becomes process 1 of the container. */
  readonly boot: string;
  /** A shell command that prints readyWord once the service manager has booted. */
  readonly ready: string;
  readonly readyWord: string;
  /** The file of test/real/services that holds the commands of scenario.sh. */
  readonly commands: string;
}

// The images ship without OpenRC, and without Node.js. Each is installed from Alpine's own
// packages. A container cannot reach the hardware that OpenRC's boot services expect, so
// OpenRC is told that it runs in a container. Booted means that OpenRC has reached the
// default runlevel.
const OPENRC: Manager = {
  name: 'OpenRC',
  options: '',
  boot: [
    '[ -x /sbin/openrc ] || apk add -q openrc nodejs',
    'sed -i "/^#*rc_sys=/d" /etc/rc.conf',
    'echo "rc_sys=docker" >>/etc/rc.conf',
    'exec /sbin/init',
  ].join('\n'),
  ready: 'rc-status --runlevel',
  readyWord: 'default',
  commands: 'openrc.sh',
};

// s6-overlay of a fixed release, from its GitHub releases, each tarball checked against the
// .sha256 file next to it; Node.js, and xz for the tarballs, from Alpine's own packages. The
// service is defined before s6-overlay starts, which compiles every service it finds, so the
// commands of s6.sh need not change the compiled services. Booted means that s6-overlay has
// started the services of its own stage 2.
const S6_OVERLAY: Manager = {
  name: 's6-overlay',
  options: '',
  boot: [
    'apk add -q nodejs xz || exit 1',
    'base=https://github.com/just-containers/s6-overlay/releases/download/v3.2.3.2',
    'cd /tmp || exit 1',
    'for file in s6-overlay-noarch.tar.xz "s6-overlay-$(uname -m).tar.xz"; do',
    '  wget -q "$base/$file" "$base/$file.sha256" || exit 1',
    '  sha256sum -c "$file.sha256" >/dev/null || exit 1',
    '  tar -C / -Jxpf "$file" || exit 1',
    'done',
    'cp -R /app/test/real/services/s6-rc.d/daemonix-service /etc/s6-overlay/s6-rc.d/ || exit 1',
    'exec /init',
  ].join('\n'),
  ready:
    '/command/s6-rc -a list 2>/dev/null | grep -qx legacy-services && echo booted',
  readyWord: 'booted',
  commands: 's6.sh',
};

// supervisord and Node.js from Alpine's own packages, with the configuration of the service
// runs. Booted means that supervisorctl reaches supervisord.
const SUPERVISORD: Manager = {
  name: 'supervisord',
  options: '',
  boot: [
    'apk add -q nodejs supervisor || exit 1',
    'exec supervisord -c /app/test/real/services/supervisord.conf',
  ].join('\n'),
  ready:
    "supervisorctl -c /app/test/real/services/supervisord.conf pid 2>/dev/null | grep -q '^[0-9]' && echo booted",
  readyWord: 'booted',
  commands: 'supervisord.sh',
};

// How each family of systems installs what the systemd runs need: systemd where the image
// lacks it, and what fetching Node.js needs: curl, the certificates, tar, xz, and libatomic,
// which the Node.js of nodejs.org needs to start. Each from the system's own packages.
const INSTALL = {
  apt: [
    'export DEBIAN_FRONTEND=noninteractive',
    'apt-get update -qq || exit 1',
    'apt-get install -y -qq --no-install-recommends systemd curl ca-certificates xz-utils libatomic1 >/dev/null || exit 1',
  ],
  dnf: ['dnf install -y -q systemd tar xz libatomic >/dev/null || exit 1'],
  zypper: [
    // zypper waits on a slow mirror for as long as it takes, unless it is given a least speed, in
    // bytes a second. Below it for 60 seconds, it takes the file from the next mirror.
    'printf "[main]\\ndownload.min_download_speed = 200000\\n" >/etc/zypp/zypp.conf.d/daemonix.conf || exit 1',
    'zypper --non-interactive install systemd curl tar xz libatomic1 || exit 1',
  ],
} as const;

// systemd needs to manage the cgroups of the container, and its own tmpfs mounts. Node.js is
// the latest release of the line, checked against the SHASUMS256.txt of nodejs.org. Booted
// means running, or degraded: units that cannot work in a container leave systemd degraded.
function systemd(install: readonly string[], nodeMajor: number): Manager {
  return {
    name: 'systemd',
    options:
      '--privileged --cgroupns=host --tmpfs /run --tmpfs /run/lock --tmpfs /tmp --env container=docker',
    boot: [
      ...install,
      'arch=$(uname -m)',
      'case "$arch" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; esac',
      `base=https://nodejs.org/dist/latest-v${String(nodeMajor)}.x`,
      'cd /tmp && curl -fsSO "$base/SHASUMS256.txt" || exit 1',
      'file=$(grep -o "node-v[0-9.]*-linux-$arch.tar.xz" SHASUMS256.txt | head -n 1)',
      'curl -fsSO "$base/$file" || exit 1',
      'grep " $file\\$" SHASUMS256.txt | sha256sum -c - >/dev/null || exit 1',
      'tar -xJf "$file" -C /usr/local --strip-components=1 || exit 1',
      'exec /usr/lib/systemd/systemd',
    ].join('\n'),
    ready:
      'case "$(systemctl is-system-running 2>/dev/null)" in running | degraded) echo booted ;; esac',
    readyWord: 'booted',
    commands: 'systemd.sh',
  };
}

// The registry of the Red Hat Universal Base Images. Their -init images come with systemd.
const UBI = 'registry.access.redhat.com';

// A system of the service runs: an image, and the service manager it runs.
interface ServiceSystem {
  readonly image: string;
  readonly manager: Manager;
}

/**
 * Every system the service runs cover, with Node.js of the given line where it comes from
 * nodejs.org. Releases follow the dates of each vendor.
 */
function systems(nodeMajor: number): readonly ServiceSystem[] {
  return [
    { image: 'alpine:3.25', manager: OPENRC },
    { image: 'alpine:3.24', manager: OPENRC },
    { image: 'alpine:3.23', manager: OPENRC },
    { image: 'alpine:3.22', manager: OPENRC },
    { image: 'debian:13', manager: systemd(INSTALL.apt, nodeMajor) },
    { image: 'debian:12', manager: systemd(INSTALL.apt, nodeMajor) },
    { image: 'ubuntu:26.04', manager: systemd(INSTALL.apt, nodeMajor) },
    { image: 'ubuntu:24.04', manager: systemd(INSTALL.apt, nodeMajor) },
    { image: 'ubuntu:22.04', manager: systemd(INSTALL.apt, nodeMajor) },
    {
      image: `${UBI}/ubi10/ubi-init`,
      manager: systemd(INSTALL.dnf, nodeMajor),
    },
    { image: `${UBI}/ubi9/ubi-init`, manager: systemd(INSTALL.dnf, nodeMajor) },
    { image: `${UBI}/ubi8/ubi-init`, manager: systemd(INSTALL.dnf, nodeMajor) },
    { image: 'amazonlinux:2023', manager: systemd(INSTALL.dnf, nodeMajor) },
    {
      image: 'opensuse/leap:16.0',
      manager: systemd(INSTALL.zypper, nodeMajor),
    },
    { image: 'alpine:3.25', manager: S6_OVERLAY },
    { image: 'alpine:3.25', manager: SUPERVISORD },
  ];
}

/**
 * Starts a container of the image whose process 1 boots the service manager, waits until it
 * has booted, runs a script of services in it, and removes the container. Prints what the
 * script printed, and exits with its exit code. The arguments are the repository, the image,
 * the options of docker run, the boot command, the ready command and its word, and then the
 * script with its arguments. It waits for the ready word, not for time: once a second it looks, and it
 * gives up after 300 tries (5 minutes or more), or once the container has exited. It then prints
 * the state of the container and the end of its log. The boot command runs with a trace, so that
 * log names the step the boot was in.
 */
export const SERVICE_SCRIPT = [
  '# $3 is a list of options, so it is split into words.',
  'container=$(docker run --detach $3 --volume "$1:/app:ro" "$2" sh -xc "$4") || exit 1',
  'trap \'docker rm -f "$container" >/dev/null 2>&1\' EXIT',
  'waited=0',
  'until [ "$(docker exec "$container" sh -c "$5" 2>/dev/null)" = "$6" ]; do',
  '  waited=$((waited + 1))',
  '  state=$(docker inspect --format "{{.State.Status}} {{.State.ExitCode}}" "$container")',
  '  if [ "$waited" -ge 300 ] || [ "${state%% *}" != running ]; then',
  '    echo "not ready after $waited tries: $state" >&2',
  '    docker logs --tail 30 "$container" >&2; exit 1',
  '  fi',
  '  sleep 1',
  'done',
  'shift 6',
  'docker exec "$container" sh "$@"',
].join('\n');

const SERVICES = '/app/test/real/services';

// The arguments of SERVICE_SCRIPT that boot the system, before the script to run in it.
function bootArgs(
  setup: Setup,
  { image, manager }: ServiceSystem,
): readonly string[] {
  return [
    '-c',
    SERVICE_SCRIPT,
    'daemonix-service',
    setup.root,
    image,
    manager.options,
    manager.boot,
    manager.ready,
    manager.readyWord,
  ];
}

/** The service runs, one for each system, with Node.js of the given line from nodejs.org. */
export function serviceRuns(setup: Setup, nodeMajor: number): readonly Run[] {
  return systems(nodeMajor).map(({ image, manager }) => ({
    label: `${image}, ${manager.name}: the service starts, stops, restarts, and starts again after a crash of the primary process`,
    command: 'sh',
    args: [
      ...bootArgs(setup, { image, manager }),
      `${SERVICES}/scenario.sh`,
      `${SERVICES}/${manager.commands}`,
      setup.packageFolder,
    ],
    cwd: setup.root,
    faults: serviceFaults,
  }));
}

/**
 * The cases of the systemd limits run: properties of the [Service] section, and what they
 * decide for app.js on a machine with the given CPUs.
 */
export function systemdLimitCases(cores: number): readonly LimitCase[] {
  return [
    { properties: 'CPUQuota=50%', limits: { runnable: cores, cpuLimit: 0.5 } },
    { properties: 'CPUQuota=150%', limits: { runnable: cores, cpuLimit: 1.5 } },
    { properties: 'CPUQuota=250%', limits: { runnable: cores, cpuLimit: 2.5 } },
    {
      properties: 'MemoryMax=1G',
      limits: { runnable: cores, memoryMiB: 1024 },
    },
    {
      properties:
        'MemoryMax=2G Environment=NODE_OPTIONS=--max-old-space-size=768',
      limits: { runnable: cores, memoryMiB: 2048, heapOption: 768 },
    },
  ];
}

/** app.js as a oneshot service of systemd on Debian 13, once under each limit case. */
export function serviceLimitsRuns(
  setup: Setup,
  nodeMajor: number,
): readonly Run[] {
  const system = {
    image: 'debian:13',
    manager: systemd(INSTALL.apt, nodeMajor),
  };
  const cases = systemdLimitCases(setup.cores);
  return [
    {
      label:
        'debian:13, systemd: a unit with CPUQuota= or MemoryMax= decides the workers and the heap limit',
      command: 'sh',
      args: [
        ...bootArgs(setup, system),
        `${SERVICES}/limits.sh`,
        setup.packageFolder,
        ...cases.map(({ properties }) => properties),
      ],
      cwd: setup.root,
      faults: serviceLimitsFaults(cases),
    },
  ];
}

/**
 * The service run of rc.d, on this machine, which must be FreeBSD. It needs root: it adds the
 * service to /usr/local/etc/rc.d.
 */
export function rcdRuns(setup: Setup): readonly Run[] {
  return [
    {
      label:
        'FreeBSD, rc.d: the service starts, stops, restarts, and starts again after a crash of the primary process',
      command: 'sh',
      args: [
        'test/real/services/scenario.sh',
        'test/real/services/rcd.sh',
        setup.packageFolder,
      ],
      cwd: setup.root,
      faults: serviceFaults,
    },
  ];
}

/**
 * The service run of launchd, on this machine, which must be macOS. It runs as root through
 * sudo: it adds a daemon to /Library/LaunchDaemons. It runs the app with the Node.js that runs
 * this script.
 */
export function launchdRuns(setup: Setup): readonly Run[] {
  return [
    {
      label:
        'macOS, launchd: the service starts, stops, restarts, and starts again after a crash of the primary process',
      command: 'sudo',
      args: [
        'env',
        `NODE=${setup.node}`,
        'sh',
        'test/real/services/scenario.sh',
        'test/real/services/launchd.sh',
        setup.packageFolder,
      ],
      cwd: setup.root,
      faults: serviceFaults,
    },
  ];
}
