// The log function Daemonix logs through: its own when the caller gave none, and either one
// made safe to call from anywhere in Daemonix. Daemonix logs from the handlers of process
// and cluster events. An exception thrown there is an uncaught exception, so a log function
// that fails would end the process that Daemonix runs in.

import { format } from 'node:util';
import type { LogCallback } from './config';
import type { Unchecked } from './parse';
import { describeThrown } from './thrown';

/** Writes one text, and a line end, to the error stream of the process. */
export type WriteError = (text: string) => void;

// One line as the log function gets it: the level, the message, and what it carries besides.
type Line = Readonly<Parameters<LogCallback>>;

// The caller's log function as it really is: nothing is known about what it returns. An
// async function returns a promise.
type LogFunction = (...line: Line) => Unchecked;

// The level and the message, and below them what the line carries besides: a stack trace as
// it is, the id of a process the way Node.js prints an object.
function show([level, message, meta]: Line): string {
  const carried = meta === undefined ? '' : `\n${format('%s', meta)}`;
  return `${level}: ${message}${carried}`;
}

/**
 * Daemonix's own log function, for a config that gives none. It writes each line to the
 * error stream of the process as one JSON object: that the line is from Daemonix, the level,
 * the id of the process that logs, the message, and the stack trace when the line carries
 * one. A stack trace has many lines; inside the object it stays on one, so whatever collects
 * the stream reads each line as one event.
 */
export function ownLog(writeError: WriteError, pid: number): LogCallback {
  return (level, message, meta) => {
    const carried = typeof meta === 'string' ? { stack: meta } : meta;
    writeError(
      JSON.stringify({ source: 'daemonix', level, pid, message, ...carried }),
    );
  };
}

// Writes why the log function failed, and the line it was given, so that the line is not
// lost. Never throws: this also runs as the handler of a promise that failed, and an
// exception thrown there is an uncaught exception.
function reportLost(
  writeError: WriteError,
  thrown: Unchecked,
  line: Line,
): void {
  const { message, stack } = describeThrown(thrown);
  try {
    writeError(
      `daemonix: the log function (config.log) failed: ${stack ?? message}\n` +
        `daemonix: the line it did not log: ${show(line)}`,
    );
  } catch {
    // The log function and the error stream have both failed, so there is nowhere left to
    // report to. Daemonix keeps running: its workers do not depend on a log line.
  }
}

/**
 * A log function that passes each line on to the given one and never throws. When the given
 * function throws, or returns a promise that fails, the failure and the line are written to
 * the error stream.
 */
export function guardLog(
  log: LogFunction,
  writeError: WriteError,
): LogCallback {
  return (...line) => {
    const lost = (thrown: Unchecked): void => {
      reportLost(writeError, thrown, line);
    };
    try {
      // A promise that fails with nothing handling it is an uncaught exception in Node.js.
      // Promise.resolve gives a promise for any value, so `catch` handles that failure.
      Promise.resolve(log(...line)).catch(lost);
    } catch (caught) {
      lost(caught);
    }
  };
}
