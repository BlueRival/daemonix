// The primary process: it starts the workers, replaces the ones that die, and stops them.
// A worker that dies, or that cannot be started, does not end this process.

import { availableCpus } from './cpu-count';
import type { MemoryLimits } from './config';
import { memoryWarning } from './memory-need';
import { MemoryWatch, type MemoryJudgment } from './memory-watch';
import {
  asMemoryProfile,
  isInitFinished,
  type MemoryProfile,
} from './messages';
import type { Unchecked } from './parse';
import { exitFailed } from './fatal';
import { finishAndExit, type Context, type Role } from './role';
import type { Cancel, KillSignal, StopSignal, WorkerLike } from './system';
import { describeThrown, type Thrown } from './thrown';

// With 'auto', never fewer than this: while one worker restarts, another still answers.
const MINIMUM_AUTO_WORKERS = 2;

const EXIT_OK = 0;

function pidOf(worker: WorkerLike): string {
  return String(worker.process.pid);
}

const MIB = 1024 * 1024;
const PERCENT = 100;

function mib(bytes: number): string {
  return String(Math.round(bytes / MIB));
}

// For example: worker 100 old space is projected to reach 91% of its limit (910 of 1000 MiB)
// in 10 seconds. The percent is rounded down, so a heap shown at 90% has reached 90%.
function projection(worker: WorkerLike, judgment: MemoryJudgment): string {
  const { projectedBytes, limitBytes } = judgment;
  const percent = Math.floor((projectedBytes * PERCENT) / limitBytes);
  return `worker ${pidOf(worker)} old space is projected to reach ${String(percent)}% of its limit (${mib(projectedBytes)} of ${mib(limitBytes)} MiB) in 10 seconds`;
}

// The worker that is replaced for its memory, and whether it has been told to stop. Only
// one worker is replaced at a time: when every worker grows alike, replacing them all at
// once would leave the app with no worker that has finished app.init().
interface Retiring {
  readonly worker: WorkerLike;
  readonly stopped: boolean;
}

export class PrimaryRole implements Role {
  readonly #context: Context;

  // The workers that have been started and have not exited. cluster.workers is not used
  // for this: the cluster keeps listing a worker that has exited for as long as its channel
  // to the primary is open. Only this class changes the set.
  readonly #workers = new Set<WorkerLike>();

  // The timer of each worker whose app.init() has not finished. The primary process holds
  // this time limit and not the worker: an init() that blocks the event loop of the worker
  // also stops every timer the worker set. An entry leaves when the worker reports, when it
  // exits, or when a shutdown begins.
  readonly #initTimers = new Map<WorkerLike, Cancel>();

  // Stops the timer that forces the shutdown. Empty until a shutdown has begun.
  #forceTimers: readonly Cancel[] = [];

  // Undefined when workers.memory is false.
  readonly #memory: MemoryWatch<WorkerLike> | undefined;

  #retiring: Retiring | undefined;

  // An uncaught exception was logged: the shutdown ends with the exit code of a failure.
  #failed = false;

  // Every worker has exited, and only the exit of this process is left.
  #finished = false;

  constructor(context: Context) {
    this.#context = context;
    const limits: MemoryLimits | false = context.config.workers.memory;
    this.#memory = limits === false ? undefined : new MemoryWatch(limits);
  }

  start(): void {
    const { config, system } = this.#context;
    const target = this.#targetWorkerCount();
    this.#warnOfTooLittleMemory(target);
    system.cluster.on('fork', worker => {
      // The cluster reports a worker that could not be started here too. It has no process,
      // so there is no init() to wait for.
      if (worker.process.pid !== undefined) {
        config.log('info', `worker ${pidOf(worker)} started`);
        this.#startInitTimer(worker);
      }
    });
    system.cluster.on('message', (worker, message) => {
      this.#onMessage(worker, message);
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
      this.#force();
      return;
    }
    this.#stopWorkers();
  }

  // The workers are stopped gracefully first, so their app.dinit() runs, before this process
  // exits. Exiting at once would end them with it: Node.js ends a worker whose primary
  // process is gone, and in a container where this process is the first one, the kernel
  // kills every other process when it exits.
  fail(): void {
    const { lifecycle } = this.#context;
    // The workers are gone: only the exit is left.
    if (this.#finished) {
      exitFailed(this.#context);
      return;
    }
    // A second failure: this process cannot be trusted to wait any longer.
    if (this.#failed) {
      this.#force();
      return;
    }
    this.#failed = true;
    // A shutdown already going on ends with the exit code of the failure.
    if (!lifecycle.isShuttingDown) {
      this.#stopWorkers();
    }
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

  // A worker is started with the Node.js options of this process, and on the same system, so
  // its heap has the limit this process has.
  #warnOfTooLittleMemory(workers: number): void {
    const { config, system } = this.#context;
    const warning = memoryWarning({
      workers,
      heapLimitBytes: system.memory().oldSpaceLimitBytes,
      systemBytes: system.systemMemory(),
    });
    if (warning !== undefined) {
      config.log('warning', warning);
    }
  }

  #fork(): void {
    let worker: WorkerLike;
    try {
      worker = this.#context.system.cluster.fork();
    } catch (caught) {
      this.#onStartFailed(describeThrown(caught));
      return;
    }
    this.#workers.add(worker);
    // Node.js reports a worker that could not be started after fork() has returned, so
    // this listener is in place before that.
    worker.on('error', error => {
      this.#onWorkerError(worker, error);
    });
  }

  // A worker whose init() never finishes takes no work, and would count as running forever.
  // Ending it lets the exit of the worker replace it, the way a worker that died is replaced.
  #startInitTimer(worker: WorkerLike): void {
    const { config, system } = this.#context;
    const { initTimeout } = config.workers;
    const cancel = system.after(initTimeout, () => {
      this.#initTimers.delete(worker);
      config.log(
        'error',
        `worker ${pidOf(worker)} did not finish app.init() within ${String(initTimeout)}ms, killing it. If app.init() needs longer, raise workers.initTimeout.`,
      );
      this.#signal(worker, 'SIGKILL');
    });
    this.#initTimers.set(worker, cancel);
  }

  #onMessage(worker: WorkerLike, message: Unchecked): void {
    if (isInitFinished(message)) {
      this.#onInitFinished(worker);
      return;
    }
    const profile = asMemoryProfile(message);
    if (profile !== undefined) {
      this.#onMemoryProfile(worker, profile);
    }
  }

  // The heap of a worker is watched from here: during app.init() it grows for reasons that
  // end with init(), and the init timeout already limits that time.
  #onInitFinished(worker: WorkerLike): void {
    this.#stopInitTimer(worker);
    this.#memory?.watch(worker);
    const retiring = this.#retiring;
    // Any worker that finishes app.init() now takes the place of the one being replaced:
    // the replacement may itself have been replaced, after it failed to start.
    if (
      retiring === undefined ||
      retiring.stopped ||
      retiring.worker === worker
    ) {
      return;
    }
    this.#retiring = { ...retiring, stopped: true };
    this.#context.config.log(
      'info',
      `worker ${pidOf(worker)} finished app.init(), stopping worker ${pidOf(retiring.worker)}, which it replaces`,
    );
    this.#signal(retiring.worker, 'SIGTERM');
  }

  #onMemoryProfile(worker: WorkerLike, profile: MemoryProfile): void {
    const judgment = this.#memory?.judge(
      worker,
      profile,
      this.#context.system.now(),
    );
    if (judgment === undefined || judgment.verdict === 'none') {
      return;
    }
    if (judgment.verdict === 'restart') {
      this.#replaceForMemory(worker, judgment);
      return;
    }
    if (judgment.verdict === 'kill') {
      this.#killForMemory(worker, judgment);
      return;
    }
    this.#context.config.log(
      'error',
      `${projection(worker, judgment)}, right after app.init(). A new worker would start the same way, so it is not restarted for its memory. Raise its limit, with --max-old-space-size.`,
    );
  }

  // The replacement starts first, so the app never runs with fewer workers.
  #replaceForMemory(worker: WorkerLike, judgment: MemoryJudgment): void {
    const { config, lifecycle } = this.#context;
    if (this.#retiring !== undefined || lifecycle.isShuttingDown) {
      return;
    }
    config.log(
      'warning',
      `${projection(worker, judgment)}, starting a worker to replace it`,
    );
    // Set before the fork: the replacement can report app.init() finished at once.
    this.#retiring = { worker, stopped: false };
    this.#fork();
  }

  // SIGKILL and not SIGTERM: a heap this close to its limit can run out during app.dinit().
  #killForMemory(worker: WorkerLike, judgment: MemoryJudgment): void {
    this.#context.config.log(
      'error',
      `${projection(worker, judgment)}, killing it`,
    );
    this.#memory?.forget(worker);
    this.#signal(worker, 'SIGKILL');
  }

  #stopInitTimer(worker: WorkerLike): void {
    this.#initTimers.get(worker)?.();
    this.#initTimers.delete(worker);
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
    this.#stopInitTimer(worker);
    this.#memory?.forget(worker);
    // A worker that could not be started left the set when its error was reported.
    if (!this.#workers.delete(worker)) {
      return;
    }
    if (lifecycle.isShuttingDown) {
      config.log('info', `worker ${pidOf(worker)} shutdown`);
      this.#finishWhenNoneIsLeft();
      return;
    }
    if (this.#retiring?.worker === worker) {
      this.#onRetiredExit(this.#retiring);
      return;
    }
    const { restartTimeout } = config.workers;
    config.log(
      'warning',
      `worker ${pidOf(worker)} exited unexpectedly, restarting in ${String(restartTimeout)}ms`,
    );
    this.#forkLater();
  }

  // Its replacement was started already, so none is started for this exit.
  #onRetiredExit(retiring: Retiring): void {
    this.#retiring = undefined;
    const pid = pidOf(retiring.worker);
    if (retiring.stopped) {
      this.#context.config.log(
        'info',
        `worker ${pid} shutdown, replaced for its memory`,
      );
      return;
    }
    this.#context.config.log(
      'warning',
      `worker ${pid} exited unexpectedly, the worker that replaces it is already starting`,
    );
  }

  // A worker that could not be started has no process id. Every other error is about a
  // worker that runs: a signal or a message could not be sent to it.
  #onWorkerError(worker: WorkerLike, reported: Unchecked): void {
    const { config } = this.#context;
    const error = describeThrown(reported);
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
  #onStartFailed(error: Thrown): void {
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

  #stopWorkers(): void {
    const { config, lifecycle, system } = this.#context;
    lifecycle.set('shutting_down');
    // From here the shutdown timeout limits every worker, also one that is still starting.
    for (const cancel of this.#initTimers.values()) {
      cancel();
    }
    this.#initTimers.clear();
    this.#signalWorkers('SIGTERM');
    const cancelForce = system.after(config.workers.shutdownTimeout, () => {
      this.#force();
    });
    this.#forceTimers = [...this.#forceTimers, cancelForce];
    this.#finishWhenNoneIsLeft();
  }

  #signalWorkers(signal: KillSignal): void {
    const { workers } = this.#context.system.cluster;
    for (const worker of Object.values(workers ?? {})) {
      // A worker that could not be started has no process to signal.
      if (worker?.process.pid !== undefined) {
        this.#signal(worker, signal);
      }
    }
  }

  // A signal that cannot be sent to one worker is logged and not thrown: the other workers
  // still get theirs, and the shutdown goes on.
  #signal(worker: WorkerLike, signal: KillSignal): void {
    const { config } = this.#context;
    const pid = pidOf(worker);
    let sent: boolean;
    try {
      sent = worker.process.kill(signal);
    } catch (caught) {
      const { message, stack } = describeThrown(caught);
      config.log(
        'error',
        `worker ${pid} could not be signaled with ${signal}: ${message}`,
        stack,
      );
      return;
    }
    if (sent) {
      config.log('info', `signaled worker ${pid} with ${signal}`);
      return;
    }
    config.log(
      'warning',
      `worker ${pid} was not signaled with ${signal}: its process has exited, or the signal could not be sent`,
    );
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
    this.#finished = true;
    // After an uncaught exception the shutdown is not graceful: nothing that waits on
    // stop() or waitForShutdown() is told, and the process exits with the code of a failure.
    if (this.#failed) {
      exitFailed(this.#context);
      return;
    }
    finishAndExit(this.#context, EXIT_OK);
  }

  // The workers did not exit in time, or a second request to stop came in. The workers are
  // killed first: the operating system does not end the children of a process that exits,
  // so a worker left running would have no primary process. After a failure the process
  // exits with its exit code, so whatever started it learns that it failed.
  #force(): void {
    const { process } = this.#context.system;
    this.#signalWorkers('SIGKILL');
    if (this.#failed) {
      exitFailed(this.#context);
      return;
    }
    process.kill(process.pid, 'SIGKILL');
  }
}
