// What a process does as the primary or as a worker, and what both are given to do it.

import type { App } from './app';
import type { ResolvedConfig } from './config';
import type { Lifecycle } from './lifecycle';
import type { StopSignal, System } from './system';

export interface Context {
  readonly app: Readonly<App>;
  readonly config: ResolvedConfig;
  readonly system: System;
  readonly lifecycle: Lifecycle;
}

export interface Role {
  /** Starts the work of this process. run() reports back once this is done. */
  start(): Promise<void> | void;
  /** A signal, or stop(), asked this process to stop. */
  terminate(signal: StopSignal): void;
  /** An uncaught exception was logged: this process ends with the exit code of a failure. */
  fail(): void;
}

/**
 * A graceful shutdown is finished: everyone who waits for it is told, and then the process
 * exits. The exit comes one pass of the event loop later, so the code that waited runs
 * first. An exit in the same pass would end the process before that code ran.
 */
export function finishAndExit(
  { lifecycle, system }: Context,
  code: number,
): void {
  lifecycle.finish();
  system.after(0, () => {
    system.process.exit(code);
  });
}
