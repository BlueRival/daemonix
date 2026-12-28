// The parts of Node.js that Daemonix uses, as the smallest interfaces it needs. This is the
// only file that touches the real cluster, process, os, file system, timers and error
// stream. Everything else receives a System, so the tests pass their own.

import { spawn } from 'node:child_process';
import cluster from 'node:cluster';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { oldSpaceLimitMiB } from './old-space-limit';
import v8 from 'node:v8';
import type { Unchecked } from './validate';

/** A signal Daemonix sends to a process. */
export type KillSignal = 'SIGKILL' | 'SIGTERM';

/** A signal that asks the process to stop. */
export type StopSignal = 'SIGINT' | 'SIGTERM';

/**
 * The signals a worker ignores without a word from its primary process: every signal whose
 * default action ends a process, as signal(7) lists them, except the ones a worker handles,
 * SIGTERM and SIGINT, and the ones Node.js reserves or uses itself. SIGKILL and SIGSTOP
 * cannot be handled; after a real SIGBUS, SIGFPE, SIGSEGV or SIGILL no JavaScript may run;
 * SIGUSR1 starts the inspector; V8 samples its CPU profiles with SIGPROF; Node.js ignores
 * SIGPIPE. A terminal sends a hang-up (SIGHUP) and Ctrl+\ (SIGQUIT) to every process of its
 * group, as it sends Ctrl+C. SIGPWR and SIGSTKFLT exist on Linux only: elsewhere Node.js
 * takes a listener for them as a plain event.
 */
export const IGNORED_SIGNALS = [
  'SIGHUP',
  'SIGQUIT',
  'SIGABRT',
  'SIGALRM',
  'SIGUSR2',
  'SIGVTALRM',
  'SIGXCPU',
  'SIGXFSZ',
  'SIGSYS',
  'SIGTRAP',
  'SIGIO',
  'SIGPWR',
  'SIGSTKFLT',
] as const;

/** A signal a worker ignores. */
export type IgnoredSignal = (typeof IGNORED_SIGNALS)[number];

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
  on(event: StopSignal | IgnoredSignal, listener: () => void): void;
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
  /**
   * The part of the heap outside the young spaces that JavaScript objects use now. Objects
   * that live on end up here, and the process runs out of memory when it is full.
   */
  readonly oldSpaceUsedBytes: number;
  /**
   * The most the old space may grow to: from --max-old-space-size or
   * --max-old-space-size-percentage when the process was started with one, otherwise
   * heapLimitBytes, which V8 reports with room for the young spaces added.
   */
  readonly oldSpaceLimitBytes: number;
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
  /** The memory limit of the container in bytes, or the memory of the machine without one. */
  readonly systemMemory: () => number;
  /** Milliseconds on a clock that never goes back, unlike the time of day. */
  readonly now: () => number;
  /** Writes one text, and a line end, to the error stream of the process. */
  readonly writeError: (text: string) => void;
  /**
   * In a worker: calls back when the primary process is gone without stopping this worker,
   * for example because it was killed. The worker then keeps running until it exits itself.
   */
  readonly onPrimaryGone: (listener: () => void) => void;
  /**
   * After the given number of milliseconds, rounded up to whole seconds, writes the line to
   * the error stream and kills this process with SIGKILL. A separate process does it, outside
   * Node.js, so it fires also while code on the event loop of this process blocks it, which
   * stops every timer of `after`.
   */
  readonly killAfter: (milliseconds: number, line: string) => Cancel;
}

// The script of the killer process, for any POSIX shell. Its arguments are the seconds to
// wait, the process id to kill, and the line to write first. The timer runs in a background
// subshell. The killer holds the read end of a pipe whose write end only this process holds,
// so cat returns when this process closes the pipe to stop it, or ends in any way, also by
// SIGKILL. The killer then ends the timer, so it never signals a process id used again.
// Ending the subshell leaves its sleep running to the end, so sleep gets none of the streams:
// a sleep that held the error stream would keep it open after this process has ended.
// Once the timer runs, the shell itself writes only to /dev/null: some shells write a notice
// when they reap a job that a signal ended. It waits for the timer, so it reaps it every time,
// and not only when the timer ends before the shell does.
export const KILLER_SCRIPT = [
  '(sleep "$1" </dev/null >/dev/null 2>&1; printf \'%s\\n\' "$3" >&2; kill -s KILL "$2") & timer=$!',
  'exec 2>/dev/null',
  'cat >/dev/null',
  'kill "$timer"',
  'wait "$timer"',
  'exit 0',
].join('\n');

const MS_PER_SECOND = 1000;

/** killAfter with the given shell. Exported so a test can give a shell that does not exist. */
export function killAfterWith(shell: string): System['killAfter'] {
  return (milliseconds, line) => {
    const killer = spawn(
      shell,
      [
        '-c',
        KILLER_SCRIPT,
        'daemonix-killer',
        String(Math.ceil(milliseconds / MS_PER_SECOND)),
        String(process.pid),
        line,
      ],
      // Its own process group, so a signal to the group of this process does not end it.
      { detached: true, stdio: ['pipe', 'ignore', 'inherit'] },
    );
    killer.on('error', (error: Readonly<Error>) => {
      writeError(
        `daemonix: could not start ${shell}, so nothing outside Node.js ends this worker if app.dinit() blocks its event loop: ${error.message}`,
      );
    });
    // The killer alone does not keep this process running.
    killer.unref();
    return () => {
      killer.stdin.end();
    };
  };
}

/** The cluster worker of this process, as much of it as onPrimaryGone needs. */
export interface ClusterWorkerLike {
  exitedAfterDisconnect: boolean;
  on(event: 'disconnect', listener: () => void): void;
}

/**
 * Node.js ends a worker at once, with exit code 0, when its channel to the primary process
 * closes and the worker did not ask for that: it emits 'disconnect' on the worker, then exits
 * unless worker.exitedAfterDisconnect is true (lib/internal/cluster/child.js, the same in
 * Node.js 22, 24 and 26). Setting it in the listener keeps the worker running, so its app is
 * stopped and not cut off.
 */
export function watchPrimary(
  worker: ClusterWorkerLike | undefined,
  listener: () => void,
): void {
  if (worker === undefined) {
    return;
  }
  worker.on('disconnect', () => {
    // True when the worker itself asked for the disconnect: the primary is still there.
    if (worker.exitedAfterDisconnect) {
      return;
    }
    worker.exitedAfterDisconnect = true;
    listener();
  });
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

const MIB = 1024 * 1024;

// Node.js and V8 fix the limit when the process starts, so it is read once. Read again later,
// a changed container limit would give a number the process does not have.
let startLimitBytes: number | undefined;

function oldSpaceLimitBytes(heapLimitBytes: number): number {
  startLimitBytes ??=
    (oldSpaceLimitMiB({
      nodeOptions: process.env['NODE_OPTIONS'],
      execArgv: process.execArgv,
      constrainedBytes: process.constrainedMemory(),
      totalBytes: os.totalmem(),
    }) ?? heapLimitBytes / MIB) * MIB;
  return startLimitBytes;
}

// The young spaces: where V8 puts new objects. Their names start with new_.
function youngUsedBytes(): number {
  let used = 0;
  for (const space of v8.getHeapSpaceStatistics()) {
    if (space.space_name.startsWith('new_')) {
      used += space.space_used_size;
    }
  }
  return used;
}

// The cheapest reads Node.js has for these numbers, so that a worker can report them often:
// about 3 microseconds together. process.memoryUsage() is not used: its docs say it
// "iterates over each page" of the process, while process.memoryUsage.rss() reads the one
// number directly.
function memory(): MemorySample {
  const heap = v8.getHeapStatistics();
  return {
    heapUsedBytes: heap.used_heap_size,
    heapLimitBytes: heap.heap_size_limit,
    oldSpaceUsedBytes: heap.used_heap_size - youngUsedBytes(),
    oldSpaceLimitBytes: oldSpaceLimitBytes(heap.heap_size_limit),
    externalBytes: heap.external_memory,
    residentBytes: process.memoryUsage.rss(),
  };
}

// process.constrainedMemory() is 0 when there is no limit. An older Node.js reports no limit
// as the largest 64 bit number, and a limit can be set above the memory of the machine.
function systemMemory(): number {
  const limitBytes = process.constrainedMemory();
  const totalBytes = os.totalmem();
  return limitBytes > 0 ? Math.min(limitBytes, totalBytes) : totalBytes;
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
  systemMemory,
  now: () => performance.now(),
  writeError,
  onPrimaryGone: listener => {
    watchPrimary(cluster.worker, listener);
  },
  killAfter: killAfterWith('/bin/sh'),
};
