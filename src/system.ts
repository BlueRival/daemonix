// The parts of Node.js that Daemonix uses, as the smallest interfaces it needs. This is the
// only file that touches the real cluster, process, os, file system, child processes and
// timers. Everything else receives a System, so the tests pass their own.

import { spawn } from 'node:child_process';
import cluster from 'node:cluster';
import { readFileSync } from 'node:fs';
import os from 'node:os';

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
    kill(signal: KillSignal): boolean;
  };
  /**
   * Node.js reports here that the worker could not be started, or that a signal or a
   * message could not be sent to it. An error that nothing listens for is thrown in the
   * primary process.
   */
  on(event: 'error', listener: (error: Error) => void): void;
}

export interface ClusterLike {
  readonly isPrimary: boolean;
  readonly workers?:
    Readonly<Record<string, WorkerLike | undefined>> | undefined;
  on(event: 'exit' | 'fork', listener: (worker: WorkerLike) => void): void;
  fork(): WorkerLike;
}

export interface ProcessLike {
  readonly pid: number;
  readonly argv: readonly string[];
  readonly execArgv: readonly string[];
  readonly execPath: string;
  on(event: 'uncaughtException', listener: (error: Error) => void): void;
  on(event: StopSignal, listener: () => void): void;
  kill(pid: number, signal: KillSignal): boolean;
  exit(code: number): void;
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
  /** Starts a process that keeps running after this one has exited. */
  readonly startDetached: (command: string, args: readonly string[]) => void;
  /** Calls back once, after the given number of milliseconds. */
  readonly after: (milliseconds: number, callback: () => void) => Cancel;
}

// The new process gets the output and error streams of this one, so what it logs goes where
// the logs of this process went.
function startDetached(command: string, args: readonly string[]): void {
  spawn(command, args, { detached: true, stdio: 'inherit' }).unref();
}

function after(milliseconds: number, callback: () => void): Cancel {
  const timer = setTimeout(callback, milliseconds);
  return () => {
    clearTimeout(timer);
  };
}

/** The real Node.js this process runs on. */
export const nodeSystem: System = {
  cluster,
  process,
  os,
  readFile: readFileSync,
  startDetached,
  after,
};
