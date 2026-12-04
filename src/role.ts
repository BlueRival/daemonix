// What a process does as the primary or as a worker, and what both are given to do it.

import type { App } from './app';
import type { ResolvedConfig } from './config';
import type { Lifecycle } from './lifecycle';
import type { StopSignal, System } from './system';

export interface Context {
  readonly app: App;
  readonly config: ResolvedConfig;
  readonly system: System;
  readonly lifecycle: Lifecycle;
}

export interface Role {
  /** Starts the work of this process. Resolves when run() may report back. */
  start(): Promise<void>;
  /** A signal, or stop(), asked this process to stop. */
  terminate(signal: StopSignal): void;
  /** An uncaught exception was thrown in this process. */
  fail(): void;
}
