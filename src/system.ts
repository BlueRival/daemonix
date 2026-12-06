// The parts of Node.js that Daemonix uses, as the smallest interfaces it needs. This is the
// only file that touches the real cluster, process, os, file system, timers and error
// stream. Everything else receives a System, so the tests pass their own.

import cluster from 'node:cluster';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import v8 from 'node:v8';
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

/** The memory of this process at one moment, in bytes. */
export interface MemorySample {
  /** The part of the V8 heap that JavaScript objects use now. */
  readonly heapUsedBytes: number;
  /** The most the V8 heap of this process may grow to. Fixed when the process starts. */
  readonly heapLimitBytes: number;
  /** Memory outside the heap that JavaScript objects hold: Buffers and ArrayBuffers. */
  readonly externalBytes: number;
  /** All the memory the process holds: the heap, Buffers, code and native memory. */
  readonly residentBytes: number;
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
  /** Calls back every given number of milliseconds, until it is stopped. */
  readonly every: (milliseconds: number, callback: () => void) => Cancel;
  /** Reads the memory of this process. */
  readonly memory: () => MemorySample;
  /** Milliseconds on a clock that never goes back, unlike the time of day. */
  readonly now: () => number;
  /** Writes one text, and a line end, to the error stream of the process. */
  readonly writeError: (text: string) => void;
}

function after(milliseconds: number, callback: () => void): Cancel {
  const timer = setTimeout(callback, milliseconds);
  return () => {
    clearTimeout(timer);
  };
}

// unref(): this timer alone does not keep the process running. A worker runs for as long as
// its app and its channel to the primary process do, not for as long as it reports.
function every(milliseconds: number, callback: () => void): Cancel {
  const timer = setInterval(callback, milliseconds).unref();
  return () => {
    clearInterval(timer);
  };
}

// The cheapest reads Node.js has for these numbers, so that a worker can report them often.
// process.memoryUsage() is not used: its docs say it "iterates over each page" of the
// process, while process.memoryUsage.rss() reads the one number directly.
function memory(): MemorySample {
  const heap = v8.getHeapStatistics();
  return {
    heapUsedBytes: heap.used_heap_size,
    heapLimitBytes: heap.heap_size_limit,
    externalBytes: heap.external_memory,
    residentBytes: process.memoryUsage.rss(),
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
  every,
  memory,
  now: () => performance.now(),
  writeError,
};
