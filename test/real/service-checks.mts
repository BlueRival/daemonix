// What a service run must show. See service-runs.mts for the runs.

import {
  appFaults,
  exitCheck,
  failed,
  SUCCESS,
  type Check,
  type Limits,
  type Ran,
} from './checks.mts';

/**
 * The events of a service run, in order, as services/scenario.sh notes them without their
 * process ids: each step, what the app did, and the status the service manager gave after
 * it. A crash of the primary process stops its workers, like any uncaught exception.
 */
export const SERVICE_EVENTS: readonly string[] = [
  'step start',
  'primary',
  'init',
  'init',
  'status started',
  'step stop',
  'dinit',
  'dinit',
  'exit 0',
  'status stopped',
  'step start',
  'primary',
  'init',
  'init',
  'status started',
  'step restart',
  'dinit',
  'dinit',
  'exit 0',
  'primary',
  'init',
  'init',
  'status started',
  'step crash',
  'dinit',
  'dinit',
  'exit 1',
  'primary',
  'init',
  'init',
  'status started',
  'step stop',
  'dinit',
  'dinit',
  'exit 0',
  'status stopped',
];

// The events that carry the id of the process that noted them.
const PROCESS_ID = /^(?<event>primary|init|dinit) (?<pid>\d+)$/u;

function eventChecks(lines: readonly string[]): readonly Check[] {
  const events = lines.map(line => line.replace(PROCESS_ID, '$<event>'));
  const differs = SERVICE_EVENTS.findIndex(
    (event, index) => events[index] !== event,
  );
  const extra = events.length > SERVICE_EVENTS.length;
  const index = differs < 0 ? SERVICE_EVENTS.length : differs;
  return [
    [
      differs < 0 && !extra,
      `expected "${SERVICE_EVENTS[index] ?? 'nothing'}" as event ${String(index + 1)}, saw "${events[index] ?? 'nothing'}"`,
    ],
  ];
}

function primaryChecks(lines: readonly string[]): readonly Check[] {
  const primaries = lines
    .filter(line => line.startsWith('primary '))
    .map(line => PROCESS_ID.exec(line)?.groups?.['pid'] ?? '');
  const twice = primaries.find(
    (pid, index) => primaries.indexOf(pid) !== index,
  );
  return [
    [
      twice === undefined,
      `expected a new primary process each time, saw process ${twice ?? ''} twice`,
    ],
  ];
}

/** A service run must note every event of SERVICE_EVENTS in order, and exit with 0. */
export function serviceFaults(ran: Ran): readonly string[] {
  const lines = ran.output.split('\n').filter(line => line !== '');
  return failed([
    exitCheck(ran, SUCCESS),
    ...eventChecks(lines),
    ...primaryChecks(lines),
  ]);
}

/** One set of limits of a service unit, and what it decides for app.js. */
export interface LimitCase {
  /** Properties of the [Service] section, separated by spaces. */
  readonly properties: string;
  readonly limits: Limits;
}

// One line of limits.sh: the limits, the exit code of the service, the report of app.js.
function readLine(line: string): readonly [string, Ran] {
  const [properties = '', code = '', output = ''] = line.split('\t');
  return [properties, { exitCode: Number(code), output, errors: '' }];
}

/**
 * A limits run: each case must have a report of app.js that fits its limits, and the run must
 * exit with 0.
 */
export function serviceLimitsFaults(
  cases: readonly LimitCase[],
): (ran: Ran) => readonly string[] {
  return ran => {
    const reports = new Map(
      ran.output
        .split('\n')
        .filter(line => line !== '')
        .map(readLine),
    );
    return [
      ...failed([exitCheck(ran, SUCCESS)]),
      ...cases.flatMap(({ properties, limits }) => {
        const report = reports.get(properties);
        return report === undefined
          ? [`${properties}: no report`]
          : appFaults(limits)(report).map(fault => `${properties}: ${fault}`);
      }),
    ];
  };
}
