import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  appFaults,
  contractFaults,
  INIT_TIMED_OUT_PATTERN,
  initTimeoutFaults,
  loadedFaults,
  logFailsFaults,
  MEMORY_REPLACED_PATTERN,
  MEMORY_RESTART_PATTERN,
  memoryGrowsFaults,
  ownLogFaults,
  startFailsFaults,
  stopCutOffFaults,
  stopFinishedFaults,
  blockedWorkerFaults,
  budgetFaults,
  budgetSummary,
  primaryKilledFaults,
  siteExampleFaults,
  stuckWorkerFaults,
  uncaughtFaults,
  waitFaults,
  workerSignalsFaults,
  type Ran,
} from './checks.mts';

interface Report {
  readonly workers: number;
  readonly source: string;
  readonly memoryMiB: number;
  readonly heapMiB: readonly number[];
  readonly oldSpaceMiB: readonly number[];
  readonly primaryHeapMiB: number;
}

// What app.js printed on a machine with 16 CPUs and 128 GiB of memory.
const REPORT: Report = {
  workers: 16,
  source: 'availableParallelism',
  memoryMiB: 131072,
  heapMiB: [4192],
  oldSpaceMiB: [4192],
  primaryHeapMiB: 4192,
};

// Two workers ran the app, and each one stopped it.
const BOTH_STOPPED = [
  '{"workers":2}',
  '{"stopped":"worker"}',
  '{"stopped":"worker"}',
].join('\n');

function ran(output: string, errors = ''): Ran {
  return { exitCode: 0, output, errors };
}

// A run of app.js that printed REPORT with the given changes. A test that changes the heap
// limit of the workers is about that limit, so the primary process has it too, and without
// --max-old-space-size so does the old space, unless the test says otherwise.
function reported(changes: Partial<Report>): Ran {
  const primaryHeapMiB = changes.heapMiB?.[0] ?? REPORT.primaryHeapMiB;
  const oldSpaceMiB = [primaryHeapMiB];
  return ran(
    JSON.stringify({ ...REPORT, primaryHeapMiB, oldSpaceMiB, ...changes }),
  );
}

function line(fields: Readonly<Record<string, number | string>>): string {
  return JSON.stringify({ source: 'daemonix', ...fields });
}

describe('a run of app.js', () => {
  it('has no fault when the workers, the source and the heap limit are as wanted', () => {
    assert.deepEqual(appFaults({ runnable: 16 })(reported({})), []);
  });

  it('must start at least 2 workers', () => {
    assert.deepEqual(appFaults({ runnable: 1 })(reported({ workers: 1 })), [
      'expected 2 workers',
    ]);
  });

  it('must start a worker for each CPU of the CPU limit, rounded up, and name the limit', () => {
    assert.deepEqual(appFaults({ runnable: 16, cpuLimit: 2.5 })(reported({})), [
      'expected 3 workers',
      'expected source cgroup quota',
    ]);
  });

  it('must see the memory limit when the run sets one', () => {
    assert.deepEqual(
      appFaults({ runnable: 16, memoryMiB: 1024 })(
        reported({ memoryMiB: 2048, heapMiB: [1040] }),
      ),
      ['expected to see 1024 MiB of memory'],
    );
  });

  it('must give every worker the heap limit of the primary process', () => {
    assert.deepEqual(
      appFaults({ runnable: 16 })(reported({ primaryHeapMiB: 4096 })),
      [
        'expected every worker to have the heap limit of the primary process, 4096 MiB',
      ],
    );
  });

  it('may have a heap limit from half of the memory to 15 percent above that', () => {
    const faults = appFaults({ runnable: 16 });

    assert.deepEqual(faults(reported({ memoryMiB: 1024, heapMiB: [512] })), []);
    assert.deepEqual(faults(reported({ memoryMiB: 1024, heapMiB: [588] })), []);
    assert.deepEqual(faults(reported({ memoryMiB: 1024, heapMiB: [511] })), [
      'expected a heap limit from 512 to 588 MiB',
    ]);
    assert.deepEqual(faults(reported({ memoryMiB: 1024, heapMiB: [589] })), [
      'expected a heap limit from 512 to 588 MiB',
    ]);
  });

  it('may have a heap limit of at most 2 GiB below 15 GiB of memory', () => {
    assert.deepEqual(
      appFaults({ runnable: 16 })(
        reported({ memoryMiB: 15359, heapMiB: [3000] }),
      ),
      ['expected a heap limit from 2048 to 2355 MiB'],
    );
  });

  it('may have a heap limit of at most 4 GiB from 15 GiB of memory', () => {
    assert.deepEqual(
      appFaults({ runnable: 16 })(
        reported({ memoryMiB: 15360, heapMiB: [3000] }),
      ),
      ['expected a heap limit from 4096 to 4710 MiB'],
    );
  });

  it('must see at least the memory a run asks for, when the machine may have less than the limit', () => {
    const faults = appFaults({ runnable: 16, leastMemoryMiB: 15360 });

    assert.deepEqual(
      faults(reported({ memoryMiB: 15990, heapMiB: [4144] })),
      [],
    );
    assert.deepEqual(faults(reported({ memoryMiB: 15000, heapMiB: [2096] })), [
      'expected to see at least 15360 MiB of memory',
    ]);
  });

  it('must have the heap limit that --max-old-space-size sets', () => {
    assert.deepEqual(
      appFaults({ runnable: 16, heapOption: 768 })(
        reported({ memoryMiB: 2048, heapMiB: [1040], oldSpaceMiB: [768] }),
      ),
      ['expected a heap limit from 768 to 883 MiB'],
    );
  });

  it('must have the old space limit that --max-old-space-size sets', () => {
    const faults = appFaults({ runnable: 16, heapOption: 768 });

    assert.deepEqual(
      faults(reported({ memoryMiB: 2048, heapMiB: [816], oldSpaceMiB: [768] })),
      [],
    );
    assert.deepEqual(faults(reported({ memoryMiB: 2048, heapMiB: [816] })), [
      'expected every worker to have an old space limit of 768 MiB',
    ]);
  });

  it('must have the heap limit as the old space limit without --max-old-space-size', () => {
    assert.deepEqual(
      appFaults({ runnable: 16 })(reported({ oldSpaceMiB: [4096] })),
      ['expected every worker to have an old space limit of 4192 MiB'],
    );
  });

  it('must have one heap limit for all workers', () => {
    assert.deepEqual(
      appFaults({ runnable: 16 })(reported({ heapMiB: [4192, 4200] })),
      [
        'expected one heap limit for all workers',
        'expected every worker to have the heap limit of the primary process, 4192 MiB',
      ],
    );
  });

  it('must exit with code 0', () => {
    assert.deepEqual(
      appFaults({ runnable: 16 })({ ...reported({}), exitCode: 1 }),
      ['exit code 1, expected exit code 0'],
    );
  });

  it('must have an exit code', () => {
    assert.deepEqual(
      appFaults({ runnable: 16 })({
        output: JSON.stringify(REPORT),
        errors: '',
      }),
      ['no exit code, expected exit code 0'],
    );
  });

  it('must print JSON', () => {
    assert.deepEqual(appFaults({ runnable: 16 })(ran('')), [
      'expected the report of app.js on the output: it is not JSON',
    ]);
  });

  it('must print the report of app.js and nothing else', () => {
    assert.deepEqual(
      appFaults({ runnable: 16 })(
        ran(JSON.stringify({ ...REPORT, workers: '16', extra: 1 })),
      ),
      [
        'expected the report of app.js on the output: ' +
          'workers: Invalid input: expected number, received string; ' +
          'Unrecognized key: "extra"',
      ],
    );
  });
});

// Workers 1 and 2 stopped their app and exited with code 0: neither SIGINT nor SIGHUP ended
// them. Each next worker started no sooner than workers.restartTimeout after the exit.
const WORKER_SIGNALS =
  '{"exits":[{"worker":1,"code":0,"signal":null},{"worker":2,"code":0,"signal":null}],"waitedRestartTimeout":[true,true],"workers":3}';

const LOADED =
  '{"daemonixIsAClass":true,"defaultIsDaemonix":true,"processTypes":{"PRIMARY":0,"WORKER":1}}';

// The example of the website answered Hello with two workers, and stopped with exit code 0.
const SITE_EXAMPLE = '{"answer":"Hello","workers":2}';

describe('a run that must print one fixed line', () => {
  it('has no fault when it printed that line and exited with the wanted code', () => {
    assert.deepEqual(loadedFaults(ran(LOADED)), []);
    assert.deepEqual(
      waitFaults(ran('{"reported":["stop","waitForShutdown"],"exit":0}')),
      [],
    );
    assert.deepEqual(
      startFailsFaults(ran('{"failedStarts":2,"workers":1}')),
      [],
    );
    assert.deepEqual(uncaughtFaults({ ...ran(BOTH_STOPPED), exitCode: 1 }), []);
    assert.deepEqual(workerSignalsFaults(ran(WORKER_SIGNALS)), []);
    assert.deepEqual(siteExampleFaults(ran(SITE_EXAMPLE)), []);
  });

  it('must print exactly that line', () => {
    assert.deepEqual(
      uncaughtFaults({
        ...ran('{"workers":2}\n{"stopped":"worker"}'),
        exitCode: 1,
      }),
      [`expected the output ${BOTH_STOPPED}`],
    );
    assert.deepEqual(loadedFaults(ran('')), [`expected the output ${LOADED}`]);
    assert.deepEqual(siteExampleFaults(ran('{"answer":"Hello","workers":1}')), [
      `expected the output ${SITE_EXAMPLE}`,
    ]);
    assert.deepEqual(
      workerSignalsFaults(
        ran(
          WORKER_SIGNALS.replace(
            '"code":0,"signal":null}]',
            '"code":null,"signal":"SIGHUP"}]',
          ),
        ),
      ),
      [`expected the output ${WORKER_SIGNALS}`],
    );
  });

  it('must exit with the wanted code', () => {
    assert.deepEqual(uncaughtFaults(ran(BOTH_STOPPED)), [
      'exit code 0, expected exit code 1',
    ]);
  });
});

describe('the run whose primary process is killed', () => {
  const killed = { output: BOTH_STOPPED, errors: '' };

  it('has no fault when both workers stopped their app and the signal ended the primary process', () => {
    assert.deepEqual(primaryKilledFaults(killed), []);
  });

  it('must show that both workers stopped their app', () => {
    assert.deepEqual(
      primaryKilledFaults({ ...killed, output: '{"workers":2}' }),
      [`expected the output ${BOTH_STOPPED}`],
    );
  });

  it('must end the primary process by the signal, without an exit code', () => {
    assert.deepEqual(primaryKilledFaults({ ...killed, exitCode: 0 }), [
      'exit code 0, expected the primary process to end by SIGKILL, without an exit code',
    ]);
  });
});

const PRIMARY_LOG_FAILED =
  'daemonix: the log function (config.log) failed: Error: the log of the primary process is broken';
const WORKER_LOG_FAILED =
  'daemonix: the log function (config.log) failed: Error: the log of the worker is broken';

describe('the run with a log function that fails', () => {
  it('has no fault when each failure is on the error stream', () => {
    const errors = `${PRIMARY_LOG_FAILED}\n    at log\n${WORKER_LOG_FAILED}\n`;

    assert.deepEqual(logFailsFaults(ran('{"workers":1}', errors)), []);
  });

  it('must have the failure of each process on the error stream', () => {
    assert.deepEqual(logFailsFaults(ran('{"workers":1}', PRIMARY_LOG_FAILED)), [
      `expected on the error stream: ${WORKER_LOG_FAILED}`,
    ]);
    assert.deepEqual(logFailsFaults(ran('{"workers":2}', '')), [
      'expected the output {"workers":1}',
      `expected on the error stream: ${PRIMARY_LOG_FAILED}`,
      `expected on the error stream: ${WORKER_LOG_FAILED}`,
    ]);
  });
});

// What Daemonix wrote in a run of own-log.js: the line of the uncaught exception in the
// primary process, which has the id 100. The lines of level info are not written.
const UNCAUGHT_LINE = line({
  level: 'error',
  pid: 100,
  message: 'UNCAUGHT EXCEPTION: thrown by the test',
  stack:
    'Error: thrown by the test\n    at Immediate.<anonymous> (own-log.js:37:13)',
});

const WANTED_LINES =
  'expected only the lines [["error","UNCAUGHT EXCEPTION: thrown by the test"]]';
const WANTED_STACK =
  'expected the stack trace inside the line of the uncaught exception';

function ownLogRun(lines: readonly string[]): Ran {
  return { exitCode: 1, output: '{"workers":1}', errors: lines.join('\n') };
}

describe('the run without a log function', () => {
  it('has no fault when only the line of the uncaught exception is written, as a JSON line', () => {
    assert.deepEqual(ownLogFaults(ownLogRun([UNCAUGHT_LINE, ''])), []);
  });

  it('must exit with code 1 after it printed its line', () => {
    assert.deepEqual(
      ownLogFaults({ ...ownLogRun([UNCAUGHT_LINE]), exitCode: 0 }),
      ['exit code 0, expected exit code 1'],
    );
  });

  it('must have nothing but JSON lines of Daemonix on the error stream', () => {
    const wanted = [
      'expected every line on the error stream to be one JSON object from Daemonix',
    ];
    const other = JSON.stringify({
      source: 'other',
      level: 'error',
      pid: 300,
      message: '',
    });

    assert.deepEqual(
      ownLogFaults(ownLogRun([UNCAUGHT_LINE, 'a text'])),
      wanted,
    );
    assert.deepEqual(ownLogFaults(ownLogRun([UNCAUGHT_LINE, other])), wanted);
  });

  it('must write no line of level info or warning', () => {
    for (const level of ['info', 'warning']) {
      const started = line({ level, pid: 100, message: 'primary started' });

      assert.deepEqual(ownLogFaults(ownLogRun([started, UNCAUGHT_LINE])), [
        WANTED_LINES,
      ]);
    }
  });

  it('must have the line of the uncaught exception, with its stack trace', () => {
    assert.deepEqual(ownLogFaults(ownLogRun([])), [WANTED_LINES, WANTED_STACK]);
    assert.deepEqual(
      ownLogFaults(
        ownLogRun([
          line({
            level: 'error',
            pid: 100,
            message: 'UNCAUGHT EXCEPTION: thrown by the test',
          }),
        ]),
      ),
      [WANTED_STACK],
    );
  });
});

const CONTRACT_BROKEN =
  "daemonix contract broken: app.init() called done with '0'. done takes no argument or null for success, or an Error for failure.";

function contractRun(stack: string): Ran {
  const errors = [
    line({ level: 'info', pid: 100, message: 'primary started' }),
    'a text that is not from Daemonix',
    line({ level: 'error', pid: 200, message: CONTRACT_BROKEN, stack }),
    line({
      level: 'warning',
      pid: 100,
      message: 'worker 200 exited unexpectedly',
    }),
  ];
  return ran('{"workerExitCode":1}', errors.join('\n'));
}

describe('the run of an app that breaks the contract', () => {
  it('has no fault when the line of the broken contract leads to the app', () => {
    const stack = `ContractError: ${CONTRACT_BROKEN}\n    at App.init (/test/real/contract-broken.js:27:5)`;

    assert.deepEqual(contractFaults(contractRun(stack)), []);
  });

  it('must have the stack trace of a ContractError that leads to the app', () => {
    assert.deepEqual(
      contractFaults(
        contractRun(`ContractError: ${CONTRACT_BROKEN}\n    at other.js:1:1`),
      ),
      ['expected the stack trace to lead to the app that called done'],
    );
    assert.deepEqual(
      contractFaults(contractRun('Error: other\n    at contract-broken.js')),
      ['expected the stack trace of a ContractError inside that line'],
    );
  });

  it('must have the line of the broken contract at level error', () => {
    assert.deepEqual(contractFaults(ran('{"workerExitCode":0}', '')), [
      'expected the output {"workerExitCode":1}',
      `expected a line at level error with the message: ${CONTRACT_BROKEN}`,
      'expected the stack trace of a ContractError inside that line',
      'expected the stack trace to lead to the app that called done',
    ]);
  });
});

const INIT_TIMED_OUT =
  'worker 200 did not finish app.init() within 100ms, killing it. If app.init() needs longer, raise workers.initTimeout.';
const KILLED = '{"workerExitCode":null,"workerSignal":"SIGKILL"}';

describe('the run of an app whose init() never finishes', () => {
  it('has no fault when the worker was killed and the line of the time limit is logged at level error', () => {
    const errors = line({ level: 'error', pid: 100, message: INIT_TIMED_OUT });

    assert.deepEqual(initTimeoutFaults(ran(KILLED, errors)), []);
  });

  it('must have the line of the time limit at level error', () => {
    const errors = line({ level: 'info', pid: 100, message: INIT_TIMED_OUT });

    assert.deepEqual(initTimeoutFaults(ran(KILLED, errors)), [
      `expected a line at level error with the message: ${String(INIT_TIMED_OUT_PATTERN)}`,
    ]);
  });

  it('must have the worker killed with SIGKILL', () => {
    const errors = line({ level: 'error', pid: 100, message: INIT_TIMED_OUT });

    assert.deepEqual(
      initTimeoutFaults(
        ran('{"workerExitCode":1,"workerSignal":null}', errors),
      ),
      [`expected the output ${KILLED}`],
    );
  });
});

const MEMORY_RESTART =
  'worker 200 old space is projected to reach 58% of its limit (37 of 64 MiB) in 10 seconds, starting a worker to replace it';
const MEMORY_REPLACED = 'worker 200 shutdown, replaced for its memory';
const REPLACED = '{"workersStarted":2,"workerExitCode":0,"workerSignal":null}';

// The error stream of a run of memory-grows.js with the given levels of its two lines.
function memoryLog(restartLevel: string, replacedLevel: string): string {
  return [
    line({ level: restartLevel, pid: 100, message: MEMORY_RESTART }),
    line({ level: replacedLevel, pid: 100, message: MEMORY_REPLACED }),
  ].join('\n');
}

describe('the run of an app whose old space grows', () => {
  it('has no fault when the worker was replaced and then shut down', () => {
    assert.deepEqual(
      memoryGrowsFaults(ran(REPLACED, memoryLog('warning', 'info'))),
      [],
    );
  });

  it('must have the line of the restart at level warning', () => {
    assert.deepEqual(
      memoryGrowsFaults(ran(REPLACED, memoryLog('error', 'info'))),
      [
        `expected a line at level warning with the message: ${String(MEMORY_RESTART_PATTERN)}`,
      ],
    );
  });

  it('must have the line that the worker shut down, at level info', () => {
    assert.deepEqual(
      memoryGrowsFaults(ran(REPLACED, memoryLog('warning', 'warning'))),
      [
        `expected a line at level info with the message: ${String(MEMORY_REPLACED_PATTERN)}`,
      ],
    );
  });

  it('must have the worker exit with code 0 after a replacement started', () => {
    const killed =
      '{"workersStarted":1,"workerExitCode":null,"workerSignal":"SIGKILL"}';

    assert.deepEqual(
      memoryGrowsFaults(ran(killed, memoryLog('warning', 'info'))),
      [`expected the output ${REPLACED}`],
    );
  });
});

const PRIMARY_KILLED_WORKER = 'info signaled worker 4243 with SIGKILL';
const WATCHDOG_LINE =
  'daemonix: app.dinit() blocked the event loop of worker 4243 past workers.shutdownTimeout (1000ms), killing it';

describe('the run whose worker does not finish app.dinit() after an uncaught exception', () => {
  const stuck = {
    exitCode: 1,
    output: '{"workers":1}',
    errors: `${PRIMARY_KILLED_WORKER}\n`,
  };

  it('has no fault when the primary process killed the worker before it could finish, and exited with code 1', () => {
    assert.deepEqual(stuckWorkerFaults(stuck), []);
  });

  it('must kill the worker before it finishes app.dinit()', () => {
    assert.deepEqual(
      stuckWorkerFaults({
        ...stuck,
        output: '{"workers":1}\n{"stopped":"worker"}',
      }),
      ['expected the output {"workers":1}'],
    );
  });

  it('must exit with code 1', () => {
    assert.deepEqual(stuckWorkerFaults({ ...stuck, exitCode: 0 }), [
      'exit code 0, expected exit code 1',
    ]);
  });

  it('must have the primary process kill the worker, not the worker itself', () => {
    assert.deepEqual(
      stuckWorkerFaults({ ...stuck, errors: `${WATCHDOG_LINE}\n` }),
      [
        'expected the primary process to log that it signaled the worker with SIGKILL',
      ],
    );
  });
});

describe('the run whose worker blocks in app.dinit() after its primary process is killed', () => {
  const blocked = { output: '{"workers":1}', errors: `${WATCHDOG_LINE}\n` };

  it('has no fault when the worker was killed from outside Node.js before it could finish', () => {
    assert.deepEqual(blockedWorkerFaults(blocked), []);
  });

  it('must kill the worker before it finishes app.dinit()', () => {
    assert.deepEqual(
      blockedWorkerFaults({
        ...blocked,
        output: '{"workers":1}\n{"stopped":"worker"}',
      }),
      ['expected the output {"workers":1}'],
    );
  });

  it('must end the primary process by the signal, without an exit code', () => {
    assert.deepEqual(blockedWorkerFaults({ ...blocked, exitCode: 0 }), [
      'exit code 0, expected the primary process to end by SIGKILL, without an exit code',
    ]);
  });

  it('must have the worker write why it kills itself', () => {
    assert.deepEqual(blockedWorkerFaults({ ...blocked, errors: '' }), [
      'expected the line that app.dinit() blocked the event loop of the worker, written before the kill',
    ]);
  });
});

describe('an app that the runtime stops', () => {
  const finished: Ran = {
    exitCode: 0,
    // The lines of the workers come in any order. Kubernetes merges the log lines in.
    output: [
      '{"workers":2}',
      'info primary stopping',
      '{"dinit":"started"}',
      '{"dinit":"started"}',
      '{"stopped":"worker"}',
      '{"stopped":"worker"}',
    ].join('\n'),
    errors: '',
  };

  it('passes when every worker stopped its app and the primary process exited with code 0', () => {
    assert.deepEqual(stopFinishedFaults(finished), []);
  });

  it('passes with the lines of the workers in another order', () => {
    const output = [
      '{"workers":2}',
      '{"dinit":"started"}',
      '{"stopped":"worker"}',
      '{"dinit":"started"}',
      '{"stopped":"worker"}',
    ].join('\n');
    assert.deepEqual(stopFinishedFaults({ ...finished, output }), []);
  });

  it('must show that every worker finished app.dinit()', () => {
    const output = '{"workers":2}\n{"dinit":"started"}\n{"dinit":"started"}';
    assert.deepEqual(stopFinishedFaults({ ...finished, output }), [
      'expected the lines {"workers":2}, {"dinit":"started"} twice and {"stopped":"worker"} twice, in any order after the first',
    ]);
  });

  it('must end the primary process with exit code 0', () => {
    assert.deepEqual(stopFinishedFaults({ ...finished, exitCode: 137 }), [
      'exit code 137, expected exit code 0',
    ]);
  });

  const cutOff: Ran = {
    exitCode: 137,
    output: '{"workers":2}\n{"dinit":"started"}\n{"dinit":"started"}',
    errors: '',
  };

  it('passes when the runtime kills an app.dinit() that does not finish, at the end of its grace period', () => {
    assert.deepEqual(stopCutOffFaults(cutOff), []);
  });

  it('must show that app.dinit() started in every worker, and finished in none', () => {
    const output = `${cutOff.output}\n{"stopped":"worker"}`;
    assert.deepEqual(stopCutOffFaults({ ...cutOff, output }), [
      'expected the lines {"workers":2} and {"dinit":"started"} twice',
    ]);
  });

  it('must end by SIGKILL of the runtime, which it reports as exit code 137', () => {
    assert.deepEqual(stopCutOffFaults({ ...cutOff, exitCode: 0 }), [
      'exit code 0, expected exit code 137',
    ]);
  });
});

const WITHIN = {
  readyMs: 60,
  rssMiB: 70,
  idleCpuPercent: 0.1,
  restartMs: 1002,
  stopMs: 7,
};

function measured(changes: Readonly<Record<string, number>>): Ran {
  return ran(JSON.stringify({ ...WITHIN, ...changes }));
}

describe('the run that measures what Daemonix costs', () => {
  it('has no fault when every number is within its budget', () => {
    assert.deepEqual(budgetFaults(measured({})), []);
  });

  it('names each number above its budget', () => {
    assert.deepEqual(
      budgetFaults(
        measured({
          readyMs: 2001,
          rssMiB: 201,
          idleCpuPercent: 2.1,
          restartMs: 1501,
          stopMs: 1001,
        }),
      ),
      [
        'readyMs is 2001, above its budget of 2000',
        'rssMiB is 201, above its budget of 200',
        'idleCpuPercent is 2.1, above its budget of 2',
        'restartMs is 1501, above its budget of 1500',
        'stopMs is 1001, above its budget of 1000',
      ],
    );
  });

  it('wants the restart no sooner than workers.restartTimeout', () => {
    assert.deepEqual(budgetFaults(measured({ restartMs: 998 })), [
      'restartMs is 998, below workers.restartTimeout of 1000',
    ]);
  });

  it('wants the numbers and exit code 0', () => {
    assert.deepEqual(budgetFaults(ran('')), [
      'expected the numbers on the output: it is not JSON',
    ]);
    assert.deepEqual(budgetFaults({ ...measured({}), exitCode: 2 }), [
      'exit code 2, expected exit code 0',
    ]);
  });
});

describe('the summary of the run that measures what Daemonix costs', () => {
  it('is a table of each number and its budget', () => {
    assert.equal(
      budgetSummary(JSON.stringify(WITHIN)),
      [
        '| Measure | Measured | Budget |',
        '| --- | ---: | ---: |',
        '| readyMs | 60 | 2000 |',
        '| rssMiB | 70 | 200 |',
        '| idleCpuPercent | 0.1 | 2 |',
        '| restartMs | 1002 | 1500 |',
        '| stopMs | 7 | 1000 |',
        '',
      ].join('\n'),
    );
  });

  it('says that the numbers are missing when the output holds none', () => {
    assert.equal(
      budgetSummary(''),
      'No numbers: the output is not the numbers of budget.js: it is not JSON\n',
    );
  });
});
