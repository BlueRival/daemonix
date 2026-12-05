// The parts of Node.js that Daemonix uses, as the smallest interfaces it needs. This is the
// only file that touches the real cluster, process, os, file system, timers and error
// stream. Everything else receives a System, so the tests pass their own.

import cluster from 'node:cluster';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import type { Unchecked } from './parse';

/** A signal Daemonix sends to a process. */
export type KillSignal = 'SIGKILL' | 'SIGTERM';

/** A signal that asks the process to stop. */
export type StopSignal = 'SIGINT' | 'SIGTERM';

/** Stops a timer that has not fired yet. */
export type Cancel = () => void;

export interface WorkerLike {
  readonly process: {
    /** Absent when the worker process could not be started. */
    readonly pid?: number | undefined;
    /**
     * True when the signal was sent. False when it was not: the process has exited, or
     * Node.js reports why as an 'error' event. Throws when the system refuses the call.
     */
    kill(signal: KillSignal): boolean;
  };
  /**
   * Node.js reports here that the worker could not be started, or that a signal or a
   * message could not be sent to it. An error that nothing listens for is thrown in the
   * primary process. Other code can report any value here, also one that is not an Error.
   */
  on(event: 'error', listener: (error: Unchecked) => void): void;
}

export interface ClusterLike {
  readonly isPrimary: boolean;
  readonly workers?:
    Readonly<Record<string, WorkerLike | undefined>> | undefined;
  on(event: 'exit' | 'fork', listener: (worker: WorkerLike) => void): void;
  /** A message from a worker. The app of the worker can send any value. */
  on(
    event: 'message',
    listener: (worker: WorkerLike, message: Unchecked) => void,
  ): void;
  fork(): WorkerLike;
}

export interface ProcessLike {
  readonly pid: number;
  /** What was thrown can be any value, also one that is not an Error. */
  on(event: 'uncaughtException', listener: (thrown: Unchecked) => void): void;
  on(event: StopSignal, listener: () => void): void;
  kill(pid: number, signal: KillSignal): boolean;
  exit(code: number): void;
  /**
   * Sends a message to the primary process. Undefined in a process that has no channel to
   * one. A message that cannot be sent is reported to the callback.
   */
  readonly send?:
    | ((message: Unchecked, callback: (error: Error | null) => void) => boolean)
    | undefined;
}

export interface OsLike {
  availableParallelism(): number;
  cpus(): { readonly length: number };
}

/** Reads a whole text file, and throws when it cannot. */
export type ReadFile = (file: string, encoding: 'utf8') => string;

export interface System {
  readonly cluster: ClusterLike;
  readonly process: ProcessLike;
  readonly os: OsLike;
  readonly readFile: ReadFile;
  /** Calls back once, after the given number of milliseconds. */
  readonly after: (milliseconds: number, callback: () => void) => Cancel;
  /** Writes one text, and a line end, to the error stream of the process. */
  readonly writeError: (text: string) => void;
}

function after(milliseconds: number, callback: () => void): Cancel {
  const timer = setTimeout(callback, milliseconds);
  return () => {
    clearTimeout(timer);
  };
}

// Through the console, and not process.stderr.write: when the stream reports an error for
// a write, with nothing listening, that error is an uncaught exception. The console of
// Node.js listens for it and drops it.
function writeError(text: string): void {
  console.error(text);
}

/** The real Node.js this process runs on. */
export const nodeSystem: System = {
  cluster,
  process,
  os,
  readFile: readFileSync,
  after,
  writeError,
};
