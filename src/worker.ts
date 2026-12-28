// A worker process: it runs the app.

import { callApp, type Faults } from './app';
import { exitFailed, logUncaughtException, onBrokenContract } from './fatal';
import { INIT_FINISHED, memoryProfile } from './messages';
import type { Unchecked } from './validate';
import { finishAndExit, type Context, type Role } from './role';
import { IGNORED_SIGNALS, type StopSignal } from './system';
import { describeThrown } from './thrown';
import { sendToPrimary } from './to-primary';

const EXIT_OK = 0;
const EXIT_INIT_FAILED = 1;

// The kill from outside Node.js fires this long after the shutdown timeout, so a worker whose
// event loop runs ends itself at the timeout, and logs it, first. Either way the worker ends.
const BLOCKED_GRACE_MS = 1000;

// Often enough for the primary process to see the heap of a worker grow toward its limit
// in time to replace the worker. Reading and sending one profile costs the worker about
// 2 microseconds.
const MEMORY_PROFILE_PERIOD_MS = 2000;

export class WorkerRole implements Role {
  readonly #context: Context;
  readonly #faults: Faults;
  #exited = false;

  constructor(context: Context) {
    this.#context = context;
    this.#faults = {
      broken: error => {
        onBrokenContract(context, error);
      },
      uncaught: (thrown, where) => {
        if (logUncaughtException(context, thrown, where)) {
          this.fail();
        }
      },
    };
  }

  async start(): Promise<void> {
    const { app, config, system } = this.#context;
    // Without a listener, each of these would end the worker. Like SIGINT, they leave the
    // shutdown to the primary process.
    for (const signal of IGNORED_SIGNALS) {
      system.process.on(signal, () => {
        config.log('info', `worker process ignored ${signal} signal`);
      });
    }
    // Started before app.init(), so the primary process learns the heap limit of a worker
    // also when its init() never finishes.
    this.#sendMemoryProfile();
    const stopProfiles = system.every(MEMORY_PROFILE_PERIOD_MS, () => {
      this.#sendMemoryProfile();
    });
    system.onPrimaryGone(() => {
      // Nobody is left to receive a profile.
      stopProfiles();
      this.#onPrimaryGone();
    });
    try {
      config.log('info', 'starting app.init()');
      await callApp('init', app.init.bind(app), this.#faults);
      config.log('info', 'finished app.init()');
      this.#tellPrimaryInitFinished();
    } catch (caught) {
      this.#logFailure('app init err', caught);
      // No wait for those who wait for a shutdown: the app never ran.
      system.process.exit(EXIT_INIT_FAILED);
    }
  }

  // The primary process holds the time limit of init(), and stops its timer for this worker
  // when it gets this message. A message that is not sent costs the worker its life when the
  // time limit is up, so the cause is logged here, where it is known.
  #tellPrimaryInitFinished(): void {
    sendToPrimary(
      this.#context.system.process,
      INIT_FINISHED,
      (reason, stack) => {
        this.#logNotTold(reason, stack);
      },
    );
  }

  // A profile that does not arrive costs nothing but that one reading, and the next one
  // follows, so it is a warning and the worker keeps running.
  #sendMemoryProfile(): void {
    const { config, system } = this.#context;
    sendToPrimary(
      system.process,
      memoryProfile(system.memory()),
      (reason, stack) => {
        config.log(
          'warning',
          `could not send the memory profile of this worker to the primary process: ${reason}`,
          stack,
        );
      },
    );
  }

  #logNotTold(reason: string, stack?: string): void {
    this.#context.config.log(
      'error',
      `could not tell the primary process that app.init() finished, so it will end this worker when workers.initTimeout is up: ${reason}`,
      stack,
    );
  }

  terminate(signal: StopSignal): void {
    const { config } = this.#context;
    // Ctrl+C in a terminal signals the primary and its workers at once. The worker waits
    // for the SIGTERM the primary sends, so the primary stays in charge of the shutdown.
    if (signal === 'SIGINT') {
      config.log('info', 'worker process ignored SIGINT signal');
      return;
    }
    config.log('info', `worker process handling ${signal} signal`);
    this.#stop();
  }

  // Without its primary process, no one would stop this worker. It stops its app itself, the
  // way it does on the SIGTERM it would have received.
  #onPrimaryGone(): void {
    this.#context.config.log(
      'error',
      'the primary process is gone without stopping this worker, so it stops its app',
    );
    this.#stop();
  }

  #stop(): void {
    const { lifecycle } = this.#context;
    if (lifecycle.isShuttingDown) {
      return;
    }
    lifecycle.set('shutting_down');
    void this.#shutDown();
  }

  // The state of the worker is not known, so it ends at once, without app.dinit(). The
  // primary process starts a new worker in its place.
  fail(): void {
    exitFailed(this.#context);
  }

  async #shutDown(): Promise<void> {
    const { app, config, system } = this.#context;
    const { shutdownTimeout } = config.workers;
    // An app.dinit() that blocks the event loop stops the timer below too. Without the
    // kill from outside Node.js, such a worker would never end when its primary process is gone.
    const cancelKill = system.killAfter(
      shutdownTimeout + BLOCKED_GRACE_MS,
      `daemonix: app.dinit() blocked the event loop of worker ${String(system.process.pid)} past workers.shutdownTimeout (${String(shutdownTimeout)}ms), killing it`,
    );
    const cancelTimeout = system.after(shutdownTimeout, () => {
      config.log('warning', 'app.dinit() timed out, forcing shutdown');
      cancelKill();
      this.#exit();
    });
    try {
      config.log('info', 'starting app.dinit()');
      await callApp('dinit', app.dinit.bind(app), this.#faults);
      config.log('info', 'finished app.dinit()');
    } catch (caught) {
      this.#logFailure('app dinit err', caught);
    }
    cancelTimeout();
    cancelKill();
    this.#exit();
  }

  #exit(): void {
    if (this.#exited) {
      return;
    }
    this.#exited = true;
    finishAndExit(this.#context, EXIT_OK);
  }

  // The Error the app failed with. Reading the method from the app can throw too, and that
  // can be any value.
  #logFailure(what: string, failure: Unchecked): void {
    const { message, stack } = describeThrown(failure);
    this.#context.config.log('error', `${what}: ${message}`, stack);
  }
}
