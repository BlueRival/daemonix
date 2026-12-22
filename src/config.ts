// The config a caller passes to Daemonix: its schema, its defaults and its types.

import { z } from 'zod';
import { parseWith, type Unchecked } from './parse';

// More workers than this in one cluster is taken as a mistake. 'auto' is not held to it.
const MAX_WORKER_COUNT = 4096;

// The longest delay a Node.js timer holds. Above it, Node.js sets the delay to 1 ms.
const MAX_TIMEOUT_MS = 2_147_483_647;

const DEFAULT_INIT_TIMEOUT_MS = 30_000;
const DEFAULT_RESTART_TIMEOUT_MS = 1000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;

const logLevelSchema = z.enum(['error', 'info', 'warning']);

// What a log line carries besides its message: a stack trace, or the id of a process.
const logMetaSchema = z.union([
  z.string(),
  z.strictObject({ pid: z.int() }).readonly(),
]);

const logFunctionSchema = z.function({
  input: [logLevelSchema, z.string(), logMetaSchema.optional()],
  output: z.void(),
});

/** Receives every line Daemonix logs. */
export type LogCallback = z.infer<typeof logFunctionSchema>;

// The caller's own function is kept as it is: the schema only checks that it is a function.
const logSchema = z.custom<LogCallback>(
  value => logFunctionSchema.safeParse(value).success,
  'expected a function',
);

const timeoutSchema = z.int().min(0).max(MAX_TIMEOUT_MS);

// How long app.init() may take. 0 is refused: in other tools 0 often stands for no limit,
// and here it would end every worker before it has started.
const initTimeoutSchema = z.int().min(1).max(MAX_TIMEOUT_MS);

const DEFAULT_RESTART_AT_PERCENT = 90;
const DEFAULT_KILL_AT_PERCENT = 95;

const percentSchema = z.int().min(1).max(100);

// When the primary process replaces a worker for its memory. Each is a percent of the heap
// limit of the worker, compared with where its heap is projected to be 10 seconds ahead.
const memorySchema = z
  .strictObject({
    // In two readings in a row: a new worker starts, and once its app.init() has finished,
    // this one gets SIGTERM and runs app.dinit().
    restartAtPercent: percentSchema.default(DEFAULT_RESTART_AT_PERCENT),
    // In one reading: the worker gets SIGKILL, before it runs out of memory on its own.
    killAtPercent: percentSchema.default(DEFAULT_KILL_AT_PERCENT),
  })
  .refine(memory => memory.restartAtPercent < memory.killAtPercent, {
    error: 'restartAtPercent must be lower than killAtPercent',
  });

/** The memory limits of a worker, checked. */
export type MemoryLimits = z.output<typeof memorySchema>;

// The name exitOnUncaughtException had in version 3, where it was one of the worker settings.
const NAME_IN_VERSION_3 = 'restartOnException';

const workersSchema = z.strictObject(
  {
    count: z
      .union(
        [z.literal('auto'), z.int().min(1).max(MAX_WORKER_COUNT)],
        `expected 'auto' or a whole number from 1 to ${String(MAX_WORKER_COUNT)}`,
      )
      .default('auto'),
    initTimeout: initTimeoutSchema.default(DEFAULT_INIT_TIMEOUT_MS),
    restartTimeout: timeoutSchema.default(DEFAULT_RESTART_TIMEOUT_MS),
    shutdownTimeout: timeoutSchema.default(DEFAULT_SHUTDOWN_TIMEOUT_MS),
    // false turns memory restarts off.
    memory: z
      .union(
        [z.literal(false), memorySchema],
        'expected false, or an object with restartAtPercent and killAtPercent, each a whole number from 1 to 100',
      )
      .prefault({}),
  },
  {
    // A config written for version 3 is told where its setting went. Every other problem
    // keeps the words of zod.
    error: issue => {
      if (
        issue.code !== 'unrecognized_keys' ||
        !issue.keys.includes(NAME_IN_VERSION_3)
      ) {
        return undefined;
      }
      const unrecognized = issue.keys.map(key => `"${key}"`).join(', ');
      return `Unrecognized: ${unrecognized}. "${NAME_IN_VERSION_3}" is now "exitOnUncaughtException", at the top level of the config.`;
    },
  },
);

const configSchema = z
  .strictObject({
    log: logSchema.optional(),
    exitOnUncaughtException: z.boolean().default(true),
    workers: workersSchema.prefault({}),
  })
  .prefault({});

/** The config as a caller writes it: every setting is optional. */
export type Config = z.input<typeof configSchema>;

/** The worker settings as a caller writes them. */
export type WorkersConfig = z.input<typeof workersSchema>;

/**
 * The config, checked: every worker setting has a value, and the log function is there
 * when the caller gave one.
 */
export type ParsedConfig = z.output<typeof configSchema>;

/** The config Daemonix runs with: the log function has a value too. */
export type ResolvedConfig = Readonly<ParsedConfig> & {
  readonly log: LogCallback;
};

/** The config, checked. Throws when a setting is not valid. */
export function parseConfig(input: Unchecked): ParsedConfig {
  return parseWith(configSchema, input, 'daemonix config is not valid');
}
