// Mocks of the parts of Node.js that Daemonix uses. Nothing here waits for time to
// pass: a test fires each timer and ends each worker process itself.

import { EventEmitter } from 'node:events';
import { parseApp, type App } from '../../src/app';
import { INIT_FINISHED } from '../../src/messages';
import type { LogCallback } from '../../src/config';
import type { Unchecked } from '../../src/validate';
import type {
  Cancel,
  ClusterLike,
  KillSignal,
  MemorySample,
  OsLike,
  ProcessLike,
  ReadFile,
  StopSignal,
  IgnoredSignal,
  System,
  WorkerLike,
} from '../../src/system';

export const PRIMARY_PID = 1;
export const FIRST_WORKER_PID = 100;

// How sending a signal to a worker ends, as Node.js does it: the signal is sent, or it is
// not sent and kill() returns false, or kill() throws this Error.
type SignalOutcome = Error | 'not sent' | 'sent';

export class MockWorker extends EventEmitter implements WorkerLike {
  readonly process: WorkerLike['process'];
  #signalOutcome: SignalOutcome = 'sent';
  #signals: readonly KillSignal[] = [];

  /** A worker that could not be started has no process id. */
  constructor(pid: number | undefined) {
    super();
    this.process = {
      pid,
      kill: signal => {
        if (this.#signalOutcome instanceof Error) {
          throw this.#signalOutcome;
        }
        if (this.#signalOutcome === 'not sent') {
          return false;
        }
        this.#signals = [...this.#signals, signal];
        return true;
      },
    };
  }

  /** The signals this worker was sent, in order. */
  get signals(): readonly KillSignal[] {
    return this.#signals;
  }

  /** From now on kill() throws this error, as Node.js does when the system refuses it. */
  signalsFailWith(error: Error): void {
    this.#signalOutcome = error;
  }

  /** From now on kill() returns false, as Node.js does for a process that has exited. */
  signalsAreNotSent(): void {
    this.#signalOutcome = 'not sent';
  }
}

/**
 * How a call of fork() ends: a worker starts, or fork() returns a worker that could not be
 * started, or fork() throws this Error.
 */
export type ForkOutcome = Error | 'cannot start' | 'starts';

export class MockCluster extends EventEmitter implements ClusterLike {
  readonly isPrimary: boolean;
  readonly forked: MockWorker[] = [];
  // As Node.js types it: the list may be absent, and so may an entry of it.
  workers: Record<string, MockWorker | undefined> | undefined = {};
  /** How fork() ends from now on. */
  forkOutcome: ForkOutcome = 'starts';
  /**
   * Whether the workers started from now on finish app.init(). Most tests are not about
   * init(), and a worker that never reports it would leave a timer of the primary waiting.
   */
  initFinishes = true;

  constructor(isPrimary: boolean) {
    super();
    this.isPrimary = isPrimary;
  }

  fork(): MockWorker {
    const outcome = this.forkOutcome;
    if (outcome instanceof Error) {
      throw outcome;
    }
    const starts = outcome === 'starts';
    const worker = new MockWorker(
      starts ? FIRST_WORKER_PID + this.forked.length : undefined,
    );
    this.forked.push(worker);
    this.workers = { ...this.workers, [String(this.forked.length)]: worker };
    if (starts) {
      this.emit('fork', worker);
      if (this.initFinishes) {
        this.send(worker, INIT_FINISHED);
      }
    }
    return worker;
  }

  /**
   * What Node.js does once fork() has returned a worker that could not be started: the
   * worker reports the error, then the cluster reports the fork and stops listing the
   * worker. No exit is reported.
   */
  reportFailedStart(worker: MockWorker, error: Error): void {
    worker.emit('error', error);
    this.emit('fork', worker);
    this.#stopListing(worker);
  }

  /** The worker process sends this message to the primary process. */
  send(worker: MockWorker, message: Unchecked): void {
    this.emit('message', worker, message);
  }

  /** The worker process ends, and the cluster stops listing it. */
  exit(worker: MockWorker): void {
    this.#stopListing(worker);
    this.emit('exit', worker);
  }

  /** The worker process ends, and the cluster still lists it. */
  exitButStayListed(worker: MockWorker): void {
    worker.signalsAreNotSent();
    this.emit('exit', worker);
  }

  /** Every worker that is listed ends. */
  exitAll(): void {
    for (const worker of Object.values(this.workers ?? {})) {
      if (worker !== undefined) {
        this.exit(worker);
      }
    }
  }

  #stopListing(worker: MockWorker): void {
    this.workers = Object.fromEntries(
      Object.entries(this.workers ?? {}).filter(
        ([, listed]) => listed !== worker,
      ),
    );
  }
}

export interface Kill {
  readonly pid: number;
  readonly signal: KillSignal;
}

/**
 * How process.send() ends, as Node.js does it: the message is sent, or Node.js reports this
 * Error to the callback, or send() throws it. 'no channel' is a process that has no channel
 * to a primary process: Node.js then leaves process.send undefined.
 */
export type SendOutcome =
  | 'no channel'
  | 'sent'
  | { readonly reports: Error }
  | { readonly throws: Error };

export class MockProcess extends EventEmitter implements ProcessLike {
  readonly pid = PRIMARY_PID;
  readonly kills: Kill[] = [];
  readonly exits: number[] = [];
  /** The messages that were sent to the primary process, in order. */
  readonly sent: Unchecked[] = [];
  /** How process.send() ends from now on. */
  sendOutcome: SendOutcome = 'sent';

  // Node.js reads the channel from `this` inside process.send(), so a send() that was taken
  // off the process fails. The mock fails the same way.
  get send(): ProcessLike['send'] {
    const outcome = this.sendOutcome;
    if (outcome === 'no channel') {
      return undefined;
    }
    return function send(this: Unchecked, message, callback) {
      if (!(this instanceof MockProcess)) {
        throw new TypeError('process.send() was called without its process');
      }
      if (outcome === 'sent') {
        this.sent.push(message);
        callback(null);
        return true;
      }
      if ('throws' in outcome) {
        throw outcome.throws;
      }
      callback(outcome.reports);
      return false;
    };
  }

  kill(pid: number, signal: KillSignal): boolean {
    this.kills.push({ pid, signal });
    return true;
  }

  exit(code: number): void {
    this.exits.push(code);
  }

  signal(signal: StopSignal | IgnoredSignal): void {
    this.emit(signal);
  }

  /** Code outside Daemonix may throw anything, also a value that is not an Error. */
  throwUncaught(thrown: Unchecked): void {
    this.emit('uncaughtException', thrown);
  }
}

interface Timer {
  readonly milliseconds: number;
  readonly callback: () => void;
}

export class MockTimers {
  #waiting: readonly Timer[] = [];
  #repeating: readonly Timer[] = [];

  readonly every = (milliseconds: number, callback: () => void): Cancel => {
    const timer = { milliseconds, callback };
    this.#repeating = [...this.#repeating, timer];
    return () => {
      this.#repeating = this.#repeating.filter(waiting => waiting !== timer);
    };
  };

  /** The periods of the repeating timers that were not stopped. */
  get periods(): readonly number[] {
    return this.#repeating.map(timer => timer.milliseconds);
  }

  /** One period of every repeating timer with this period is up. */
  firePeriod(milliseconds: number): void {
    const due = this.#repeating.filter(
      timer => timer.milliseconds === milliseconds,
    );
    if (due.length === 0) {
      throw new Error(`no timer repeats every ${String(milliseconds)} ms`);
    }
    for (const timer of due) {
      timer.callback();
    }
  }

  readonly after = (milliseconds: number, callback: () => void): Cancel => {
    const timer = { milliseconds, callback };
    this.#waiting = [...this.#waiting, timer];
    return () => {
      this.#waiting = this.#waiting.filter(waiting => waiting !== timer);
    };
  };

  /** The delays of the timers that have not fired and were not stopped. */
  get delays(): readonly number[] {
    return this.#waiting.map(timer => timer.milliseconds);
  }

  /** One pass of the event loop: every waiting timer of 0 ms fires. */
  passEventLoop(): void {
    const due = this.#waiting.filter(timer => timer.milliseconds === 0);
    this.#waiting = this.#waiting.filter(timer => timer.milliseconds !== 0);
    for (const timer of due) {
      timer.callback();
    }
  }

  /** The time of the first waiting timer with this delay is up. */
  fire(milliseconds: number): void {
    const timer = this.#waiting.find(
      waiting => waiting.milliseconds === milliseconds,
    );
    if (timer === undefined) {
      throw new Error(`no timer of ${String(milliseconds)} ms is waiting`);
    }
    this.#waiting = this.#waiting.filter(waiting => waiting !== timer);
    timer.callback();
  }
}

export interface MockOptions {
  readonly isPrimary: boolean;
  /** The cores of the host. */
  readonly cores?: number;
  /** The memory limit of the container, or the memory of the machine. */
  readonly systemBytes?: number;
  /** The files that exist, by path. */
  readonly files?: Readonly<Record<string, string>>;
}

const DEFAULT_CORES = 4;

// Enough for every count of workers in the tests that are not about memory.
const DEFAULT_SYSTEM_BYTES = 1024 ** 4;

/** What the mock reports about the memory of this process until a test changes it. */
export const FIRST_MEMORY: MemorySample = {
  heapUsedBytes: 20_000_000,
  heapLimitBytes: 2_100_000_000,
  oldSpaceUsedBytes: 15_000_000,
  oldSpaceLimitBytes: 2_000_000_000,
  externalBytes: 5_000_000,
  residentBytes: 60_000_000,
};

/** A clock that moves only when a test moves it. */
export class MockClock {
  #ms = 0;

  now(): number {
    return this.#ms;
  }

  advance(milliseconds: number): void {
    this.#ms += milliseconds;
  }
}

export interface Watchdog {
  readonly milliseconds: number;
  readonly line: string;
}

export class MockSystem implements System {
  readonly cluster: MockCluster;
  readonly process = new MockProcess();
  readonly timers = new MockTimers();
  readonly os: OsLike;
  readonly readFile: ReadFile;
  readonly after = this.timers.after;
  readonly every = this.timers.every;

  /** The memory of this process, as the next read reports it. */
  memorySample: MemorySample = FIRST_MEMORY;

  readonly memory = (): MemorySample => this.memorySample;

  readonly systemMemory: () => number;

  readonly clock = new MockClock();

  readonly now = (): number => this.clock.now();

  /** What was written to the error stream of the process, in order. */
  readonly errors: string[] = [];

  readonly writeError = (text: string): void => {
    this.errors.push(text);
  };

  /** The kills armed outside Node.js, which a blocked event loop cannot stop. */
  watchdogs: readonly Watchdog[] = [];

  readonly killAfter = (milliseconds: number, line: string): Cancel => {
    const watchdog = { milliseconds, line };
    this.watchdogs = [...this.watchdogs, watchdog];
    return () => {
      this.watchdogs = this.watchdogs.filter(armed => armed !== watchdog);
    };
  };

  #whenPrimaryGone: readonly (() => void)[] = [];

  readonly onPrimaryGone = (listener: () => void): void => {
    this.#whenPrimaryGone = [...this.#whenPrimaryGone, listener];
  };

  /** The primary process is gone without stopping this worker: killed, or crashed. */
  primaryGone(): void {
    for (const listener of this.#whenPrimaryGone) {
      listener();
    }
  }

  constructor({
    isPrimary,
    cores = DEFAULT_CORES,
    systemBytes = DEFAULT_SYSTEM_BYTES,
    files = {},
  }: MockOptions) {
    this.cluster = new MockCluster(isPrimary);
    this.systemMemory = () => systemBytes;
    this.os = {
      availableParallelism: () => cores,
      cpus: () => ({ length: cores }),
    };
    this.readFile = file => {
      const text = files[file];
      if (text === undefined) {
        throw new Error(`ENOENT: ${file}`);
      }
      return text;
    };
  }
}

export interface LogLine {
  readonly level: string;
  readonly message: string;
  readonly meta?: Parameters<LogCallback>[2];
}

export class MockLog {
  readonly lines: LogLine[] = [];

  /** When set, the log function logs nothing and throws this. */
  failure: Error | undefined;

  #watchers: { readonly message: string; readonly seen: () => void }[] = [];

  readonly log: LogCallback = (level, message, meta) => {
    if (this.failure !== undefined) {
      throw this.failure;
    }
    this.lines.push(
      meta === undefined ? { level, message } : { level, message, meta },
    );
    for (const watcher of this.#watchers) {
      if (watcher.message === message) {
        watcher.seen();
      }
    }
  };

  /** Resolves when a line with this message is logged. */
  async waitFor(message: string): Promise<void> {
    await new Promise<void>(seen => {
      this.#watchers = [...this.#watchers, { message, seen }];
    });
  }

  /** Every message, in order. */
  get messages(): readonly string[] {
    return this.lines.map(line => line.message);
  }

  /** The messages of one level, in order. */
  at(level: string): readonly string[] {
    return this.lines
      .filter(line => line.level === level)
      .map(line => line.message);
  }
}

/** How a method of the test app ends: fine, with this error, or never. */
export type Outcome = Error | 'never' | 'ok';

async function settle(outcome: Outcome): Promise<void> {
  if (outcome === 'ok') {
    return;
  }
  if (outcome === 'never') {
    await new Promise<void>(() => {});
    return;
  }
  throw outcome;
}

/**
 * Has the shape of an Error and is not one. Code written in JavaScript can fail with any
 * value, and this is such a value that the type check lets a test pass on.
 */
export const NOT_AN_ERROR: Error = {
  name: 'NotAnError',
  message: 'only looks like an Error',
};

export interface Outcomes {
  readonly init?: Outcome;
  readonly dinit?: Outcome;
}

export interface TestApp extends Readonly<App> {
  /** The methods Daemonix has called, in order. */
  readonly calls: readonly string[];
}

/** An app whose methods return promises. */
export function asyncApp({
  init = 'ok',
  dinit = 'ok',
}: Outcomes = {}): TestApp {
  const calls: string[] = [];
  return {
    calls,
    init: async () => {
      calls.push('init');
      await settle(init);
    },
    dinit: async () => {
      calls.push('dinit');
      await settle(dinit);
    },
  };
}

/** An app whose methods call back. */
export function callbackApp({
  init = 'ok',
  dinit = 'ok',
}: Outcomes = {}): TestApp {
  const calls: string[] = [];
  return {
    calls,
    init: done => {
      calls.push('init');
      settle(init).then(() => {
        done();
      }, done);
    },
    dinit: done => {
      calls.push('dinit');
      settle(dinit).then(() => {
        done(null);
      }, done);
    },
  };
}

export const APP_STYLES = [
  ['an async app', asyncApp],
  ['a callback app', callbackApp],
] as const;

/**
 * A method of an app as code written in JavaScript can write it: nothing checks what it
 * passes to done, or what it returns.
 */
export type UntypedMethod = (
  done: (...values: readonly Unchecked[]) => void,
) => Unchecked;

export interface UntypedMethods {
  readonly init?: UntypedMethod;
  readonly dinit?: UntypedMethod;
}

function succeeds(done: () => void): void {
  done();
}

/** An app from code written in JavaScript. A method that is not given succeeds. */
export function untypedApp({
  init = succeeds,
  dinit = succeeds,
}: UntypedMethods): TestApp {
  return { calls: [], ...parseApp({ init, dinit }) };
}

/**
 * Node.js runs every promise callback that is waiting before it runs the callback of
 * setImmediate, so this resolves once those promise callbacks have run.
 */
export async function promiseCallbacksHaveRun(): Promise<void> {
  await new Promise<void>(resolve => {
    setImmediate(resolve);
  });
}

/** One of the two functions a `then` method is given: it settles the promise that waits. */
export type Settle = (value?: Unchecked) => void;

/**
 * A promise as code outside Daemonix can make it: a real Promise with a `then` of its own,
 * which can report more than once, report while it is called, or throw.
 */
export function promiseWithThen(then: Readonly<PropertyDescriptor>): object {
  return Object.defineProperty(Promise.resolve(), 'then', then);
}
