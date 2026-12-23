// The real runs: the command of each, what it shows, and how its result is judged. Nothing
// here starts a process.

import { dirname, resolve } from 'node:path';
import {
  budgetFaults,
  budgetOnlySlow,
  budgetSummary,
} from './budget-checks.mts';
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
  siteExampleFaults,
  stuckWorkerFaults,
  uncaughtFaults,
  waitFaults,
  workerSignalsFaults,
  type Faults,
  type Limits,
  type Ran,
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
  /** True when the run was only slow, so that it may be made again: see attempts.mts. */
  readonly onlySlow?: (ran: Ran) => boolean;
  /** What the run adds to the summary of a GitHub Actions run, made from its output. */
  readonly summary?: (output: string) => string;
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
  readonly onlySlow?: (ran: Ran) => boolean;
  readonly summary?: (output: string) => string;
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
  {
    file: 'worker-signals.js',
    label:
      'a worker ignores every signal that would end it except SIGTERM, also during its shutdown, and one that gets SIGTERM or calls stop() is replaced after workers.restartTimeout',
    faults: workerSignalsFaults,
  },
  {
    file: 'budget.js',
    label: 'Daemonix costs no more time, memory and CPU than its budgets',
    faults: budgetFaults,
    onlySlow: budgetOnlySlow,
    summary: budgetSummary,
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

// The run of one app of APPS on this machine.
function appRun(setup: Setup, app: App): Run {
  return {
    ...onThisMachine(setup, app.file, app.args),
    label: app.label,
    faults: app.faults,
    ...(app.onlySlow === undefined ? {} : { onlySlow: app.onlySlow }),
    ...(app.summary === undefined ? {} : { summary: app.summary }),
  };
}

// The example of the project's page on bluerival.com, run from files in `folder`, an empty
// folder.
function siteExampleRun(setup: Setup, folder: string): Run {
  return {
    ...onThisMachine(setup, 'site-example.js', [folder]),
    label:
      'the example of the page on bluerival.com answers with two workers, and stops with exit code 0',
    faults: siteExampleFaults,
  };
}

/**
 * The runs on this machine. `notesFile` is a file that does not exist, in a folder that
 * does and is otherwise empty: the app of the last run keeps its notes there, and the run of
 * the website's example puts its files beside it.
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
    ...APPS.map(app => appRun(setup, app)),
    siteExampleRun(setup, dirname(notesFile)),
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
        'a worker whose app.dinit() blocks its event loop after its primary process is killed is killed from outside Node.js',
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
    // Node.js gives a larger heap from 15 GiB of memory. A runner may have less than the
    // limit, and the process then sees what the runner has.
    {
      options: ['--memory=16g'],
      limits: { runnable: cores, leastMemoryMiB: 15 * 1024 },
    },
    {
      options: ['--memory=2g', '--env=NODE_OPTIONS=--max-old-space-size=768'],
      limits: { runnable: cores, memoryMiB: 2048, heapOption: 768 },
    },
  ];
}

/**
 * A container runtime whose run command takes the options of docker run: how the label of a
 * run starts, and the command before `run`.
 */
export interface ContainerRuntime {
  readonly label: string;
  readonly command: readonly [string, ...string[]];
}

/** Docker. */
export const DOCKER: ContainerRuntime = { label: '', command: ['docker'] };

/**
 * Podman as this user. It puts the limits of a container in the cgroup subtree that systemd
 * delegates to the user.
 */
export const PODMAN_ROOTLESS: ContainerRuntime = {
  label: 'podman rootless, ',
  command: ['podman'],
};

/** Podman as root, through sudo. */
export const PODMAN_ROOTFUL: ContainerRuntime = {
  label: 'podman rootful, ',
  command: ['sudo', 'podman'],
};

/**
 * The runs of app.js in containers of the given image and runtime, by default Docker: with
 * no limit, and under each CPU and memory limit. The repository is mounted read-only, so the
 * container runs the same app and the same package as this machine.
 */
export function containerRuns(
  setup: Setup,
  image: string,
  runtime: ContainerRuntime = DOCKER,
): readonly Run[] {
  const mount = ['--volume', `${setup.root}:/app:ro`, '--workdir', '/app'];
  const app = [image, 'node', 'test/real/app.js', setup.packageFolder];
  const cases = [...cpuCases(setup.cores), ...memoryCases(setup.cores)];
  const [command, ...before] = runtime.command;
  return cases.map(({ options, limits }) => ({
    label: `${runtime.label}${image} ${options.length === 0 ? 'no limit' : options.join(' ')}`,
    command,
    args: [...before, 'run', '--rm', ...options, ...mount, ...app],
    cwd: setup.root,
    faults: appFaults(limits),
  }));
}

// A fresh container has no files in /tmp, and the repository is mounted read-only.
const CONTAINER_NOTES_FILE = '/tmp/notes';

/**
 * An init process that runs as PID 1 of a container and starts the primary process: its name
 * in the label of a run, the options of docker run, and the command in the container before
 * the command of the app.
 */
export interface ContainerInit {
  readonly label: string;
  readonly options: readonly string[];
  readonly command: readonly string[];
}

/** tini, which Docker starts as PID 1 with --init. */
export const TINI: ContainerInit = {
  label: 'under tini (docker --init)',
  options: ['--init'],
  command: [],
};

/**
 * dumb-init, from the packages of Debian, which the Node.js images are built on. The shell
 * installs it, then becomes it: dumb-init is PID 1 and starts the command of the app. The
 * install downloads from the Debian mirrors and can stall, so it gets 300 s, well inside
 * HANG_LIMIT_MS, and a run whose install fails says so.
 */
export const DUMB_INIT: ContainerInit = {
  label: 'under dumb-init',
  options: [],
  command: [
    'sh',
    '-c',
    'timeout 300 sh -c "apt-get update -qq && apt-get install -y -qq --no-install-recommends dumb-init >/dev/null" || { echo "dumb-init was not installed: the install failed, or took more than 300 s" >&2; exit 1; }; exec dumb-init "$@"',
    'dumb-init',
  ],
};

/** No init process: the primary process is PID 1. */
export const NO_INIT: ContainerInit = {
  label: 'primary process as PID 1',
  options: [],
  command: [],
};

/**
 * The apps whose primary process has an uncaught exception, each in a container of the given
 * image, under the init process, by default none: the primary process is then PID 1.
 */
export function pidOneRuns(
  setup: Setup,
  image: string,
  init: ContainerInit = NO_INIT,
): readonly Run[] {
  const mount = ['--volume', `${setup.root}:/app:ro`, '--workdir', '/app'];
  return FAILING_PRIMARY.map(app => ({
    label: `${image}, ${init.label}: ${app.label}`,
    command: 'docker',
    args: [
      'run',
      '--rm',
      ...init.options,
      ...mount,
      image,
      ...init.command,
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

/** The folder of the Kubernetes node that the repository is mounted on: see run-package.sh. */
export const NODE_REPOSITORY = '/repository';

// One pod, as a run of kubectl: what it is called, the arguments of Node.js, and the
// environment and the resources of its container.
interface Pod {
  readonly name: string;
  readonly args: readonly string[];
  readonly env?: readonly { readonly name: string; readonly value: string }[];
  readonly limits?: Readonly<Record<string, string>>;
}

// The container of a pod, with the repository mounted read-only. With stdinOnce, its stdin
// is empty until kubectl attaches, and closes when kubectl closes its end, which it does at
// once, because its own stdin is empty. So the shell starts the app only once kubectl has
// attached: kubectl then sees every line, each on the stream it was written to. Without that
// order an app that ends before kubectl attaches is read from the merged log of the pod.
// exec makes Node.js PID 1 of the pod, the process the kubelet signals.
function podContainer(pod: Pod, image: string): object {
  return {
    name: pod.name,
    image,
    stdin: true,
    stdinOnce: true,
    command: ['sh', '-c', 'read -r go; exec node "$@"', 'sh', ...pod.args],
    workingDir: '/app',
    volumeMounts: [{ name: 'repository', mountPath: '/app', readOnly: true }],
    ...(pod.env === undefined ? {} : { env: pod.env }),
    ...(pod.limits === undefined ? {} : { resources: { limits: pod.limits } }),
  };
}

// kubectl run returns the exit code of the container with --restart=Never, and deletes the
// pod when it has ended.
function podCommand(setup: Setup, pod: Pod, image: string): Command {
  const overrides = {
    apiVersion: 'v1',
    spec: {
      containers: [podContainer(pod, image)],
      volumes: [{ name: 'repository', hostPath: { path: NODE_REPOSITORY } }],
    },
  };
  return {
    command: 'kubectl',
    args: [
      'run',
      pod.name,
      '--rm',
      '--stdin',
      '--restart=Never',
      '--quiet',
      `--image=${image}`,
      `--overrides=${JSON.stringify(overrides)}`,
    ],
    cwd: setup.root,
  };
}

// The limits of a pod, with what they decide about the run of app.js, as containerRuns has
// them for Docker.
interface PodCase {
  readonly label: string;
  readonly limits?: Readonly<Record<string, string>>;
  readonly heapOption?: number;
  readonly wanted: Limits;
}

function podCases(cores: number): readonly PodCase[] {
  return [
    { label: 'no limit', wanted: { runnable: cores } },
    {
      label: 'cpu 500m',
      limits: { cpu: '500m' },
      wanted: { runnable: cores, cpuLimit: 0.5 },
    },
    {
      label: 'cpu 1500m',
      limits: { cpu: '1500m' },
      wanted: { runnable: cores, cpuLimit: 1.5 },
    },
    {
      label: 'memory 1Gi',
      limits: { memory: '1Gi' },
      wanted: { runnable: cores, memoryMiB: 1024 },
    },
    {
      label: 'memory 2Gi, NODE_OPTIONS=--max-old-space-size=768',
      limits: { memory: '2Gi' },
      heapOption: 768,
      wanted: { runnable: cores, memoryMiB: 2048, heapOption: 768 },
    },
  ];
}

function heapEnv(heapOption: number | undefined): Pick<Pod, 'env'> {
  return heapOption === undefined
    ? {}
    : {
        env: [
          {
            name: 'NODE_OPTIONS',
            value: `--max-old-space-size=${String(heapOption)}`,
          },
        ],
      };
}

/**
 * The runs in pods of the Kubernetes cluster that kubectl reaches, with images of the given
 * name: app.js under each CPU and memory limit, and then each app whose primary process
 * fails, as PID 1 of its pod. The node of the cluster has the repository at NODE_REPOSITORY.
 */
export function kubernetesRuns(setup: Setup, image: string): readonly Run[] {
  const appRuns = podCases(setup.cores).map((podCase, index) => ({
    ...podCommand(
      setup,
      {
        name: `daemonix-real-${String(index)}`,
        args: ['test/real/app.js', setup.packageFolder],
        ...heapEnv(podCase.heapOption),
        ...(podCase.limits === undefined ? {} : { limits: podCase.limits }),
      },
      image,
    ),
    label: `Kubernetes, ${image}, ${podCase.label}`,
    faults: appFaults(podCase.wanted),
  }));
  return [...appRuns, ...failingPodRuns(setup, image, appRuns.length)];
}

// Each app whose primary process fails, in a pod whose number counts on from `first`.
function failingPodRuns(
  setup: Setup,
  image: string,
  first: number,
): readonly Run[] {
  return FAILING_PRIMARY.map((app, index) => ({
    ...podCommand(
      setup,
      {
        name: `daemonix-real-${String(first + index)}`,
        args: [
          `test/real/${app.file}`,
          setup.packageFolder,
          ...(app.args ?? []),
          ...(app.notes ? [CONTAINER_NOTES_FILE] : []),
        ],
      },
      image,
    ),
    label: `Kubernetes, ${image}, primary process as PID 1: ${app.label}`,
    faults: app.faults,
  }));
}
