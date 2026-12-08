// The service runs: the app of service.js as a service of a real service manager, which is
// process 1 of a container. Nothing here starts a process.

import { serviceFaults } from './service-checks.mts';
import type { Run, Setup } from './runs.mts';

// How to boot a service manager in a container, and how to see that it has booted.
interface Manager {
  readonly name: string;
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

// A system of the service runs: an image, and the service manager it runs.
interface ServiceSystem {
  readonly image: string;
  readonly manager: Manager;
}

/** Every system the service runs cover. Releases follow the dates of each vendor. */
const SYSTEMS: readonly ServiceSystem[] = [
  { image: 'alpine:3.25', manager: OPENRC },
  { image: 'alpine:3.24', manager: OPENRC },
  { image: 'alpine:3.23', manager: OPENRC },
  { image: 'alpine:3.22', manager: OPENRC },
];

/**
 * Starts a container of the image whose process 1 boots the service manager, waits until it
 * has booted, runs services/scenario.sh in it, and removes the container. Prints what the
 * scenario printed, and exits with its exit code. The arguments are the repository, the
 * image, the boot command, the ready command and its word, the file of commands, and the
 * package folder. It waits for the ready word, not for time: once a second it looks, and it
 * gives up after 120 seconds with the log of the container.
 */
export const SERVICE_SCRIPT = [
  'container=$(docker run --detach --volume "$1:/app:ro" "$2" sh -c "$3") || exit 1',
  'trap \'docker rm -f "$container" >/dev/null 2>&1\' EXIT',
  'waited=0',
  'until [ "$(docker exec "$container" sh -c "$4" 2>/dev/null)" = "$5" ]; do',
  '  waited=$((waited + 1))',
  '  if [ "$waited" -ge 120 ]; then docker logs --tail 30 "$container" >&2; exit 1; fi',
  '  sleep 1',
  'done',
  'docker exec "$container" sh /app/test/real/services/scenario.sh "/app/test/real/services/$6" "$7"',
].join('\n');

/** The service runs, one for each system. */
export function serviceRuns(setup: Setup): readonly Run[] {
  return SYSTEMS.map(({ image, manager }) => ({
    label: `${image}, ${manager.name}: the service starts, stops, restarts, and starts again after a crash of the primary process`,
    command: 'sh',
    args: [
      '-c',
      SERVICE_SCRIPT,
      'daemonix-service',
      setup.root,
      image,
      manager.boot,
      manager.ready,
      manager.readyWord,
      manager.commands,
      setup.packageFolder,
    ],
    cwd: setup.root,
    faults: serviceFaults,
  }));
}
