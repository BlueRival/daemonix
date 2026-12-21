// What each real run must leave behind, and the reasons a run did not. Nothing here starts a
// process or reads a file, so every rule is tested without them.

import { z } from 'zod';

/** What a run left behind. */
export interface Ran {
  /** Absent when the process ended without one, as a process does that a signal ends. */
  readonly exitCode?: number;
  /** What the run printed, without the line end after it. */
  readonly output: string;
  /** What the run wrote to its error stream. */
  readonly errors: string;
}

/** The reasons a run differs from what is wanted. None means the run did what is wanted. */
export type Faults = (ran: Ran) => readonly string[];

/** What decides the workers and the heap limit that a run of app.js must report. */
export interface Limits {
  /** The CPUs the process can run on. */
  readonly runnable: number;
  /** The CPU limit of the container. Absent when the run sets none. */
  readonly cpuLimit?: number;
  /** The memory limit the process must see, in MiB. Absent when the run sets none. */
  readonly memoryMiB?: number;
  /**
   * The least memory the process must see, in MiB, for a limit that may be above the memory
   * of the machine: the process then sees what the machine has.
   */
  readonly leastMemoryMiB?: number;
  /** The value of --max-old-space-size, in MiB. Absent when the run sets none. */
  readonly heapOption?: number;
}

// One thing a run must do: whether it did, and the fault to report when it did not.
/** A check: whether it passed, and the fault it names when it did not. */
export type Check = readonly [pass: boolean, fault: string];

/** The faults of the checks that did not pass. */
export function failed(checks: readonly Check[]): readonly string[] {
  return checks.filter(([pass]) => !pass).map(([, fault]) => fault);
}

// A text read as JSON through a schema: the typed value, or why the text does not fit.
type Read<Value> =
  | { readonly status: 'ok'; readonly value: Value }
  | { readonly status: 'invalid'; readonly problem: string };

interface Problem {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

// Every problem on one line: where it is, then what is wrong.
function describeProblems(problems: readonly Problem[]): string {
  return problems
    .map(problem => {
      const where = problem.path.map(String).join('.');
      return where === '' ? problem.message : `${where}: ${problem.message}`;
    })
    .join('; ');
}

function readJson<Schema extends z.ZodType>(
  schema: Schema,
  text: string,
): Read<z.output<Schema>> {
  try {
    const result = schema.safeParse(JSON.parse(text));
    return result.success
      ? { status: 'ok', value: result.data }
      : { status: 'invalid', problem: describeProblems(result.error.issues) };
  } catch (caught) {
    if (!(caught instanceof SyntaxError)) {
      throw caught;
    }
    return { status: 'invalid', problem: 'it is not JSON' };
  }
}

export const SUCCESS = 0;
const FAILURE = 1;

/** The run must have exited with the wanted exit code. */
export function exitCheck(ran: Ran, wanted: number): Check {
  const got =
    ran.exitCode === undefined
      ? 'no exit code'
      : `exit code ${String(ran.exitCode)}`;
  return [
    ran.exitCode === wanted,
    `${got}, expected exit code ${String(wanted)}`,
  ];
}

// Generous limits: no machine has this many CPUs, or this much memory.
const MAX_CPUS = 100_000;
const MAX_MIB = 1024 ** 3;
const MAX_SOURCE_LENGTH = 100;

// What app.js prints. The top of that file says what each field is.
const appReportSchema = z
  .strictObject({
    workers: z.int().min(0).max(MAX_CPUS),
    source: z.string().min(1).max(MAX_SOURCE_LENGTH),
    memoryMiB: z.int().min(1).max(MAX_MIB),
    heapMiB: z.array(z.int().min(1).max(MAX_MIB)).max(MAX_CPUS).readonly(),
    oldSpaceMiB: z.array(z.int().min(1).max(MAX_MIB)).max(MAX_CPUS).readonly(),
    primaryHeapMiB: z.int().min(1).max(MAX_MIB),
  })
  .readonly();

type AppReport = z.infer<typeof appReportSchema>;

const LEAST_WORKERS = 2;

// The number of workers that 'auto' must start: one for each CPU the process can run on, or
// the CPU limit rounded up when there is one, and never fewer than 2.
function wantedWorkers(limits: Limits): number {
  const cpus =
    limits.cpuLimit === undefined
      ? limits.runnable
      : Math.ceil(limits.cpuLimit);
  return Math.max(LEAST_WORKERS, cpus);
}

// What Daemonix must name as the source of that number.
function wantedSource(limits: Limits): string {
  return limits.cpuLimit === undefined
    ? 'availableParallelism'
    : 'cgroup quota';
}

const MIB_PER_GIB = 1024;
const LARGE_MEMORY_MIB = 15 * MIB_PER_GIB;
const MOST_OLD_MIB = 2 * MIB_PER_GIB;
const MOST_OLD_OF_LARGE_MEMORY_MIB = 4 * MIB_PER_GIB;
const WITH_YOUNG_PART = 1.15;

// The lowest and highest heap limit, in whole MiB, that Node.js gives a process that can see
// `memoryMiB` of memory. `heapOption` is the value of --max-old-space-size when the run sets
// it. Without it Node.js takes half of the memory, at most 2 GiB, or at most 4 GiB when
// there is 15 GiB of memory or more. Both limit the old part of the heap; the limit a
// process reports also holds the young part, which is small.
function heapRange(
  memoryMiB: number,
  heapOption?: number,
): readonly [low: number, high: number] {
  const most =
    memoryMiB >= LARGE_MEMORY_MIB ? MOST_OLD_OF_LARGE_MEMORY_MIB : MOST_OLD_MIB;
  const old = heapOption ?? Math.min(memoryMiB / 2, most);
  return [Math.ceil(old), Math.floor(old * WITH_YOUNG_PART)];
}

function memoryChecks(report: AppReport, limits: Limits): readonly Check[] {
  const { memoryMiB, leastMemoryMiB } = limits;
  return [
    ...(memoryMiB === undefined
      ? []
      : [
          [
            report.memoryMiB === memoryMiB,
            `expected to see ${String(memoryMiB)} MiB of memory`,
          ] as const,
        ]),
    ...(leastMemoryMiB === undefined
      ? []
      : [
          [
            report.memoryMiB >= leastMemoryMiB,
            `expected to see at least ${String(leastMemoryMiB)} MiB of memory`,
          ] as const,
        ]),
  ];
}

// Each worker must report the old space limit that --max-old-space-size sets. Without the
// option it reports its own heap limit, the one number V8 gives.
function oldSpaceChecks(report: AppReport, heapOption?: number): Check {
  const wanted = heapOption ?? report.heapMiB[0];
  return [
    report.oldSpaceMiB.length === 1 && report.oldSpaceMiB[0] === wanted,
    `expected every worker to have an old space limit of ${String(wanted)} MiB`,
  ];
}

function reportChecks(limits: Limits, report: AppReport): readonly Check[] {
  const workers = wantedWorkers(limits);
  const source = wantedSource(limits);
  const [low, high] = heapRange(report.memoryMiB, limits.heapOption);
  return [
    [report.workers === workers, `expected ${String(workers)} workers`],
    [report.source === source, `expected source ${source}`],
    ...memoryChecks(report, limits),
    [report.heapMiB.length === 1, 'expected one heap limit for all workers'],
    [
      report.heapMiB.every(heap => heap === report.primaryHeapMiB),
      `expected every worker to have the heap limit of the primary process, ${String(report.primaryHeapMiB)} MiB`,
    ],
    [
      report.heapMiB.every(heap => heap >= low && heap <= high),
      `expected a heap limit from ${String(low)} to ${String(high)} MiB`,
    ],
    oldSpaceChecks(report, limits.heapOption),
  ];
}

function outputChecks(limits: Limits, output: string): readonly Check[] {
  const report = readJson(appReportSchema, output);
  if (report.status === 'invalid') {
    return [
      [false, `expected the report of app.js on the output: ${report.problem}`],
    ];
  }
  return reportChecks(limits, report.value);
}

/** The reasons a run of app.js under the given limits differs from what is wanted. */
export function appFaults(limits: Limits): Faults {
  return ran =>
    failed([exitCheck(ran, SUCCESS), ...outputChecks(limits, ran.output)]);
}

// A run that must print exactly one text and exit with one code.
interface Exact {
  readonly output: string;
  readonly exitCode: number;
}

function exactChecks(ran: Ran, wanted: Exact): readonly Check[] {
  return [
    exitCheck(ran, wanted.exitCode),
    [ran.output === wanted.output, `expected the output ${wanted.output}`],
  ];
}

function exact(wanted: Exact): Faults {
  return ran => failed(exactChecks(ran, wanted));
}

// A run that must also leave something on its error stream.
function exactWithErrors(
  wanted: Exact,
  errorChecks: (errors: string) => readonly Check[],
): Faults {
  return ran =>
    failed([...exactChecks(ran, wanted), ...errorChecks(ran.errors)]);
}

/** require and import must both load the package, with what it exports. */
export const loadedFaults = exact({
  output: JSON.stringify({
    daemonixIsAClass: true,
    defaultIsDaemonix: true,
    processTypes: { PRIMARY: 0, WORKER: 1 },
  }),
  exitCode: SUCCESS,
});

/** stop() and waitForShutdown() must both report before the primary process exits. */
export const waitFaults = exact({
  output: JSON.stringify({ reported: ['stop', 'waitForShutdown'], exit: 0 }),
  exitCode: SUCCESS,
});

/**
 * The example of the project's page on bluerival.com must answer with two workers, as it
 * says, and stop with exit code 0 when it gets SIGTERM.
 */
export const siteExampleFaults = exact({
  output: JSON.stringify({ answer: 'Hello', workers: 2 }),
  exitCode: SUCCESS,
});

/**
 * A worker that cannot be started must not end the primary process. It tries again, and
 * runs the worker once a start works.
 */
export const startFailsFaults = exact({
  output: JSON.stringify({ failedStarts: 2, workers: 1 }),
  exitCode: SUCCESS,
});

/**
 * A worker that got SIGTERM from outside, and one that called stop(), each stopped its app,
 * exited with code 0, and was replaced no sooner than workers.restartTimeout after its exit.
 * Neither the SIGINT nor the SIGHUP each one sent itself, during app.init() and during
 * app.dinit(), ended it.
 */
export const workerSignalsFaults = exact({
  output: JSON.stringify({
    exits: [
      { worker: 1, code: 0, signal: null },
      { worker: 2, code: 0, signal: null },
    ],
    waitedRestartTimeout: [true, true],
    workers: 3,
  }),
  exitCode: SUCCESS,
});

// Two workers ran the app, and each one stopped it with app.dinit().
const BOTH_STOPPED = [
  { workers: 2 },
  { stopped: 'worker' },
  { stopped: 'worker' },
]
  .map(line => JSON.stringify(line))
  .join('\n');

/**
 * An uncaught exception must stop the workers, so each one stops its app, and then end the
 * primary process with exit code 1. A line more means that a second primary process was
 * started.
 */
export const uncaughtFaults = exact({
  output: BOTH_STOPPED,
  exitCode: FAILURE,
});

// What the primary process logs when it kills a worker.
const PRIMARY_KILLED_WORKER = /signaled worker \d+ with SIGKILL/u;

// What the killer process of a worker writes before it kills the worker.
const WORKER_KILLED_ITSELF =
  /^daemonix: app\.dinit\(\) blocked the event loop of worker \d+ past workers\.shutdownTimeout \(1000ms\), killing it$/mu;

/**
 * After an uncaught exception, a worker whose app.dinit() does not finish in time must be
 * killed by the primary process, which then exits with code 1. A second line means that
 * the worker finished app.dinit(), so it was not killed. The worker would also kill itself
 * a little later, so the primary process must log that it was the one.
 */
export const stuckWorkerFaults = exactWithErrors(
  { output: JSON.stringify({ workers: 1 }), exitCode: FAILURE },
  errors => [
    [
      PRIMARY_KILLED_WORKER.test(errors),
      'expected the primary process to log that it signaled the worker with SIGKILL',
    ],
  ],
);

/**
 * A worker whose app.dinit() blocks its event loop after its primary process is killed has
 * no primary process to kill it, and no timer of its own that can fire. It must kill itself
 * from outside Node.js. A second line means that it finished app.dinit() instead.
 */
export function blockedWorkerFaults(ran: Ran): readonly string[] {
  return failed([
    [
      ran.exitCode === undefined,
      `exit code ${String(ran.exitCode)}, expected the primary process to end by SIGKILL, without an exit code`,
    ],
    [
      ran.output === JSON.stringify({ workers: 1 }),
      `expected the output ${JSON.stringify({ workers: 1 })}`,
    ],
    [
      WORKER_KILLED_ITSELF.test(ran.errors),
      'expected the line that app.dinit() blocked the event loop of the worker, written before the kill',
    ],
  ]);
}

/**
 * A worker whose primary process is killed must stop its app all the same. The primary
 * process ends by SIGKILL, which leaves no exit code.
 */
export function primaryKilledFaults(ran: Ran): readonly string[] {
  return failed([
    [
      ran.exitCode === undefined,
      `exit code ${String(ran.exitCode)}, expected the primary process to end by SIGKILL, without an exit code`,
    ],
    [ran.output === BOTH_STOPPED, `expected the output ${BOTH_STOPPED}`],
  ]);
}

// What Daemonix writes to its error stream when the log function fails: once for the primary
// process, where the function throws, and once for the worker, where it returns a promise
// that fails.
const LOG_FAILURES = [
  'daemonix: the log function (config.log) failed: Error: the log of the primary process is broken',
  'daemonix: the log function (config.log) failed: Error: the log of the worker is broken',
];

function logFailureChecks(errors: string): readonly Check[] {
  return LOG_FAILURES.map(text => [
    errors.includes(text),
    `expected on the error stream: ${text}`,
  ]);
}

/**
 * A log function that fails must stop neither the primary process nor the worker, and each
 * failure must be on the error stream.
 */
export const logFailsFaults = exactWithErrors(
  { output: JSON.stringify({ workers: 1 }), exitCode: SUCCESS },
  logFailureChecks,
);

// Generous limits: no operating system gives a process a higher id, and a stack trace is the
// longest text a line holds.
const MAX_PROCESS_ID = 2 ** 32;
const MAX_MESSAGE_LENGTH = 10_000;
const MAX_STACK_LENGTH = 100_000;

// One line that Daemonix's own log function writes: that the line is from Daemonix, the
// level, the id of the process that logged it, the message, and the stack trace when the
// line carries one.
const logLineSchema = z
  .strictObject({
    source: z.literal('daemonix'),
    level: z.enum(['error', 'info', 'warning']),
    pid: z.int().min(1).max(MAX_PROCESS_ID),
    message: z.string().max(MAX_MESSAGE_LENGTH),
    stack: z.string().max(MAX_STACK_LENGTH).optional(),
  })
  .readonly();

type LogLine = z.infer<typeof logLineSchema>;

// Each line of an error stream that holds text, read as a line of Daemonix's own log.
function readLines(errors: string): readonly Read<LogLine>[] {
  return errors
    .split('\n')
    .filter(text => text !== '')
    .map(text => readJson(logLineSchema, text));
}

// The lines that are lines of Daemonix's own log. Any other line is left out.
function logLines(errors: string): readonly LogLine[] {
  return readLines(errors).flatMap(line =>
    line.status === 'ok' ? [line.value] : [],
  );
}

// What Daemonix writes in the run of own-log.js, as the level and the message of each line:
// only the line of the uncaught exception. Every other line it logs there is of level info.
const OWN_LOG = JSON.stringify([
  ['error', 'UNCAUGHT EXCEPTION: thrown by the test'],
]);

// The error stream of a run of own-log.js must be what Daemonix's own log function writes:
// one JSON object per line, only the lines of level error, and the stack trace inside the
// line of the uncaught exception.
function ownLogChecks(errors: string): readonly Check[] {
  const lines = logLines(errors);
  const written = JSON.stringify(lines.map(line => [line.level, line.message]));
  const uncaught = lines.find(line =>
    line.message.startsWith('UNCAUGHT EXCEPTION'),
  );
  const stack = uncaught?.stack ?? '';
  return [
    [
      readLines(errors).length === lines.length,
      'expected every line on the error stream to be one JSON object from Daemonix',
    ],
    [written === OWN_LOG, `expected only the lines ${OWN_LOG}`],
    [
      stack.startsWith('Error: thrown by the test\n    at '),
      'expected the stack trace inside the line of the uncaught exception',
    ],
  ];
}

/**
 * Without a log function Daemonix must log through its own, which writes only the lines of
 * level error. The line of the uncaught exception must be written before the primary process
 * exits with code 1.
 */
export const ownLogFaults = exactWithErrors(
  { output: JSON.stringify({ workers: 1 }), exitCode: FAILURE },
  ownLogChecks,
);

// What the primary process prints in the runs where the first worker must exit with code 1.
const WORKER_FAILED: Exact = {
  output: JSON.stringify({ workerExitCode: 1 }),
  exitCode: SUCCESS,
};

// What Daemonix logs in the run of contract-broken.js, where init() of the app calls
// done('0').
const CONTRACT_BROKEN =
  "daemonix contract broken: app.init() called done with '0'. done takes no argument or null for success, or an Error for failure.";

// The error stream of a run of contract-broken.js must hold the line of the broken contract:
// at level error, with the stack trace of the ContractError inside it.
function contractChecks(errors: string): readonly Check[] {
  const broken = logLines(errors).find(
    line => line.message === CONTRACT_BROKEN,
  );
  const stack = broken?.stack ?? '';
  return [
    [
      broken?.level === 'error',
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
  ];
}

/**
 * An app that breaks the contract must end its worker with exit code 1, and the line that
 * says how must be written before the worker exits. The primary process keeps running.
 */
export const contractFaults = exactWithErrors(WORKER_FAILED, contractChecks);

/**
 * What the primary process logs in a run of init-hangs.js, where init() of the app never
 * finishes and workers.initTimeout is 100. The id of the worker differs from run to run.
 */
export const INIT_TIMED_OUT_PATTERN =
  /^worker \d+ did not finish app\.init\(\) within 100ms, killing it\. If app\.init\(\) needs longer, raise workers\.initTimeout\.$/u;

// The error stream of a run of init-hangs.js must hold the line of the time limit, at level
// error.
function initTimeoutChecks(errors: string): readonly Check[] {
  const logged = logLines(errors).some(
    line => line.level === 'error' && INIT_TIMED_OUT_PATTERN.test(line.message),
  );
  return [
    [
      logged,
      `expected a line at level error with the message: ${String(INIT_TIMED_OUT_PATTERN)}`,
    ],
  ];
}

/**
 * An app whose init() never finishes, also one that blocks its event loop, must have its
 * worker killed with SIGKILL by the primary process when workers.initTimeout is up, and the
 * line that says so must be logged. The primary process keeps running.
 */
export const initTimeoutFaults = exactWithErrors(
  {
    output: JSON.stringify({ workerExitCode: null, workerSignal: 'SIGKILL' }),
    exitCode: SUCCESS,
  },
  initTimeoutChecks,
);

/**
 * What the primary process logs in a run of memory-grows.js when the old space of the worker
 * is projected to reach workers.memory.restartAtPercent, which is 50 there. The id of the
 * worker and the numbers differ from run to run.
 */
export const MEMORY_RESTART_PATTERN =
  /^worker \d+ old space is projected to reach \d+% of its limit \(\d+ of 64 MiB\) in 10 seconds, starting a worker to replace it$/u;

/** What the primary process logs when that worker has shut down. */
export const MEMORY_REPLACED_PATTERN =
  /^worker \d+ shutdown, replaced for its memory$/u;

// The error stream of a run of memory-grows.js must hold the line of the restart at level
// warning, and the line that the worker shut down at level info.
function memoryRestartChecks(errors: string): readonly Check[] {
  const lines = logLines(errors);
  return [
    [
      lines.some(
        line =>
          line.level === 'warning' && MEMORY_RESTART_PATTERN.test(line.message),
      ),
      `expected a line at level warning with the message: ${String(MEMORY_RESTART_PATTERN)}`,
    ],
    [
      lines.some(
        line =>
          line.level === 'info' && MEMORY_REPLACED_PATTERN.test(line.message),
      ),
      `expected a line at level info with the message: ${String(MEMORY_REPLACED_PATTERN)}`,
    ],
  ];
}

/**
 * A worker whose old space grows toward its limit must be replaced before it runs out: the
 * primary process starts a second worker, and once that one has finished app.init(), stops
 * the first with SIGTERM, so it exits with code 0.
 */
export const memoryGrowsFaults = exactWithErrors(
  {
    output: JSON.stringify({
      workersStarted: 2,
      workerExitCode: 0,
      workerSignal: null,
    }),
    exitCode: SUCCESS,
  },
  memoryRestartChecks,
);

// The lines of the app on the output, without the log lines that Kubernetes merges in: those
// start with their level, and every line of the app with {. The first line comes before the
// stop, and the lines of the workers after it, in any order, so they are sorted.
function appLines(output: string): readonly string[] {
  const [first = '', ...rest] = output
    .split('\n')
    .filter(line => line.startsWith('{'));
  return [first, ...rest.toSorted((one, other) => one.localeCompare(other))];
}

const STARTED = JSON.stringify({ dinit: 'started' });
const STOPPED = JSON.stringify({ stopped: 'worker' });
const TWO_WORKERS = JSON.stringify({ workers: 2 });

// Exit code 128 plus the number of SIGKILL, as Docker and Kubernetes report a container that
// SIGKILL ended.
const KILLED_BY_RUNTIME = 137;

function linesCheck(ran: Ran, wanted: readonly string[], fault: string): Check {
  return [appLines(ran.output).join('\n') === wanted.join('\n'), fault];
}

/**
 * The runtime stops the app with SIGTERM to the primary process, and app.dinit() finishes
 * within its grace period: every worker must stop its app, and the primary process must
 * exit with code 0.
 */
export function stopFinishedFaults(ran: Ran): readonly string[] {
  return failed([
    exitCheck(ran, SUCCESS),
    linesCheck(
      ran,
      [TWO_WORKERS, STARTED, STARTED, STOPPED, STOPPED],
      `expected the lines ${TWO_WORKERS}, ${STARTED} twice and ${STOPPED} twice, in any order after the first`,
    ),
  ]);
}

/**
 * The runtime stops the app, and app.dinit() never finishes: the runtime must kill it at the
 * end of its grace period, after app.dinit() started in every worker.
 */
export function stopCutOffFaults(ran: Ran): readonly string[] {
  return failed([
    exitCheck(ran, KILLED_BY_RUNTIME),
    linesCheck(
      ran,
      [TWO_WORKERS, STARTED, STARTED],
      `expected the lines ${TWO_WORKERS} and ${STARTED} twice`,
    ),
  ]);
}

// What a run of budget.js measured: see that file.
const MAX_MS = 600_000;
const budgetReportSchema = z.strictObject({
  readyMs: z.number().min(0).max(MAX_MS),
  rssMiB: z.number().min(0).max(MAX_MIB),
  idleCpuPercent: z
    .number()
    .min(0)
    .max(MAX_CPUS * 100),
  restartMs: z.number().min(0).max(MAX_MS),
  stopMs: z.number().min(0).max(MAX_MS),
});

type BudgetReport = z.output<typeof budgetReportSchema>;

/**
 * The most Daemonix may cost. Measured on a 16-core Apple silicon Mac: readyMs 59 to 60,
 * rssMiB 70, idleCpuPercent 0 to 0.1, restartMs 1002, stopMs 6 to 7. Shared runners are
 * slower and vary from run to run, so each budget is far above that: about 30 times for
 * readyMs, 3 times for rssMiB, 20 times for idleCpuPercent, 500 ms above
 * workers.restartTimeout for restartMs, and about 140 times for stopMs.
 */
export const BUDGETS: Readonly<BudgetReport> = {
  readyMs: 2000,
  rssMiB: 200,
  idleCpuPercent: 2,
  restartMs: 1500,
  stopMs: 1000,
};

// The numbers of a budget, in the order of the faults.
const BUDGET_NAMES = budgetReportSchema.keyof().options;

// The default of workers.restartTimeout. A timer of Node.js can fire up to 1 ms early.
const RESTART_TIMEOUT_MS = 1000;
const TIMER_ROUNDING_MS = 1;

function budgetChecks(report: BudgetReport): readonly Check[] {
  return [
    ...BUDGET_NAMES.map((name): Check => [
      report[name] <= BUDGETS[name],
      `${name} is ${String(report[name])}, above its budget of ${String(BUDGETS[name])}`,
    ]),
    [
      report.restartMs >= RESTART_TIMEOUT_MS - TIMER_ROUNDING_MS,
      `restartMs is ${String(report.restartMs)}, below workers.restartTimeout of ${String(RESTART_TIMEOUT_MS)}`,
    ],
  ];
}

/** Each number budget.js measured must be within its budget, and the run must exit with 0. */
export function budgetFaults(ran: Ran): readonly string[] {
  const report = readJson(budgetReportSchema, ran.output);
  if (report.status === 'invalid') {
    return failed([
      exitCheck(ran, SUCCESS),
      [false, `expected the numbers on the output: ${report.problem}`],
    ]);
  }
  return failed([exitCheck(ran, SUCCESS), ...budgetChecks(report.value)]);
}

/** The numbers of a run of budget.js and their budgets, as a table in Markdown. */
export function budgetSummary(output: string): string {
  const report = readJson(budgetReportSchema, output);
  if (report.status === 'invalid') {
    return `No numbers: the output is not the numbers of budget.js: ${report.problem}\n`;
  }
  const rows = BUDGET_NAMES.map(
    name =>
      `| ${name} | ${String(report.value[name])} | ${String(BUDGETS[name])} |`,
  );
  return [
    '| Measure | Measured | Budget |',
    '| --- | ---: | ---: |',
    ...rows,
    '',
  ].join('\n');
}
