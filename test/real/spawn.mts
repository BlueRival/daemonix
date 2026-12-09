// Runs one command to its end and reads what it left behind. This is the only place that
// starts a process.

import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import type { Ran } from './checks.mts';
import type { Command } from './runs.mts';

// Ends a run that hangs, and only that. A run may wait on the network (an image to pull,
// packages to install), so its time says nothing about the code. It is longer than every
// wait inside a run, so each of those can still say why it gave up.
export const HANG_LIMIT_MS = 15 * 60 * 1000;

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
  return [`${command.command} ${reason}: ${spawned.error.message}`];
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
    }),
  );
  return {
    ran: ranOf(spawned),
    faults: faultsOf(command, spawned, hangLimitMs),
  };
}
