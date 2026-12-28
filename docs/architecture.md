# How daemonix is built

daemonix is a TypeScript library in `src`. It runs an app in a cluster of Node.js processes: one primary process,
which starts, watches and stops the others, and the workers, which run the app. It has no
runtime dependencies.

The same program runs in every process. `run()` finds out whether the process is the primary one or a worker, and does
the work of that role.

## The parts

| File                                          | What it holds                                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `src/index.ts`, `src/index.mts`               | What the package exports, for `require` and for `import`.                                          |
| `src/daemonix.ts`                             | The class `Daemonix`: `run()`, `stop()` and `waitForShutdown()`.                                   |
| `src/primary.ts`                              | The primary process: starts the workers, replaces the ones that stop, and shuts them down.         |
| `src/worker.ts`                               | A worker: runs `app.init()` and `app.dinit()`, and ignores the signals that must not end it.       |
| `src/lifecycle.ts`, `src/role.ts`             | Where a process is between `run()` and its end, and what both roles are given.                     |
| `src/config.ts`                               | The config: its checks, defaults and types. A config that is not valid throws.                     |
| `src/app.ts`, `src/contract.ts`               | What an app must look like, and what happens when it breaks the contract.                          |
| `src/outside.ts`, `src/callback.ts`           | Calls code from outside daemonix, and turns whatever it does into one outcome.                     |
| `src/messages.ts`, `src/to-primary.ts`        | The messages a worker sends to the primary process, each checked before use.                       |
| `src/validate.ts`                             | The checks of values from outside: one for each kind of value daemonix takes.                      |
| `src/cpu-count.ts`                            | How many CPUs the process may use, with the CPU limit of a container.                              |
| `src/memory-watch.ts`, `src/memory-trend.ts`  | Whether a worker must be replaced before its heap is full, from its recent readings.               |
| `src/old-space-limit.ts`                      | The heap limit a process was started with.                                                         |
| `src/memory-need.ts`                          | Whether the system has the memory that all the workers can need.                                   |
| `src/fatal.ts`, `src/thrown.ts`, `src/log.ts` | Uncaught exceptions, whatever was thrown as text, and a log function that cannot end the process.  |
| `src/system.ts`                               | The only file that calls Node.js itself: cluster, process, files and timers. Tests pass their own. |

## From start to stop

1. The constructor of `Daemonix` checks the app and the config, and throws when either is not valid.
2. `run()` in the primary process starts the workers. Each worker runs `app.init()` and reports when it has finished.
3. Each worker sends the primary process its memory use every 2 seconds. The primary process starts a replacement
   for a worker whose heap is heading for its limit, then stops the worker.
4. A worker that stops on its own is replaced after `workers.restartTimeout`.
5. On a signal to stop, the primary process sends SIGTERM to every worker, and each runs `app.dinit()`. Workers still
   running after `workers.shutdownTimeout` are killed, so shutdown always ends.

[How Daemonix works](how-it-works.md) describes each step in full.

## How it is built and shipped

The build compiles `src` into `dist`, with the type declarations:

```shell
npm run build
```

Only `dist`, `LICENSE`, `NOTICE` and `README.md` are
published. The release workflow publishes from GitHub Actions with npm provenance. `CONTRIBUTING.md` says how a change
gets there.
