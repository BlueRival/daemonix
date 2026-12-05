// The primary process: it starts the workers, replaces the ones that die, and stops them.
// A worker that dies, or that cannot be started, does not end this process.

import { availableCpus } from './cpu-count';
import { finishAndExit, type Context, type Role } from './role';
import type { Cancel, KillSignal, StopSignal, WorkerLike } from './system';

// With 'auto', never fewer than this: while one worker restarts, another still answers.
const MINIMUM_AUTO_WORKERS = 2;

const EXIT_OK = 0;

function pidOf(worker: WorkerLike): string {
  return String(worker.process.pid);
}

export class PrimaryRole implements Role {
  readonly #context: Context;

  // The workers that have been started and have not exited. cluster.workers is not used
  // for this: the cluster keeps listing a worker that has exited for as long as its channel
  // to the primary is open. Only this class changes the set.
  readonly #workers = new Set<WorkerLike>();

  // True while this process is stopping to make room for a new primary process.
  #startsCopy = false;

  // Stops the timer that forces the shutdown. Empty until a shutdown has begun.
  #forceTimers: readonly Cancel[] = [];

  constructor(context: Context) {
    this.#context = context;
  }

  start(): void {
    const { config, system } = this.#context;
    const target = this.#targetWorkerCount();
    system.cluster.on('fork', worker => {
      // The cluster reports a worker that could not be started here too.
      if (worker.process.pid !== undefined) {
        config.log('info', `worker ${pidOf(worker)} started`);
      }
    });
    system.cluster.on('exit', worker => {
      this.#onWorkerExit(worker);
    });
    for (let started = 0; started < target; started += 1) {
      this.#fork();
    }
  }

  terminate(signal: StopSignal): void {
    const { config, lifecycle } = this.#context;
    config.log('info', `primary process received ${signal} signal`);
    // A second request to stop means: now.
    if (lifecycle.isShuttingDown) {
      this.#startsCopy = false;
      this.#force();
      return;
    }
    this.#stopWorkers('shutting_down');
  }

  // After an uncaught exception the workers are still sound, so they stop gracefully. A
  // new primary process is started once they are gone, when the ports are free again.
  fail(): void {
    if (this.#context.lifecycle.isShuttingDown) {
      this.#force();
      return;
    }
    this.#startsCopy = true;
    this.#stopWorkers('restarting');
  }

  #targetWorkerCount(): number {
    const { config, system } = this.#context;
    if (config.workers.count !== 'auto') {
      return config.workers.count;
    }
    const cpus = availableCpus(system);
    const target = Math.max(MINIMUM_AUTO_WORKERS, cpus.count);
    config.log('info', `auto worker count: ${String(target)} (${cpus.source})`);
    return target;
  }

  #fork(): void {
    let worker: WorkerLike;
    try {
      worker = this.#context.system.cluster.fork();
    } catch (caught) {
      if (!(caught instanceof Error)) {
        throw caught;
      }
      this.#onStartFailed(caught);
      return;
    }
    this.#workers.add(worker);
    // Node.js reports a worker that could not be started after fork() has returned, so
    // this listener is in place before that.
    worker.on('error', error => {
      this.#onWorkerError(worker, error);
    });
  }

  #forkLater(): void {
    const { config, lifecycle, system } = this.#context;
    system.after(config.workers.restartTimeout, () => {
      // A shutdown that began while this timer ran has already signaled the workers. A
      // worker started now would never be told to stop.
      if (!lifecycle.isShuttingDown) {
        this.#fork();
      }
    });
  }

  #onWorkerExit(worker: WorkerLike): void {
    const { config, lifecycle } = this.#context;
    // A worker that could not be started left the set when its error was reported.
    if (!this.#workers.delete(worker)) {
      return;
    }
    if (lifecycle.isShuttingDown) {
      config.log('info', `worker ${pidOf(worker)} shutdown`);
      this.#finishWhenNoneIsLeft();
      return;
    }
    const { restartTimeout } = config.workers;
    config.log(
      'warning',
      `worker ${pidOf(worker)} exited unexpectedly, restarting in ${String(restartTimeout)}ms`,
    );
    this.#forkLater();
  }

  // A worker that could not be started has no process id. Every other error is about a
  // worker that runs: a signal or a message could not be sent to it.
  #onWorkerError(worker: WorkerLike, error: Error): void {
    const { config } = this.#context;
    if (worker.process.pid !== undefined) {
      config.log(
        'error',
        `worker ${pidOf(worker)} reported an error: ${error.message}`,
        error.stack,
      );
      return;
    }
    if (this.#workers.delete(worker)) {
      this.#onStartFailed(error);
      return;
    }
    config.log(
      'error',
      `a worker that could not be started reported an error: ${error.message}`,
      error.stack,
    );
  }

  // The cause is outside this process, for example no room for one more process. It may
  // pass, so the start is tried again the way a worker that died is replaced.
  #onStartFailed(error: Error): void {
    const { config, lifecycle } = this.#context;
    if (lifecycle.isShuttingDown) {
      config.log(
        'error',
        `a worker could not be started: ${error.message}`,
        error.stack,
      );
      this.#finishWhenNoneIsLeft();
      return;
    }
    const { restartTimeout } = config.workers;
    config.log(
      'error',
      `a worker could not be started, trying again in ${String(restartTimeout)}ms: ${error.message}`,
      error.stack,
    );
    this.#forkLater();
  }

  #stopWorkers(status: 'restarting' | 'shutting_down'): void {
    const { config, lifecycle, system } = this.#context;
    lifecycle.set(status);
    this.#signalWorkers('SIGTERM');
    const cancelForce = system.after(config.workers.shutdownTimeout, () => {
      this.#force();
    });
    this.#forceTimers = [...this.#forceTimers, cancelForce];
    this.#finishWhenNoneIsLeft();
  }

  #signalWorkers(signal: KillSignal): void {
    const { config, system } = this.#context;
    for (const worker of Object.values(system.cluster.workers ?? {})) {
      // A worker that could not be started has no process to signal.
      if (worker?.process.pid !== undefined) {
        config.log('info', `signaled worker ${pidOf(worker)} with ${signal}`);
        worker.process.kill(signal);
      }
    }
  }

  #finishWhenNoneIsLeft(): void {
    if (this.#workers.size === 0) {
      this.#finish();
    }
  }

  // Every worker has exited.
  #finish(): void {
    this.#context.config.log('info', 'workers exited, shutting down daemonix');
    for (const cancel of this.#forceTimers) {
      cancel();
    }
    this.#startCopy();
    finishAndExit(this.#context, EXIT_OK);
  }

  // The workers did not exit in time, or a second request to stop came in.
  #force(): void {
    const { process } = this.#context.system;
    this.#signalWorkers('SIGKILL');
    this.#startCopy();
    process.kill(process.pid, 'SIGKILL');
  }

  // The same command line this process was started with, Node.js options included.
  #startCopy(): void {
    const { config, system } = this.#context;
    if (!this.#startsCopy) {
      return;
    }
    this.#startsCopy = false;
    const { argv, execArgv, execPath } = system.process;
    config.log('info', 'starting a new primary process');
    system.startDetached(execPath, [...execArgv, ...argv.slice(1)]);
  }
}
