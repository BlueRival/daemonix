// Stand-ins for the parts of Node.js that Daemonix uses. Nothing here waits for time to
// pass: a test fires each timer and ends each worker process itself.

import { EventEmitter } from 'node:events';
import type { App } from '../../src/app';
import type { LogCallback } from '../../src/config';
import type {
  Cancel,
  ClusterLike,
  KillSignal,
  OsLike,
  ProcessLike,
  ReadFile,
  StopSignal,
  System,
  WorkerLike,
} from '../../src/system';

export const PRIMARY_PID = 1;
export const FIRST_WORKER_PID = 100;

export class FakeWorker implements WorkerLike {
  readonly pid: number;
  readonly signals: KillSignal[] = [];
  readonly process: WorkerLike['process'];

  constructor(pid: number) {
    this.pid = pid;
    this.process = {
      pid,
      kill: signal => {
        this.signals.push(signal);
        return true;
      },
    };
  }
}

export class FakeCluster extends EventEmitter implements ClusterLike {
  readonly isPrimary: boolean;
  readonly forked: FakeWorker[] = [];
  // As Node.js types it: the list may be absent, and so may an entry of it.
  workers: Record<string, FakeWorker | undefined> | undefined = {};

  constructor(isPrimary: boolean) {
    super();
    this.isPrimary = isPrimary;
  }

  fork(): FakeWorker {
    const worker = new FakeWorker(FIRST_WORKER_PID + this.forked.length);
    this.forked.push(worker);
    this.workers = { ...this.workers, [String(worker.pid)]: worker };
    this.emit('fork', worker);
    return worker;
  }

  /** The worker process ends, and the cluster stops listing it. */
  exit(worker: FakeWorker): void {
    this.workers = Object.fromEntries(
      Object.entries(this.workers ?? {}).filter(
        ([, listed]) => listed !== worker,
      ),
    );
    this.emit('exit', worker);
  }

  /** The worker process ends, and the cluster still lists it. */
  exitButStayListed(worker: FakeWorker): void {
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
}

export interface Kill {
  readonly pid: number;
  readonly signal: KillSignal;
}

export class FakeProcess extends EventEmitter implements ProcessLike {
  readonly pid = PRIMARY_PID;
  readonly execPath = '/usr/bin/node';
  readonly execArgv = ['--max-old-space-size=768'];
  readonly argv = ['/usr/bin/node', '/srv/app/server.js', '--port', '8080'];
  readonly kills: Kill[] = [];
  readonly exits: number[] = [];

  kill(pid: number, signal: KillSignal): boolean {
    this.kills.push({ pid, signal });
    return true;
  }

  exit(code: number): void {
    this.exits.push(code);
  }

  signal(signal: StopSignal): void {
    this.emit(signal);
  }

  throwUncaught(error: Error): void {
    this.emit('uncaughtException', error);
  }
}

interface Timer {
  readonly milliseconds: number;
  readonly callback: () => void;
}

export class FakeTimers {
  #waiting: readonly Timer[] = [];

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
      throw new Error(`no timer of ${milliseconds} ms is waiting`);
    }
    this.#waiting = this.#waiting.filter(waiting => waiting !== timer);
    timer.callback();
  }
}

export interface Detached {
  readonly command: string;
  readonly args: readonly string[];
}

export interface FakeOptions {
  readonly isPrimary: boolean;
  /** The cores of the host. */
  readonly cores?: number;
  /** The files that exist, by path. */
  readonly files?: Readonly<Record<string, string>>;
}

const DEFAULT_CORES = 4;

export class FakeSystem implements System {
  readonly cluster: FakeCluster;
  readonly process = new FakeProcess();
  readonly timers = new FakeTimers();
  readonly detached: Detached[] = [];
  readonly os: OsLike;
  readonly readFile: ReadFile;
  readonly after = this.timers.after;

  constructor({ isPrimary, cores = DEFAULT_CORES, files = {} }: FakeOptions) {
    this.cluster = new FakeCluster(isPrimary);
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

  readonly startDetached = (command: string, args: readonly string[]): void => {
    this.detached.push({ command, args });
  };
}

export interface LogLine {
  readonly level: string;
  readonly message: string;
  readonly meta?: Parameters<LogCallback>[2];
}

export class FakeLog {
  readonly lines: LogLine[] = [];
  #watchers: { readonly message: string; readonly seen: () => void }[] = [];

  readonly log: LogCallback = (level, message, meta) => {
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
  waitFor(message: string): Promise<void> {
    return new Promise<void>(seen => {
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

function settle(outcome: Outcome): Promise<void> {
  if (outcome === 'ok') {
    return Promise.resolve();
  }
  if (outcome === 'never') {
    return new Promise<void>(() => {});
  }
  return Promise.reject(outcome);
}

export interface Outcomes {
  readonly init?: Outcome;
  readonly dinit?: Outcome;
}

export interface TestApp extends App {
  /** The methods Daemonix has called, in order. */
  readonly calls: string[];
}

/** An app whose methods return promises. */
export function asyncApp({
  init = 'ok',
  dinit = 'ok',
}: Outcomes = {}): TestApp {
  const calls: string[] = [];
  return {
    calls,
    init: () => {
      calls.push('init');
      return settle(init);
    },
    dinit: () => {
      calls.push('dinit');
      return settle(dinit);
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
