// What Daemonix itself may cost, and how a run of budget.js is judged against that.

import { z } from 'zod';
import {
  type Check,
  exitCheck,
  failed,
  MAX_CPUS,
  MAX_MIB,
  type Ran,
  readJson,
  SUCCESS,
} from './checks.mts';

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
 * workers.restartTimeout for restartMs, and about 140 times for stopMs. A run that was only
 * slow is made again: see attempts.mts.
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

/**
 * True when a run of budget.js was slow and nothing else: it ended as it should, its memory is
 * within its budget, and no worker came back too early.
 */
export function budgetOnlySlow(ran: Ran): boolean {
  const report = readJson(budgetReportSchema, ran.output);
  return (
    report.status === 'ok' &&
    ran.exitCode === SUCCESS &&
    report.value.rssMiB <= BUDGETS.rssMiB &&
    report.value.restartMs >= RESTART_TIMEOUT_MS - TIMER_ROUNDING_MS
  );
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
