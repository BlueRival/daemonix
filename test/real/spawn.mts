// Runs a command to its end, or several side by side, and reads what each left behind. This
// is the only place that starts a process.

import { execFile, spawnSync } from 'node:child_process';
import { z } from 'zod';
import type { Ran } from './checks.mts';
import type { Command } from './runs.mts';

// Ends a run that hangs, and only that. A run may wait on the network (an image to pull,
// packages to install), so its time says nothing about the code. It is longer than every
// wait inside a run, so each of those can still say why it gave up.
export const HANG_LIMIT_MS = 15 * 60 * 1000;

// The signal that ends a command at the hang limit. SIGTERM may not end it: `sh` as PID 1 of a
// container ignores SIGTERM, and the docker client hands SIGTERM on to its container.
const HANG_KILL_SIGNAL = 'SIGKILL';

/** What a command left behind, and the reasons it did not run to its end. */
export interface Outcome {
  readonly ran: Ran;
  /** Empty when the command ran to its end. */
  readonly faults: readonly string[];
}

// The most a command may write to one stream, in bytes. Node.js ends a command that writes
// more.
const MAX_STREAM_BYTES = 1024 * 1024;

// Node.js then returns what it had read by that time, which is more than the limit by the
// last piece it read. Twice the limit is generous.
const MAX_STREAM_LENGTH = 2 * MAX_STREAM_BYTES;

const MAX_EXIT_CODE = 255;

// Generous: an error code is one word, and a message names one command.
const MAX_CODE_LENGTH = 100;
const MAX_MESSAGE_LENGTH = 10_000;

const streamSchema = z.string().max(MAX_STREAM_LENGTH).optional();

// The error Node.js reports for a command that did not run to its end.
const errorSchema = z
  .object({
    code: z.string().min(1).max(MAX_CODE_LENGTH),
    message: z.string().max(MAX_MESSAGE_LENGTH),
  })
  .readonly();

// What spawnSync returns, as it really is. Node.js owns this object, and it holds more than
// is read here, which passes. Its declared type says that the two streams are always texts.
// For a command that could not be started they are absent. `status` is null for a command
// that did not exit by itself.
const spawnedSchema = z
  .object({
    error: errorSchema.optional(),
    status: z.int().min(0).max(MAX_EXIT_CODE).nullable(),
    stdout: streamSchema,
    stderr: streamSchema,
  })
  .readonly();

type Spawned = z.infer<typeof spawnedSchema>;

// Why a command did not run to its end, by the code of the error Node.js reports. Node.js
// reports ENOENT for a command that does not exist, and for a folder that does not exist.
function reasonOf(code: string, hangLimitMs: number): string {
  const reasons = new Map([
    [
      'ENOENT',
      'could not be started, because the command or the folder to run it in does not exist',
    ],
    [
      'ENOBUFS',
      `was ended, because it wrote more than ${String(MAX_STREAM_BYTES)} bytes to one stream`,
    ],
    [
      'ETIMEDOUT',
      `was ended, because it had not finished after ${String(hangLimitMs)} ms`,
    ],
  ]);
  return reasons.get(code) ?? 'did not run to its end';
}

function faultsOf(
  command: Command,
  spawned: Spawned,
  hangLimitMs: number,
): readonly string[] {
  if (spawned.error === undefined) {
    return [];
  }
  const reason = reasonOf(spawned.error.code, hangLimitMs);
  const message = spawned.error.message;
  return [
    message === ''
      ? `${command.command} ${reason}`
      : `${command.command} ${reason}: ${message}`,
  ];
}

function ranOf(spawned: Spawned): Ran {
  return {
    ...(spawned.status === null ? {} : { exitCode: spawned.status }),
    output: (spawned.stdout ?? '').trim(),
    errors: spawned.stderr ?? '',
  };
}

/**
 * Runs a command to its end and returns what it left behind. A command that has not
 * finished after `hangLimitMs` is ended, and so is one that writes more than 1 MiB to one
 * stream. Each is reported as a fault, and so is a command that could not be started.
 */
export function runToEnd(command: Command, hangLimitMs: number): Outcome {
  const spawned = spawnedSchema.parse(
    spawnSync(command.command, command.args, {
      cwd: command.cwd,
      encoding: 'utf8',
      maxBuffer: MAX_STREAM_BYTES,
      timeout: hangLimitMs,
      killSignal: HANG_KILL_SIGNAL,
    }),
  );
  return {
    ran: ranOf(spawned),
    faults: faultsOf(command, spawned, hangLimitMs),
  };
}

// What execFile reports, as spawnSync would have reported it. execFile ends a command at the
// limit of its time or of its streams and says so in its own words: killed, and the code
// ERR_CHILD_PROCESS_STDIO_MAXBUFFER. A command that ended by itself has its exit code as
// the code of the error, or no error at all.
const execErrorSchema = z
  .object({
    code: z.union([z.string().max(MAX_CODE_LENGTH), z.int()]).nullish(),
    killed: z.boolean().optional(),
    message: z.string().max(MAX_MESSAGE_LENGTH),
  })
  .readonly();

type ExecError = z.infer<typeof execErrorSchema>;

function spawnedOf(
  error: ExecError | null,
  stdout: string,
  stderr: string,
): Spawned {
  const streams = { stdout, stderr };
  if (error === null) {
    return spawnedSchema.parse({ status: 0, ...streams });
  }
  if (typeof error.code === 'number') {
    return spawnedSchema.parse({ status: error.code, ...streams });
  }
  const code =
    error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
      ? 'ENOBUFS'
      : error.killed === true
        ? 'ETIMEDOUT'
        : (error.code ?? 'unknown');
  const message = code === 'ETIMEDOUT' ? '' : error.message;
  return spawnedSchema.parse({
    status: null,
    error: { code, message },
    ...streams,
  });
}

// runToEnd without waiting: the same limits, and the same outcome.
async function runToEndLater(
  command: Command,
  hangLimitMs: number,
): Promise<Outcome> {
  return await new Promise(resolve => {
    execFile(
      command.command,
      command.args,
      {
        cwd: command.cwd,
        encoding: 'utf8',
        maxBuffer: MAX_STREAM_BYTES,
        timeout: hangLimitMs,
        killSignal: HANG_KILL_SIGNAL,
      },
      (error, stdout, stderr) => {
        const spawned = spawnedOf(
          error === null ? null : execErrorSchema.parse(error),
          stdout,
          stderr,
        );
        resolve({
          ran: ranOf(spawned),
          faults: faultsOf(command, spawned, hangLimitMs),
        });
      },
    );
  });
}

/** How runAllToEnd runs its commands. */
export interface SideBySide {
  /** Ends a command that has not finished after this many milliseconds, as runToEnd does. */
  readonly hangLimitMs: number;
  /** The most commands that run at a time. */
  readonly width: number;
  /** Called as each command ends, with its place in the list. */
  readonly onEnd?: (index: number, outcome: Outcome) => void;
}

/**
 * Runs the commands to their ends, at most `width` at a time, each with the limits of
 * runToEnd. Returns the outcomes in the order of the commands.
 */
export async function runAllToEnd(
  commands: readonly Command[],
  { hangLimitMs, width, onEnd }: SideBySide,
): Promise<readonly Outcome[]> {
  const ended: { readonly index: number; readonly outcome: Outcome }[] = [];
  let next = 0;
  // Each lane takes the next command as soon as its last one has ended.
  const lane = async (): Promise<void> => {
    while (next < commands.length) {
      const index = next;
      next += 1;
      const command = commands[index];
      if (command === undefined) {
        return;
      }
      const outcome = await runToEndLater(command, hangLimitMs);
      ended.push({ index, outcome });
      onEnd?.(index, outcome);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(width, commands.length) }, lane),
  );
  return ended
    .toSorted((a, b) => a.index - b.index)
    .map(({ outcome }) => outcome);
}
