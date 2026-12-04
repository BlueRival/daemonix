// The primary process: it starts the workers, replaces the ones that die, and stops them.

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

  // Worker processes that have been started and have not exited. cluster.workers is not
  // used for this: the cluster keeps listing a worker that has exited for as long as its
  // channel to the primary is open.
  #runningWorkers = 0;

  // True while this process is stopping to make room for a new primary process.
  #startsCopy = false;

  // Stops the timer that forces the shutdown. Empty until a shutdown has begun.
  #forceTimers: readonly Cancel[] = [];

  constructor(context: Context) {
    this.#context = context;
  }

  start(): Promise<void> {
    const { config, system } = this.#context;
    const target = this.#targetWorkerCount();
    system.cluster.on('fork', worker => {
      config.log('info', `worker ${pidOf(worker)} started`);
    });
    system.cluster.on('exit', worker => {
      this.#onWorkerExit(worker);
    });
    for (let started = 0; started < target; started += 1) {
      this.#fork();
    }
    return Promise.resolve();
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
    config.log('info', `auto worker count: ${target} (${cpus.source})`);
    return target;
  }

  #fork(): void {
    this.#runningWorkers += 1;
    this.#context.system.cluster.fork();
  }

  #onWorkerExit(worker: WorkerLike): void {
    const { config, lifecycle } = this.#context;
    this.#runningWorkers -= 1;
    if (!lifecycle.isShuttingDown) {
      this.#restartLater(worker);
      return;
    }
    config.log('info', `worker ${pidOf(worker)} shutdown`);
    if (this.#runningWorkers < 1) {
      this.#finish();
    }
  }

  #restartLater(worker: WorkerLike): void {
    const { config, lifecycle, system } = this.#context;
    const { restartTimeout } = config.workers;
    config.log(
      'warning',
      `worker ${pidOf(worker)} exited unexpectedly, restarting in ${restartTimeout}ms`,
    );
    system.after(restartTimeout, () => {
      // A shutdown that began while this timer ran has already signaled the workers. A
      // worker started now would never be told to stop.
      if (!lifecycle.isShuttingDown) {
        this.#fork();
      }
    });
  }

  #stopWorkers(status: 'restarting' | 'shutting_down'): void {
    const { config, lifecycle, system } = this.#context;
    lifecycle.set(status);
    this.#signalWorkers('SIGTERM');
    const cancelForce = system.after(config.workers.shutdownTimeout, () => {
      this.#force();
    });
    this.#forceTimers = [...this.#forceTimers, cancelForce];
    if (this.#runningWorkers < 1) {
      this.#finish();
    }
  }

  #signalWorkers(signal: KillSignal): void {
    const { config, system } = this.#context;
    for (const worker of Object.values(system.cluster.workers ?? {})) {
      if (worker !== undefined) {
        config.log('info', `signaled worker ${pidOf(worker)} with ${signal}`);
        worker.process.kill(signal);
      }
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
