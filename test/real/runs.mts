// The real runs: the command of each, what it shows, and how its result is judged. Nothing
// here starts a process.

import { resolve } from 'node:path';
import {
  appFaults,
  contractFaults,
  initTimeoutFaults,
  loadedFaults,
  logFailsFaults,
  memoryGrowsFaults,
  ownLogFaults,
  startFailsFaults,
  blockedWorkerFaults,
  primaryKilledFaults,
  stuckWorkerFaults,
  uncaughtFaults,
  waitFaults,
  type Faults,
  type Limits,
} from './checks.mts';

/** Where the runs happen, and the package they run. */
export interface Setup {
  /** The folder of this repository. */
  readonly root: string;
  /** The number of CPUs of this machine. */
  readonly cores: number;
  /** The Node.js that runs the apps on this machine. */
  readonly node: string;
  /** The folder of the built package, as seen from the folder of this repository. */
  readonly packageFolder: string;
}

/** A command: what to start, with which arguments, in which folder. */
export interface Command {
  readonly command: string;
  readonly args: readonly string[];
  /** The folder the command runs in. */
  readonly cwd: string;
}

/** One run: its command, what it shows, and how its result is judged. */
export interface Run extends Command {
  /** What the run shows. */
  readonly label: string;
  /** The reasons the result of the run differs from what is wanted. */
  readonly faults: Faults;
}

// Node.js with the given arguments, in the folder of the package. Node.js finds a package
// under its own name there, so a script can load it as a user of it does.
function inPackage(setup: Setup, args: readonly string[]): Command {
  return {
    command: setup.node,
    args,
    cwd: resolve(setup.root, setup.packageFolder),
  };
}

function requireRun(setup: Setup): Run {
  const script = `
    const loaded = require('daemonix');
    console.log(JSON.stringify({
      daemonixIsAClass: typeof loaded.Daemonix === 'function',
      defaultIsDaemonix: loaded.default === loaded.Daemonix,
      processTypes: loaded.CONSTANTS.PROCESS_TYPES,
    }));`;
  return {
    ...inPackage(setup, ['-e', script]),
    label: "require('daemonix')",
    faults: loadedFaults,
  };
}

function importRun(setup: Setup): Run {
  const script = `
    import Default, { CONSTANTS, Daemonix } from 'daemonix';
    console.log(JSON.stringify({
      daemonixIsAClass: typeof Daemonix === 'function',
      defaultIsDaemonix: Default === Daemonix,
      processTypes: CONSTANTS.PROCESS_TYPES,
    }));`;
  return {
    ...inPackage(setup, ['--input-type=module', '-e', script]),
    label: "import Daemonix from 'daemonix'",
    faults: loadedFaults,
  };
}

// One app of test/real: its file, what it takes after the folder of the package, what its
// run shows, and how the run is judged.
interface App {
  readonly file: string;
  readonly args?: readonly string[];
  readonly label: string;
  readonly faults: Faults;
}

// The apps that need nothing from the run but the folder of the package, in the order they
// run.
const APPS: readonly App[] = [
  {
    file: 'wait.js',
    label: 'stop() and waitForShutdown() report before the exit',
    faults: waitFaults,
  },
  {
    file: 'start-fails.js',
    label: 'the primary process keeps running while a worker cannot be started',
    faults: startFailsFaults,
  },
  {
    file: 'log-fails.js',
    label:
      'a log function that fails stops neither the primary process nor the worker',
    faults: logFailsFaults,
  },
  {
    file: 'own-log.js',
    label:
      'without a log function Daemonix writes each line as one JSON object to the error stream',
    faults: ownLogFaults,
  },
  {
    file: 'contract-broken.js',
    label: 'an app that breaks the contract ends its worker with exit code 1',
    faults: contractFaults,
  },
  {
    file: 'init-hangs.js',
    args: ['waits'],
    label:
      'the primary process kills a worker whose init() never reports when workers.initTimeout is up',
    faults: initTimeoutFaults,
  },
  {
    file: 'init-hangs.js',
    args: ['blocks'],
    label:
      'the primary process kills a worker whose init() blocks its event loop when workers.initTimeout is up',
    faults: initTimeoutFaults,
  },
  {
    file: 'memory-grows.js',
    label:
      'the primary process replaces a worker whose old space grows toward its limit, before it runs out',
    faults: memoryGrowsFaults,
  },
  {
    file: 'primary-killed.js',
    label:
      'a worker whose primary process is killed stops its app with app.dinit()',
    faults: primaryKilledFaults,
  },
];

// One app of test/real on this machine, run from the folder of this repository. `more` is
// what the app takes after the folder of the package.
function onThisMachine(
  setup: Setup,
  file: string,
  more: readonly string[] = [],
): Command {
  return {
    command: setup.node,
    args: [`test/real/${file}`, setup.packageFolder, ...more],
    cwd: setup.root,
  };
}

// The apps whose primary process has an uncaught exception. They run on this machine, and in
// containers, where the primary process is PID 1: the kernel kills every other process of a
// container when PID 1 exits, so there it must have stopped its workers first. `notes`: the
// app takes a notes file that does not exist.
interface FailingPrimary extends App {
  readonly notes: boolean;
}

const FAILING_PRIMARY: readonly FailingPrimary[] = [
  {
    file: 'uncaught.js',
    notes: true,
    label:
      'an uncaught exception in the primary process stops its workers with app.dinit(), then ends it with exit code 1',
    faults: uncaughtFaults,
  },
  {
    file: 'dinit-hangs.js',
    args: ['throws'],
    notes: false,
    label:
      'after an uncaught exception the primary process kills a worker whose app.dinit() does not finish within workers.shutdownTimeout, then exits with code 1',
    faults: stuckWorkerFaults,
  },
];

/**
 * The runs on this machine. `notesFile` is a file that does not exist, in a folder that
 * does: the app of the last run keeps its notes there.
 */
export function hostRuns(setup: Setup, notesFile: string): readonly Run[] {
  return [
    requireRun(setup),
    importRun(setup),
    {
      ...onThisMachine(setup, 'app.js'),
      label: 'workers and heap limit on this machine',
      faults: appFaults({ runnable: setup.cores }),
    },
    ...APPS.map(app => ({
      ...onThisMachine(setup, app.file, app.args),
      label: app.label,
      faults: app.faults,
    })),
    ...FAILING_PRIMARY.map(app => ({
      ...onThisMachine(setup, app.file, [
        ...(app.args ?? []),
        ...(app.notes ? [notesFile] : []),
      ]),
      label: app.label,
      faults: app.faults,
    })),
    {
      ...onThisMachine(setup, 'dinit-hangs.js', ['killed']),
      label:
        'a worker whose app.dinit() blocks its event loop after its primary process is killed kills itself from another thread',
      faults: blockedWorkerFaults,
    },
  ];
}

// The Docker options of one container run, with what they decide about the run of app.js.
interface ContainerCase {
  readonly options: readonly string[];
  readonly limits: Limits;
}

function cpuCases(cores: number): readonly ContainerCase[] {
  return [
    { options: [], limits: { runnable: cores } },
    { options: ['--cpus=0.5'], limits: { runnable: cores, cpuLimit: 0.5 } },
    { options: ['--cpus=1'], limits: { runnable: cores, cpuLimit: 1 } },
    { options: ['--cpus=1.5'], limits: { runnable: cores, cpuLimit: 1.5 } },
    { options: ['--cpus=2.5'], limits: { runnable: cores, cpuLimit: 2.5 } },
    {
      options: [`--cpus=${String(cores)}`],
      limits: { runnable: cores, cpuLimit: cores },
    },
    { options: ['--cpuset-cpus=0'], limits: { runnable: 1 } },
    {
      options: ['--cpuset-cpus=0', '--cpus=0.5'],
      limits: { runnable: 1, cpuLimit: 0.5 },
    },
  ];
}

function memoryCases(cores: number): readonly ContainerCase[] {
  return [
    {
      options: ['--memory=1g'],
      limits: { runnable: cores, memoryMiB: 1024 },
    },
    {
      options: ['--memory=6g'],
      limits: { runnable: cores, memoryMiB: 6144 },
    },
    {
      options: ['--memory=2g', '--env=NODE_OPTIONS=--max-old-space-size=768'],
      limits: { runnable: cores, memoryMiB: 2048, heapOption: 768 },
    },
  ];
}

/**
 * The runs of app.js in containers of the given image: with no limit, and under each CPU
 * and memory limit. The repository is mounted read-only, so the container runs the same
 * app and the same package as this machine.
 */
export function containerRuns(setup: Setup, image: string): readonly Run[] {
  const mount = ['--volume', `${setup.root}:/app:ro`, '--workdir', '/app'];
  const app = [image, 'node', 'test/real/app.js', setup.packageFolder];
  const cases = [...cpuCases(setup.cores), ...memoryCases(setup.cores)];
  return cases.map(({ options, limits }) => ({
    label: `${image} ${options.length === 0 ? 'no limit' : options.join(' ')}`,
    command: 'docker',
    args: ['run', '--rm', ...options, ...mount, ...app],
    cwd: setup.root,
    faults: appFaults(limits),
  }));
}

// A fresh container has no files in /tmp, and the repository is mounted read-only.
const CONTAINER_NOTES_FILE = '/tmp/notes';

/**
 * The apps whose primary process has an uncaught exception, each in a container of the given
 * image, where the primary process is the first process: PID 1.
 */
export function pidOneRuns(setup: Setup, image: string): readonly Run[] {
  const mount = ['--volume', `${setup.root}:/app:ro`, '--workdir', '/app'];
  return FAILING_PRIMARY.map(app => ({
    label: `${image}, primary process as PID 1: ${app.label}`,
    command: 'docker',
    args: [
      'run',
      '--rm',
      ...mount,
      image,
      'node',
      `test/real/${app.file}`,
      setup.packageFolder,
      ...(app.args ?? []),
      ...(app.notes ? [CONTAINER_NOTES_FILE] : []),
    ],
    cwd: setup.root,
    faults: app.faults,
  }));
}
