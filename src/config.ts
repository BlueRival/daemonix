// The config a caller passes to Daemonix: its checks, its defaults and its types.

import {
  isFunction,
  isObject,
  isWholeNumber,
  Problems,
  Settings,
  type Given,
  type Range,
  type Unchecked,
} from './validate';

// More workers than this in one cluster is taken as a mistake. 'auto' is not held to it.
const COUNT: Range = { min: 1, max: 4096 };

// The longest delay a Node.js timer holds. Above it, Node.js sets the delay to 1 ms.
const MAX_TIMEOUT_MS = 2_147_483_647;

// How long app.init() may take. 0 is refused: in other tools 0 often stands for no limit,
// and here it would end every worker before it has started.
const INIT_TIMEOUT = { min: 1, max: MAX_TIMEOUT_MS, fallback: 30_000 };
const RESTART_TIMEOUT = { min: 0, max: MAX_TIMEOUT_MS, fallback: 1000 };
const SHUTDOWN_TIMEOUT = { min: 0, max: MAX_TIMEOUT_MS, fallback: 30_000 };

const RESTART_AT_PERCENT = { min: 1, max: 100, fallback: 90 };
const KILL_AT_PERCENT = { min: 1, max: 100, fallback: 95 };

/** Receives every line Daemonix logs. */
export type LogCallback = (
  level: 'error' | 'info' | 'warning',
  message: string,
  /** What a line carries besides its message: a stack trace, or the id of a process. */
  meta?: string | { readonly pid: number },
) => void;

/**
 * When the primary process replaces a worker for its memory. Each is a percent of the heap
 * limit of the worker, compared with where its heap is projected to be 10 seconds ahead.
 */
export interface MemoryLimits {
  /**
   * In two readings in a row: a new worker starts, and once its app.init() has finished,
   * this one gets SIGTERM and runs app.dinit().
   */
  readonly restartAtPercent: number;
  /** In one reading: the worker gets SIGKILL, before it runs out of memory on its own. */
  readonly killAtPercent: number;
}

interface ParsedWorkers {
  readonly count: number | 'auto';
  readonly initTimeout: number;
  readonly restartTimeout: number;
  readonly shutdownTimeout: number;
  /** false turns memory restarts off. */
  readonly memory: MemoryLimits | false;
}

// The settings as a caller writes them: each can be left out, given as undefined, or set
// later.
type Optional<Values> = {
  -readonly [Name in keyof Values]?: Values[Name] | undefined;
};

/** The worker settings as a caller writes them. */
export type WorkersConfig = Optional<
  Omit<ParsedWorkers, 'memory'> & { memory: Optional<MemoryLimits> | false }
>;

/** The config as a caller writes it: every setting is optional. */
export type Config = Optional<{
  log: LogCallback;
  exitOnUncaughtException: boolean;
  workers: WorkersConfig;
}>;

/**
 * The config, checked: every worker setting has a value, and the log function is there
 * when the caller gave one.
 */
export interface ParsedConfig {
  readonly log?: LogCallback | undefined;
  readonly exitOnUncaughtException: boolean;
  readonly workers: ParsedWorkers;
}

/** The config Daemonix runs with: the log function has a value too. */
export type ResolvedConfig = ParsedConfig & {
  readonly log: LogCallback;
};

// Of a function, only that it is one can be checked. The caller's own function is kept.
function isLogCallback(value: Unchecked): value is LogCallback {
  return isFunction(value);
}

function readLog(config: Settings, problems: Problems): Pick<Config, 'log'> {
  const { value: log } = config.read('log');
  if (log === undefined) {
    return {};
  }
  if (isLogCallback(log)) {
    return { log };
  }
  problems.add('log', 'expected a function');
  return {};
}

function readCount(
  workers: Settings,
  problems: Problems,
): ParsedWorkers['count'] {
  const { value: count } = workers.read('count');
  if (count === undefined || count === 'auto') {
    return 'auto';
  }
  if (isWholeNumber(count)) {
    return workers.inRange('count', count, COUNT);
  }
  problems.add(
    workers.path('count'),
    `expected 'auto' or a whole number from ${String(COUNT.min)} to ${String(COUNT.max)}`,
  );
  return 'auto';
}

// Whether the value is an object whose percents are whole numbers, or not given.
function holdsPercents(value: Unchecked): boolean {
  return (
    isObject(value) &&
    [value['restartAtPercent'], value['killAtPercent']].every(
      percent => percent === undefined || isWholeNumber(percent),
    )
  );
}

function readMemory(
  workers: Settings,
  problems: Problems,
): ParsedWorkers['memory'] {
  const { value: given } = workers.read('memory');
  if (given === false) {
    return false;
  }
  const path = workers.path('memory');
  if (given !== undefined && !holdsPercents(given)) {
    problems.add(
      path,
      'expected false, or an object with restartAtPercent and killAtPercent, each a whole number from 1 to 100',
    );
    return false;
  }
  const memory = new Settings(given, path, problems);
  const limits = {
    restartAtPercent: memory.wholeNumber(
      'restartAtPercent',
      RESTART_AT_PERCENT,
    ),
    killAtPercent: memory.wholeNumber('killAtPercent', KILL_AT_PERCENT),
  };
  refuseUnknown(memory);
  if (limits.restartAtPercent >= limits.killAtPercent) {
    memory.refuse('restartAtPercent must be lower than killAtPercent');
  }
  return limits;
}

// The name exitOnUncaughtException had in version 3, where it was one of the worker settings.
const NAME_IN_VERSION_3 = 'restartOnException';

function quote(names: readonly string[]): string {
  return names.map(name => `"${name}"`).join(', ');
}

function refuseUnknown(settings: Settings): void {
  const names = settings.unknown();
  if (names.length > 0) {
    settings.refuse(
      `Unrecognized key${names.length === 1 ? '' : 's'}: ${quote(names)}`,
    );
  }
}

// A config written for version 3 is told where its setting went.
function refuseUnknownWorkerSettings(workers: Settings): void {
  const names = workers.unknown();
  if (!names.includes(NAME_IN_VERSION_3)) {
    refuseUnknown(workers);
    return;
  }
  workers.refuse(
    `Unrecognized: ${quote(names)}. "${NAME_IN_VERSION_3}" is now "exitOnUncaughtException", at the top level of the config.`,
  );
}

function readWorkers({ value }: Given, problems: Problems): ParsedWorkers {
  const workers = new Settings(value, 'workers', problems);
  const parsed = {
    count: readCount(workers, problems),
    initTimeout: workers.wholeNumber('initTimeout', INIT_TIMEOUT),
    restartTimeout: workers.wholeNumber('restartTimeout', RESTART_TIMEOUT),
    shutdownTimeout: workers.wholeNumber('shutdownTimeout', SHUTDOWN_TIMEOUT),
    memory: readMemory(workers, problems),
  };
  refuseUnknownWorkerSettings(workers);
  return parsed;
}

/** The config, checked. Throws one error that lists every setting that is not valid. */
export function parseConfig(input: Unchecked): ParsedConfig {
  const problems = new Problems();
  const config = new Settings(input, '', problems);
  const parsed = {
    ...readLog(config, problems),
    exitOnUncaughtException: config.boolean('exitOnUncaughtException', true),
    workers: readWorkers(config.read('workers'), problems),
  };
  refuseUnknown(config);
  problems.throwAny('daemonix config is not valid');
  return parsed;
}
