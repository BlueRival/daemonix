// Where Daemonix is between run() and the end of the process, and who waits for that end.

/**
 * stopped: before run(), and again once shutdown is finished.
 * running: started and not asked to stop.
 * shutting_down: asked to stop.
 * restarting: the primary process is stopping its workers to start a new primary process.
 */
export type Status = 'restarting' | 'running' | 'shutting_down' | 'stopped';

export class Lifecycle {
  #status: Status = 'stopped';
  #waiting: (() => void)[] = [];

  get status(): Status {
    return this.#status;
  }

  /** True from the moment a stop was asked for. Also true before run(). */
  get isShuttingDown(): boolean {
    return this.#status !== 'running';
  }

  set(status: Exclude<Status, 'stopped'>): void {
    this.#status = status;
  }

  /** Shutdown is finished: everyone who waits for it is told. */
  finish(): void {
    this.#status = 'stopped';
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const resolve of waiting) {
      resolve();
    }
  }

  /** Resolves when shutdown is finished, and at once when nothing is running. */
  whenStopped(): Promise<void> {
    if (this.#status === 'stopped') {
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      this.#waiting.push(resolve);
    });
  }
}
