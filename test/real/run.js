'use strict';

// Runs a built daemonix package for real and checks what it does.
//
//   node test/real/run.js <package folder>                 on this machine
//   node test/real/run.js <package folder> node:22-slim    in containers of that image, with CPU and memory limits
//
// <package folder> is the folder of a built daemonix package inside this repository: `.`
// after `npm run build`, or the folder that a packed daemonix was installed into.
//
// On this machine it checks that require and import both load the package, the number of
// workers that 'auto' starts, the heap limit each worker gets, that stop() and
// waitForShutdown() report before the exit, that the primary process keeps running while a
// worker cannot be started, that a log function that fails stops no process, what Daemonix
// logs when it is given no log function, that an app that breaks the contract ends its
// worker with exit code 1, that an app whose init() never reports ends its worker with exit
// code 1, and that an uncaught exception in the primary process ends it with exit code 1. In containers it checks the number of workers and the heap limit under
// each CPU and memory limit.
//
// Exits with 1 when any run differs from what is expected.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '../..');
const cores = os.availableParallelism();

// What a run of app.js must report for a process that can run on `runnable` CPUs under a
// limit of `limit` CPUs. No limit is Infinity. `memoryMiB` is the memory limit the process
// must see, and `heapOption` the value of --max-old-space-size that the run sets; each is
// null when the run sets none.
function expected({ runnable, limit, memoryMiB = null, heapOption = null }) {
  const limited = Number.isFinite(limit);
  return {
    workers: Math.max(2, limited ? Math.ceil(limit) : runnable),
    source: limited ? 'cgroup quota' : 'availableParallelism',
    memoryMiB,
    heapOption,
  };
}

// The lowest and highest heap limit, in MiB, that Node.js gives a process that can see
// `memoryMiB` of memory. `heapOption` is the value of --max-old-space-size when it is set.
// Without it Node.js takes half of the memory, at most 2 GiB, or at most 4 GiB when there
// is 15 GiB of memory or more. Both limit the old part of the heap; the limit a process
// reports also holds the young part, which is small.
function heapRange({ memoryMiB, heapOption }) {
  const most = memoryMiB >= 15 * 1024 ? 4096 : 2048;
  const old = heapOption || Math.min(memoryMiB / 2, most);
  return [old, old * 1.15];
}

// Docker options for each container run, with what `expected` needs to know about it.
const containerCases = [
  { options: [], runnable: cores, limit: Infinity },
  { options: ['--cpus=0.5'], runnable: cores, limit: 0.5 },
  { options: ['--cpus=1'], runnable: cores, limit: 1 },
  { options: ['--cpus=1.5'], runnable: cores, limit: 1.5 },
  { options: ['--cpus=2.5'], runnable: cores, limit: 2.5 },
  { options: [`--cpus=${cores}`], runnable: cores, limit: cores },
  { options: ['--cpuset-cpus=0'], runnable: 1, limit: Infinity },
  { options: ['--cpuset-cpus=0', '--cpus=0.5'], runnable: 1, limit: 0.5 },
  {
    options: ['--memory=1g'],
    runnable: cores,
    limit: Infinity,
    memoryMiB: 1024,
  },
  {
    options: ['--memory=6g'],
    runnable: cores,
    limit: Infinity,
    memoryMiB: 6144,
  },
  {
    options: ['--memory=2g', '--env=NODE_OPTIONS=--max-old-space-size=768'],
    runnable: cores,
    limit: Infinity,
    memoryMiB: 2048,
    heapOption: 768,
  },
];

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

// The checks that did not pass, as text. None means the run did what is wanted.
function failed(checks) {
  return checks.filter(([pass]) => !pass).map(([, fault]) => fault);
}

// The reasons a run of app.js differs from what is wanted.
function appFaults(want) {
  return (status, got) => {
    const heaps = got.heapMiB || [];
    const [low, high] = heapRange({
      memoryMiB: got.memoryMiB,
      heapOption: want.heapOption,
    });
    return failed([
      [status === 0, `exit ${status}`],
      [got.workers === want.workers, `expected ${want.workers} workers`],
      [got.source === want.source, `expected source ${want.source}`],
      [
        want.memoryMiB === null || got.memoryMiB === want.memoryMiB,
        `expected to see ${want.memoryMiB} MiB of memory`,
      ],
      [heaps.length === 1, 'expected one heap limit for all workers'],
      [
        heaps.every(heap => heap >= low && heap <= high),
        `expected a heap limit from ${low} to ${high} MiB`,
      ],
    ]);
  };
}

// The reasons a run did not print exactly the wanted value, or did not exit with the wanted
// code.
function exactFaults(want, exitCode = 0) {
  const wanted = JSON.stringify(want);
  return (status, got) =>
    failed([
      [status === exitCode, `exit ${status}, expected ${exitCode}`],
      [JSON.stringify(got) === wanted, `expected ${wanted}`],
    ]);
}

function appOnHost(packageFolder) {
  return {
    label: 'workers and heap limit on this machine',
    command: process.execPath,
    args: ['test/real/app.js', packageFolder],
    faults: appFaults(expected({ runnable: cores, limit: Infinity })),
  };
}

function appInContainer(packageFolder, image, containerCase) {
  const { options } = containerCase;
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
      packageFolder,
    ],
    faults: appFaults(expected(containerCase)),
  };
}

const LOADED = {
  daemonixIsAClass: true,
  defaultIsDaemonix: true,
  processTypes: { PRIMARY: 0, WORKER: 1 },
};

// Loads the package by its name, as a user of it does. Run from the package folder, where
// Node.js finds a package under its own name.
function requireCheck(packageFolder) {
  const script = `
    const loaded = require('daemonix');
    console.log(JSON.stringify({
      daemonixIsAClass: typeof loaded.Daemonix === 'function',
      defaultIsDaemonix: loaded.default === loaded.Daemonix,
      processTypes: loaded.CONSTANTS.PROCESS_TYPES,
    }));`;
  return {
    label: "require('daemonix')",
    command: process.execPath,
    args: ['-e', script],
    cwd: path.resolve(root, packageFolder),
    faults: exactFaults(LOADED),
  };
}

function importCheck(packageFolder) {
  const script = `
    import Default, { CONSTANTS, Daemonix } from 'daemonix';
    console.log(JSON.stringify({
      daemonixIsAClass: typeof Daemonix === 'function',
      defaultIsDaemonix: Default === Daemonix,
      processTypes: CONSTANTS.PROCESS_TYPES,
    }));`;
  return {
    label: "import Daemonix from 'daemonix'",
    command: process.execPath,
    args: ['--input-type=module', '-e', script],
    cwd: path.resolve(root, packageFolder),
    faults: exactFaults(LOADED),
  };
}

// An uncaught exception must end the primary process with exit code 1. Anything printed
// after the one line means that the app of a worker was stopped, or that a second primary
// process was started.
function uncaughtCheck(packageFolder, notesFile) {
  return {
    label:
      'an uncaught exception in the primary process ends it with exit code 1',
    command: process.execPath,
    args: ['test/real/uncaught.js', packageFolder, notesFile],
    faults: exactFaults({ workers: 2 }, 1),
  };
}

// stop() and waitForShutdown() must both report before the primary process exits.
function waitCheck(packageFolder) {
  return {
    label: 'stop() and waitForShutdown() report before the exit',
    command: process.execPath,
    args: ['test/real/wait.js', packageFolder],
    faults: exactFaults({ reported: ['stop', 'waitForShutdown'], exit: 0 }),
  };
}

// A worker that cannot be started must not end the primary process. It tries again, and
// runs the worker once a start works.
function startFailsCheck(packageFolder) {
  return {
    label: 'the primary process keeps running while a worker cannot be started',
    command: process.execPath,
    args: ['test/real/start-fails.js', packageFolder],
    faults: exactFaults({ failedStarts: 2, workers: 1 }),
  };
}

// What Daemonix writes to its error stream when the log function fails: once for the
// primary process, where the function throws, and once for the worker, where it returns a
// promise that fails.
const LOG_FAILURES = [
  'daemonix: the log function (config.log) failed: Error: the log of the primary process is broken',
  'daemonix: the log function (config.log) failed: Error: the log of the worker is broken',
];

// A log function that fails must stop neither the primary process nor the worker, and each
// failure must be on the error stream.
function logFailsCheck(packageFolder) {
  const outputFaults = exactFaults({ workers: 1 });
  return {
    label:
      'a log function that fails stops neither the primary process nor the worker',
    command: process.execPath,
    args: ['test/real/log-fails.js', packageFolder],
    faults: (status, got, errors) => [
      ...outputFaults(status, got),
      ...failed(
        LOG_FAILURES.map(text => [
          errors.includes(text),
          `expected on the error stream: ${text}`,
        ]),
      ),
    ],
  };
}

// What Daemonix logs in the run of own-log.js, as the level and the message of each line: by
// the primary process up to the uncaught exception, and by the worker.
const OWN_LOG = {
  primary: [
    ['info', 'primary started'],
    ['info', 'worker <pid> started'],
    ['error', 'UNCAUGHT EXCEPTION: thrown by the test'],
  ],
  worker: [
    ['info', 'worker started'],
    ['info', 'starting app.init()'],
    ['info', 'finished app.init()'],
  ],
};

// The level and the message of each given line, as text. The process id in a message is
// different in every run, so it is replaced.
function levelsAndMessages(lines) {
  return JSON.stringify(
    lines.map(line => [
      line.level,
      String(line.message).replace(
        /^worker \d+ started$/,
        'worker <pid> started',
      ),
    ]),
  );
}

// The reasons the error stream of a run of own-log.js is not what Daemonix's own log
// function must write: one JSON object per line, each with the id of the process that
// logged it, and the stack trace inside the line of the uncaught exception.
function ownLogFaults(errors) {
  const lines = errors.split('\n').filter(Boolean).map(parse);
  const first = lines.find(line => line.message === 'primary started') || {};
  const primary = lines.filter(line => line.pid === first.pid);
  const worker = lines.filter(line => line.pid !== first.pid);
  const uncaught = primary.at(-1) || {};
  return failed([
    [
      lines.every(line => line.source === 'daemonix'),
      'expected every line on the error stream to be one JSON object from Daemonix',
    ],
    [
      levelsAndMessages(primary) === JSON.stringify(OWN_LOG.primary),
      `expected the primary process to log ${JSON.stringify(OWN_LOG.primary)}`,
    ],
    [
      levelsAndMessages(worker) === JSON.stringify(OWN_LOG.worker),
      `expected the worker to log ${JSON.stringify(OWN_LOG.worker)}`,
    ],
    [
      String(uncaught.stack).startsWith('Error: thrown by the test\n    at '),
      'expected the stack trace inside the line of the uncaught exception',
    ],
  ]);
}

// Without a log function Daemonix must log through its own, and the line of the uncaught
// exception must be written before the primary process exits with code 1.
function ownLogCheck(packageFolder) {
  const outputFaults = exactFaults({ workers: 1 }, 1);
  return {
    label:
      'without a log function Daemonix writes each line as one JSON object to the error stream',
    command: process.execPath,
    args: ['test/real/own-log.js', packageFolder],
    faults: (status, got, errors) => [
      ...outputFaults(status, got),
      ...ownLogFaults(errors),
    ],
  };
}

// What Daemonix logs in the run of contract-broken.js, where init() of the app calls
// done('0').
const CONTRACT_BROKEN =
  "daemonix contract broken: app.init() called done with '0'. done takes no argument or null for success, or an Error for failure.";

// The reasons the error stream of a run of contract-broken.js does not hold the line of the
// broken contract: at level error, with the stack trace of the ContractError inside it.
function contractFaults(errors) {
  const lines = errors.split('\n').filter(Boolean).map(parse);
  const broken = lines.find(line => line.message === CONTRACT_BROKEN) || {};
  const stack = String(broken.stack);
  return failed([
    [
      broken.level === 'error',
      `expected a line at level error with the message: ${CONTRACT_BROKEN}`,
    ],
    [
      stack.startsWith(`ContractError: ${CONTRACT_BROKEN}\n    at `),
      'expected the stack trace of a ContractError inside that line',
    ],
    [
      stack.includes('contract-broken.js'),
      'expected the stack trace to lead to the app that called done',
    ],
  ]);
}

// An app that breaks the contract must end its worker with exit code 1, and the line that
// says how must be written before the worker exits. The primary process keeps running.
function contractCheck(packageFolder) {
  const outputFaults = exactFaults({ workerExitCode: 1 });
  return {
    label: 'an app that breaks the contract ends its worker with exit code 1',
    command: process.execPath,
    args: ['test/real/contract-broken.js', packageFolder],
    faults: (status, got, errors) => [
      ...outputFaults(status, got),
      ...contractFaults(errors),
    ],
  };
}

// What Daemonix logs in the run of init-hangs.js, where init() of the app never reports and
// workers.initTimeout is 100.
const INIT_TIMED_OUT =
  'app.init() did not finish within 100ms, exiting. If it needs longer, raise workers.initTimeout.';

// The reasons the error stream of a run of init-hangs.js does not hold the line of the time
// limit, at level error.
function initTimeoutFaults(errors) {
  const lines = errors.split('\n').filter(Boolean).map(parse);
  return failed([
    [
      lines.some(
        line => line.level === 'error' && line.message === INIT_TIMED_OUT,
      ),
      `expected a line at level error with the message: ${INIT_TIMED_OUT}`,
    ],
  ]);
}

// An app whose init() never reports must end its worker with exit code 1 when
// workers.initTimeout is up, and the line that says so must be written before the worker
// exits. The primary process keeps running.
function initTimeoutCheck(packageFolder) {
  const outputFaults = exactFaults({ workerExitCode: 1 });
  return {
    label: 'an app whose init() never reports ends its worker with exit code 1',
    command: process.execPath,
    args: ['test/real/init-hangs.js', packageFolder],
    faults: (status, got, errors) => [
      ...outputFaults(status, got),
      ...initTimeoutFaults(errors),
    ],
  };
}

// Runs one case. Returns true when it did what is wanted. The timeout only ends a run that
// hangs.
function check({ label, command, args, cwd = root, faults }) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    timeout: 120000,
  });
  const output = (result.stdout || '').trim();
  const found = faults(result.status, parse(output), result.stderr || '');
  const pass = found.length === 0;
  console.log(`${pass ? 'pass' : 'FAIL'}  ${label}: ${output || 'no output'}`);
  if (!pass) {
    console.log(`      ${found.join('; ')}\n${result.stderr}`);
  }
  return pass;
}

function hostRuns(packageFolder, scratch) {
  return [
    requireCheck(packageFolder),
    importCheck(packageFolder),
    appOnHost(packageFolder),
    waitCheck(packageFolder),
    startFailsCheck(packageFolder),
    logFailsCheck(packageFolder),
    ownLogCheck(packageFolder),
    contractCheck(packageFolder),
    initTimeoutCheck(packageFolder),
    uncaughtCheck(packageFolder, path.join(scratch, 'notes')),
  ];
}

function main([packageFolder, image]) {
  if (!packageFolder) {
    console.error('usage: node test/real/run.js <package folder> [image]');
    return 1;
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'daemonix-real-'));
  const runs = image
    ? containerCases.map(c => appInContainer(packageFolder, image, c))
    : hostRuns(packageFolder, scratch);
  console.log(`${cores} CPUs on this machine`);
  const results = runs.map(check);
  fs.rmSync(scratch, { recursive: true, force: true });
  return results.every(Boolean) ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
