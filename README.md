# Daemonix

[![Release](https://github.com/BlueRival/daemonix/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/daemonix/actions/workflows/release.yml)
[![Security](https://github.com/BlueRival/daemonix/actions/workflows/security.yml/badge.svg?branch=main)](https://github.com/BlueRival/daemonix/actions/workflows/security.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/daemonix/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/daemonix)
[![npm](https://img.shields.io/npm/v/daemonix)](https://www.npmjs.com/package/daemonix)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Daemonix runs a Node.js app as a cluster of worker processes on Linux and other Unix systems, and keeps the workers
running. It is a library: the entry point of your app creates it, and the process manager of your system, such as
systemd, Docker or Kubernetes, starts and stops that process. It is for servers that keep running, not for function
platforms such as AWS Lambda or Cloud Run functions, which call your code once per event and give the workers no
socket to share.

Daemonix:

- Starts one worker for each CPU, or the number you set, and counts the CPU limit of a container.
- Starts a new worker when one dies, and when the `init()` of your app does not finish in time.
- Turns SIGINT and SIGTERM into one orderly shutdown: each worker runs the `dinit()` of your app, within a time limit.
- Logs an uncaught exception and exits with code 1, so a failure is never hidden.
- Checks every value it is given, and refuses one that breaks its contract, with a message that says why.
- Asks nothing of your app but two methods: `init()` to start and `dinit()` to stop.

Daemonix is tested on Linux (x86 and arm64), macOS (Apple silicon and Intel) and FreeBSD. It is not tested on Windows
and does not support it.

If you want to understand how Daemonix works, see [Deep Dive on Daemonix](#deep-dive-on-daemonix).

## Version 4.x

Version 4 is Daemonix written in TypeScript, with a new interface. It needs Node.js 22.18.0 or newer.

What changes for your code when you move from version 3:

| Version 3                                                                                | Version 4                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `daemonix({ app: App, log, workers })`                                                   | `new Daemonix(new App(), { log, workers }).run()`                                                                                                                                                         |
| `const daemonix = require('daemonix')`                                                   | `const { Daemonix } = require('daemonix')`, or `import Daemonix from 'daemonix'`                                                                                                                          |
| You pass the App class. Daemonix creates an instance in each worker process.             | You pass an App instance. Your code creates it, so its constructor runs in every process, the primary included. Do the work in `init()`.                                                                  |
| The App constructor gets the environment name.                                           | Daemonix passes nothing to your app.                                                                                                                                                                      |
| `workers.count` defaults to 2.                                                           | `workers.count` defaults to `'auto'`.                                                                                                                                                                     |
| A count that is not valid becomes 1. A setting Daemonix does not know is ignored.        | A setting that is not valid, or that Daemonix does not know, throws when `new Daemonix()` runs. A count written as text, `'4'`, is not valid.                                                             |
| On an uncaught exception a worker runs `dinit()` and exits.                              | On an uncaught exception a worker exits at once with code 1, without `dinit()`.                                                                                                                           |
| `workers.restartOnException`                                                             | `exitOnUncaughtException`, at the top level of the config: it holds for the primary process as much as for the workers. The old name throws when `new Daemonix()` runs, and the error names the new one.  |
| On an uncaught exception the primary process stops the workers and exits with code 0.    | On an uncaught exception the primary process stops the workers, so each one runs `dinit()`, and then exits with code 1. Before 4.1.1 it exited at once, and its workers ended with it, without `dinit()`. |
| When the primary process is killed, Node.js ends each worker at once, without `dinit()`. | From 4.1.1, a worker whose primary process is killed runs `dinit()` and exits. From 4.1.3, it is killed even when its `dinit()` blocks its event loop.                                                    |
| Every falsy value passed to `done` reports success, such as `done(false)`.               | `done` takes no argument or `null` for success, and an `Error` for failure. Any other value, such as `done(false)` or `done('0')`, breaks the contract.                                                   |
| What a method returns, and how often it calls `done`, is not checked.                    | A method reports its outcome once, and one way. A method that breaks [the contract](#the-contract) ends its worker with exit code 1.                                                                      |
| `init()` has no time limit. A worker whose `init()` never reports stays as it is.        | `workers.initTimeout`, default 30000 ms. The primary process kills a worker whose `init()` has not finished by then, also one whose `init()` blocks its event loop, and starts a new one.                 |
| Nothing watches the memory of a worker.                                                  | `workers.memory`, on from 4.1.0. The primary process replaces a worker whose memory is projected to reach 90% of its limit, and kills one projected to reach 95%. `workers.memory: false` turns it off.   |
| Without a `log` function, Daemonix logs nothing.                                         | Without a `log` function, Daemonix logs only errors, to stderr, one JSON object per line. To log nothing, pass `log: () => {}`.                                                                           |
| Runs on Node.js 16 and newer.                                                            | Runs on Node.js 22.18.0 and newer.                                                                                                                                                                        |

[Uncaught Exceptions](#uncaught-exceptions) describes the two rows about an uncaught exception in full.

## Versions and Support

| Version | Branch    | npm tag    | What it gets                                                           |
| ------- | --------- | ---------- | ---------------------------------------------------------------------- |
| 4       | `main`    | `latest`   | New features and all fixes.                                            |
| 3       | `main_v3` | `latest-3` | Security fixes and fixes for serious bugs only, until its end of life. |

`npm install daemonix` installs version 4. `npm install daemonix@latest-3` installs the latest version 3.

The two versions share no git history after 3.2.5: no branch of one is ever merged into the other. A bug in both is
fixed in each, by a pull request of its own. The
[README of version 3](https://github.com/BlueRival/daemonix/blob/main_v3/README.md) describes version 3.

## Table of Contents

- [Versions and Support](#versions-and-support)
- [Basic Usage](#basic-usage)
- [Advanced Usage](#advanced-usage)
- [The Contract](#the-contract)
  - [Functions you pass to Daemonix](#functions-you-pass-to-daemonix)
  - [Why Daemonix is this strict](#why-daemonix-is-this-strict)
- [Uncaught Exceptions](#uncaught-exceptions)
- [Sizing CPU and Memory](#sizing-cpu-and-memory)
- [Comparison](#comparison)
  - [Feature Matrix](#feature-matrix)
  - [Why not PM2?](#why-not-pm2)
  - [Why not forever?](#why-not-forever)
  - [Why not naught?](#why-not-naught)
  - [Why not nodemon?](#why-not-nodemon)
  - [Why not the native `cluster` module?](#why-not-the-native-cluster-module)
  - [Why not just systemd, Docker, or Kubernetes?](#why-not-just-systemd-docker-or-kubernetes)
  - [Design Principles](#design-principles)
- [Deep Dive on Daemonix](#deep-dive-on-daemonix)
  - [Life-Cycle](#life-cycle)
  - [Signals Processing](#signals-processing)
- [Contribute](#contribute)
  - [Releases](#releases)

## Basic Usage

The minimum to have Daemonix manage your process is an app with the two methods `init()` and `dinit()`. Create an
instance of it, hand the instance to `new Daemonix()`, and call `run()`.

- `init()` runs in each worker process when it starts. It must not finish until the app is 100% online and ready to
  accept requests and work.
- `dinit()` runs in each worker process at graceful shutdown. It must not finish until the app is 100% ready for the
  process to exit.

`init()` and `dinit()` each take one of two forms:

- **Promise form:** no parameters, returns `Promise<void>`. Reject with an `Error` on failure.
- **Callback form:** one parameter, a Node.js style callback `done(error?: Error | null) => void`, and returns nothing.
  Call `done()` when finished, or `done(error)` on failure.

A method reports its outcome once, and one way. Daemonix holds it to that exactly. A value that is not an `Error`
where a failure belongs, such as `done('no database')`, a second call of `done`, or a method that returns a promise
and also calls `done`, ends the worker with exit code 1. [The Contract](#the-contract) has every rule, and the reason.

Your code creates the app instance, and your code runs in every process. So the constructor of the app runs in the
primary process too, where `init()` is never called. Keep the constructor empty of work: open connections and listen
on ports in `init()`.

TypeScript:

```typescript
import Daemonix, { type Types } from 'daemonix';

class MyApp implements Types.App {
  async init(): Promise<void> {
    // start the app: open connections, listen on ports
  }

  async dinit(): Promise<void> {
    // stop the app: finish open requests, close connections
  }
}

const daemonix = new Daemonix(new MyApp());

await daemonix.run();
```

JavaScript:

```javascript
const { Daemonix } = require('daemonix');

class MyApp {
  async init() {
    // start the app: open connections, listen on ports
  }

  async dinit() {
    // stop the app: finish open requests, close connections
  }
}

const daemonix = new Daemonix(new MyApp());

daemonix.run();
```

With this code, Daemonix starts one worker process for each CPU the process may use, and never fewer than two. If a
worker dies for any reason, Daemonix starts a new one 1000 ms later. This minimizes, and even removes, the need for
utilities like `forever`.

A worker gets up to 30000 ms to finish `init()`. A worker that takes longer exits, and Daemonix starts a new one.

When the primary process is told to stop, it gives each worker up to 30000 ms to finish `dinit()`.

### Loading Daemonix

`require` and `import` both work, and both give the same class.

| Your file                | How to load Daemonix                                                                |
| ------------------------ | ----------------------------------------------------------------------------------- |
| CommonJS, with `require` | `const { Daemonix } = require('daemonix')`                                          |
| ES module, with `import` | `import Daemonix from 'daemonix'`, or `import { Daemonix } from 'daemonix'`         |
| TypeScript               | `import { Daemonix, type Types } from 'daemonix'`. The types come with the package. |

## Advanced Usage

`new Daemonix(app, config)` takes a config that sets logging and worker behavior. Every setting is optional.

TypeScript:

```typescript
import Daemonix, { CONSTANTS, type Types } from 'daemonix';

class MyApp implements Types.App {
  async init(): Promise<void> {
    // start the app
  }

  async dinit(): Promise<void> {
    // stop the app
  }
}

const log: Types.LogCallback = (level, message, meta) => {
  // level is 'error', 'info' or 'warning'
  // message is always a string
  // meta is a stack trace as a string, or { pid: number }, or undefined
};

const workers: Types.WorkersConfig = {
  count: 'auto', // 'auto', or a whole number from 1 to 4096. default: 'auto'
  initTimeout: 30000, // milliseconds a worker gets to finish app.init() before it is killed and replaced. default: 30000
  memory: { restartAtPercent: 90, killAtPercent: 95 }, // or false to turn it off. default: { restartAtPercent: 90, killAtPercent: 95 }
  restartTimeout: 1000, // milliseconds to wait before a worker that died is replaced. default: 1000
  shutdownTimeout: 30000, // milliseconds a worker gets to finish app.dinit() before it is killed. default: 30000
};

const config: Types.Config = {
  log,
  exitOnUncaughtException: true, // false only for debugging. default: true
  workers,
};

const daemonix = new Daemonix(new MyApp(), config);

const type = await daemonix.run();
if (type === CONSTANTS.PROCESS_TYPES.PRIMARY) {
  // this is the primary process: the workers have been started
}

await daemonix.waitForShutdown();
```

JavaScript:

```javascript
const { Daemonix } = require('daemonix');

class MyApp {
  init(done) {
    // start the app, then call done
    done();
  }

  dinit(done) {
    // stop the app, then call done
    done();
  }
}

const daemonix = new Daemonix(new MyApp(), {
  log: function (level, message, meta) {
    // level is 'error', 'info' or 'warning'
    // message is always a string
    // meta is a stack trace as a string, or { pid: number }, or undefined
  },
  exitOnUncaughtException: true, // false only for debugging. default: true
  workers: {
    count: 'auto', // 'auto', or a whole number from 1 to 4096. default: 'auto'
    initTimeout: 30000, // milliseconds a worker gets to finish app.init() before it is killed and replaced. default: 30000
    memory: { restartAtPercent: 90, killAtPercent: 95 }, // or false to turn it off. default: { restartAtPercent: 90, killAtPercent: 95 }
    restartTimeout: 1000, // milliseconds to wait before a worker that died is replaced. default: 1000
    shutdownTimeout: 30000, // milliseconds a worker gets to finish app.dinit() before it is killed. default: 30000
  },
});

daemonix.run(function (error, type) {
  // type is daemonix.CONSTANTS.PROCESS_TYPES.PRIMARY or daemonix.CONSTANTS.PROCESS_TYPES.WORKER
});
```

A setting that is not valid, or a setting Daemonix does not know, throws an error when `new Daemonix()` runs. The
error names each setting and says what is wrong with it:

```
daemonix config is not valid:
  workers.count: expected 'auto' or a whole number from 1 to 4096
  workers.shutdownTimeout: Too small: expected number to be >=0
  Unrecognized key: "logs"
```

### Methods

Each method returns a promise when it is called without a callback, and returns nothing when it is given one.

A method takes a callback function, or no argument. Given anything else, such as `run('yes')`, the method throws a
`ContractError` and starts nothing. A callback gets `null` as its first argument when the method succeeded, and the
`Error` when it failed.

| Method              | What it does                                                                                     | When it reports back                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `run()`             | Starts Daemonix. The primary process starts the workers. Each worker process calls `app.init()`. | In the primary: when the workers have been started, without waiting for their `init()`. In a worker: when `init()` has finished. |
| `stop()`            | Stops Daemonix, as SIGTERM to the process does. In a worker process it stops only that worker.   | When the graceful shutdown is finished. The process exits right after.                                                           |
| `waitForShutdown()` | Nothing by itself: it waits.                                                                     | When the graceful shutdown is finished. The process exits right after. At once when Daemonix is not running.                     |

`run()` reports the kind of process: `CONSTANTS.PROCESS_TYPES.PRIMARY` (0) or `CONSTANTS.PROCESS_TYPES.WORKER` (1).
A callback gets it as its second argument.

- Daemonix runs once in a process. A second `run()` fails with an error.
- A worker in which `app.init()` fails logs the error and exits with code 1. The primary process starts a new worker
  after `workers.restartTimeout`.
- A worker in which `app.init()` has not finished after `workers.initTimeout` is killed by the primary process,
  which logs an error and starts a new worker after `workers.restartTimeout`.
- A worker whose memory grows toward its limit is replaced: the primary process starts a new worker, and stops the
  old one with SIGTERM once the new one has finished `app.init()`. See [workers.memory](#workersmemory-on-by-default).
- A worker in which `app.init()` or `app.dinit()` breaks [the contract](#the-contract) logs how and exits at once
  with code 1.
- A worker that cannot be started does not end the primary process, and `run()` does not report it. This happens,
  for example, when the system has no room for one more process. Daemonix logs the error at level `error` and tries
  again after `workers.restartTimeout`, until the worker starts.
- `stop()` before `run()` logs a warning and exits the process with code 0.
- After `stop()` or `waitForShutdown()` has reported, the code that waited runs, and then the process exits. Work
  that code starts and does not finish at once is cut off by the exit, so do the cleanup of your app in `dinit()`.
- A shutdown that is forced reports nothing: the process is killed. That is the primary process after a second
  signal to stop or after `workers.shutdownTimeout`.
- An uncaught exception reports nothing either: the process exits with code 1. A worker exits at once. The primary
  process first stops its workers, as [Uncaught Exceptions](#uncaught-exceptions) describes.
- A callback that throws, or that returns a promise that is rejected, is handled as an
  [uncaught exception](#uncaught-exceptions). The log line says which callback it was.
- When a worker is stopped by itself, with `stop()` or with SIGTERM to that worker, the primary process starts a new
  worker in its place.

### app

An instance with the methods `init` and `dinit`, as described in [Basic Usage](#basic-usage). Anything else throws an
error when `new Daemonix()` runs.

### config.log

A function that gets every line Daemonix logs. Since this is logging outside your app, and probably outside your
logging system, we recommend writing to stderr.

Without a log function, Daemonix logs through its own. It writes only the lines of level `error`, each to stderr as
one JSON object. Lines of level `info` and `warning` are not written; to see them, pass a log function.

```
{"source":"daemonix","level":"error","pid":4243,"message":"UNCAUGHT EXCEPTION: boom","stack":"Error: boom\n    at ..."}
```

`pid` is the id of the process that logged the line. A stack trace is in `stack`, inside the object, so every line on
stderr is one complete event.

Daemonix never runs without a log. To log nothing, pass a function that does nothing: `log: () => {}`.

A log function that fails does not stop Daemonix. When the function throws, or returns a promise that is rejected,
Daemonix writes the error and the line that was not logged to stderr, and carries on. Daemonix does not wait for a
promise that the function returns.

### config.workers

#### workers.count: default 'auto'

The number of worker processes: `'auto'`, or a whole number from 1 to 4096.

- A number is used as given.
- `'auto'` starts one worker for each CPU the process may use, and never fewer than 2.

`'auto'` finds the CPU count by itself. There is no setting for it, and the same code runs on a laptop, a virtual
machine, and a container:

1. If a CPU limit applies to the process, the limit is the count, rounded up. A limit of 2.5 CPUs counts as 3, and
   a limit of 0.5 CPU counts as 1. This is the limit set by Docker or Podman `--cpus`, Kubernetes
   `resources.limits.cpu`, systemd `CPUQuota=`, or an ECS task. Daemonix reads it from the Linux cgroup files, at every
   level from the process's own cgroup up to the root, and uses the smallest one.
2. If no limit applies, the count is the number of CPUs the process can run on, from
   [`os.availableParallelism()`](https://nodejs.org/api/os.html#osavailableparallelism).
3. A count of 1 becomes 2.

The count and what decided it are logged once at start, at level `info`: `auto worker count: 3 (cgroup quota)`.

Why two workers on auto even if the system only has 1 CPU? If your process dies due to an uncaught exception, you
don't want to take down your entire server. Having a minimum of two workers prevents this from happening. If you need
to scale differently, set a number.

[Sizing CPU and Memory](#sizing-cpu-and-memory) says how much CPU and memory to give the count that `'auto'` picks.

#### workers.initTimeout: default 30000

How long in ms a worker gets, from the moment its process starts, until `app.init()` has finished. The primary
process holds this limit. When it is up, the primary process logs an error and kills the worker with SIGKILL, without
`app.dinit()`, and starts a new worker after `workers.restartTimeout`. A whole number from 1 to 2147483647.

```
worker 4242 did not finish app.init() within 30000ms, killing it. If app.init() needs longer, raise workers.initTimeout.
```

Without this limit, a worker whose `init()` never finishes would stay as it is: it takes no work, and the primary
process counts it as running. The primary process holds the limit, and not the worker, because an `init()` that
blocks the event loop of its worker also stops every timer of that worker.

When `app.init()` has finished, the worker tells the primary process with this message, over the channel that the
cluster of Node.js opens between them:

```json
{ "daemonix": "app.init() finished" }
```

A `cluster.on('message')` or `worker.on('message')` listener of your app in the primary process receives this
message too. Node.js has no channel between the two processes that only Daemonix uses. So act only on messages your
app sent, and leave every other message alone:

```js
cluster.on('message', (worker, message) => {
  if (message?.type !== 'my-app-ready') {
    return; // not a message of this app, for example the one of Daemonix
  }
  // ...
});
```

There is no value that means no limit, and 0 is not valid. If it is normal for your application to take 30000ms or
longer to start, set this number higher. We recommend it to be set between 2x and 3x times expected start time.

#### workers.memory: on by default

The primary process replaces a worker before the worker runs out of memory, so that its `app.dinit()` runs and no
request is cut off by a crash. The default is `{ restartAtPercent: 90, killAtPercent: 95 }`. `false` turns it off.

```javascript
workers: {
  memory: { restartAtPercent: 90, killAtPercent: 95 }, // the default
}
```

Each is a whole number from 1 to 100 percent, and `restartAtPercent` must be lower than `killAtPercent`. Set one, and
the other keeps its default.

**What is measured.** A Node.js process runs out of memory when the old space of its heap is full: the part where
objects that live on are kept. So Daemonix measures how much of the old space is used, against the old space limit of
that worker.

**Where the limit comes from.** The limit is what
[`--max-old-space-size`](https://nodejs.org/api/cli.html#--max-old-space-sizesize-in-mib) or
[`--max-old-space-size-percentage`](https://nodejs.org/api/cli.html#--max-old-space-size-percentagepercentage) sets,
in `NODE_OPTIONS` or on the command line of the worker. When both are set, the percentage wins, as it does in
Node.js. Without either, it is the heap limit V8 reports, which is the limit Node.js picked plus a small part for new
objects. Other ways of setting the heap size, such as `--max-heap-size` or `v8.setFlagsFromString()`, are not read:
then too the heap limit V8 reports is used. [Sizing CPU and Memory](#sizing-cpu-and-memory) says how much memory the
machine needs for the limits Node.js picks.

**How the primary process decides.** Each worker sends the primary process a memory profile when it starts, and
every 2 seconds after. Once a worker has finished `app.init()`, the primary process draws a line through the readings
of the last 30 seconds and projects where it will be 10 seconds later. It needs 5 readings first, so the first
projection comes about 8 seconds after `app.init()` has finished. The line is the median of the slopes between each
pair of readings, so that one high reading just before a garbage collection does not move it.

| Projection                                                                | What the primary process does                                                                                                                                                      | Level     |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| At or above `restartAtPercent`, twice in a row                            | Starts a new worker. When any worker then finishes `app.init()`, it stops the old one with SIGTERM, so `app.dinit()` runs. The app keeps its number of workers while this happens. | `warning` |
| At or above `killAtPercent`, once                                         | Kills the worker with SIGKILL, without `app.dinit()`, and starts a new worker after `workers.restartTimeout`, as for a worker that died.                                           | `error`   |
| At or above `restartAtPercent` in the first projection after `app.init()` | Does not restart the worker for its memory: a new worker would start the same way. The kill above still applies.                                                                   | `error`   |

```
worker 4242 old space is projected to reach 91% of its limit (1398 of 1536 MiB) in 10 seconds, starting a worker to replace it
worker 4250 finished app.init(), stopping worker 4242, which it replaces
worker 4242 shutdown, replaced for its memory
worker 4242 old space is projected to reach 96% of its limit (1475 of 1536 MiB) in 10 seconds, killing it
worker 4242 old space is projected to reach 92% of its limit (1414 of 1536 MiB) in 10 seconds, right after app.init(). A new worker would start the same way, so it is not restarted for its memory. Raise its limit, with --max-old-space-size.
```

Daemonix's own log function writes only the lines of level `error`. To see the lines of level `warning` and `info`
above, pass a [log function](#configlog).

Only one worker is replaced at a time. When every worker grows alike, replacing them all at once would leave the app
with only new workers, all starting together.

**What it does not catch.** The line follows steady growth. Memory that jumps all at once, such as one very large
allocation, can run out before the line has turned. And memory outside the heap does not count: Buffers, and the
memory of the process as the operating system sees it, are in the profile, but no limit applies to them.

**The cost.** On one Mac with Node.js 26, reading the profile takes 2 to 3 microseconds and sending it about 1 more,
every 2 seconds in each worker. The primary process spends about 2 microseconds on each profile it receives.

**The message.** The profile goes over the channel that the cluster of Node.js opens between the worker and the
primary process, like the message of `app.init()` above, so a `cluster.on('message')` listener of your app sees it
too. All numbers are bytes:

```json
{
  "daemonix": "worker memory",
  "heapUsedBytes": 21504000,
  "heapLimitBytes": 1711276032,
  "oldSpaceUsedBytes": 18350080,
  "oldSpaceLimitBytes": 1610612736,
  "externalBytes": 1622016,
  "residentBytes": 61865984
}
```

#### workers.restartTimeout: default 1000

If a worker process exits unexpectedly, this is how long in ms Daemonix waits before starting a new one. It waits the
same time before it tries again to start a worker that could not be started. A whole number from 0 to 2147483647.

#### workers.shutdownTimeout: default 30000

When Daemonix shuts down, this is how long in ms it waits for a worker to exit. The worker exit time is almost
entirely dependent on your `app.dinit()` method finishing; the Daemonix overhead for shutdown handling is << 1ms. A
whole number from 0 to 2147483647.

If it is normal for your application to take 30000ms or longer to shutdown, set this number higher. We recommend it to
be set between 2x and 3x times expected shutdown time.

The same limit holds after an uncaught exception in the primary process: it kills the workers still running when the
time is up, and exits with code 1. The limit also holds when a worker stops its app because its primary process is
gone: a `/bin/sh` process that the worker starts kills it 1 second after the limit, even when `dinit()` blocks its event loop.

Docker and Kubernetes stop a container by sending SIGTERM to its first process, the primary process of Daemonix, and
SIGKILL to every process in it when their grace period is up. Set that grace period longer than
`workers.shutdownTimeout`, or a `dinit()` that is still running is cut off. Docker waits 10 seconds by default for a
Linux container, which is shorter than the default of this limit: set `--stop-timeout` on `docker run`, or `-t` on
`docker stop`. Kubernetes waits 30 seconds by default: set `terminationGracePeriodSeconds` in the spec of the pod.

OpenRC stops a service of `supervise-daemon` the same way: SIGTERM to the primary process, and SIGKILL 5 seconds later
by default. Set `retry` in the service script to a time longer than `workers.shutdownTimeout`, for example
`retry="SIGTERM/60"`.

launchd on macOS stops a daemon the same way, and sends SIGKILL `ExitTimeOut` seconds after SIGTERM. Its manual gives
the default only as "system-defined". Set `ExitTimeOut` in the property list to a time longer than
`workers.shutdownTimeout`, for example 60.

s6-rc of s6-overlay stops a longrun with SIGTERM, and sends SIGKILL only when the service has a `timeout-kill` file.
Set it longer than `workers.shutdownTimeout`, or leave it out.

supervisord stops a program with its `stopsignal`, SIGTERM by default, and sends SIGKILL `stopwaitsecs` seconds later,
10 by default. Set `stopwaitsecs` longer than `workers.shutdownTimeout`, for example 60.

### config.exitOnUncaughtException: default true

With `true`, a process exits with code 1 on an uncaught exception, as [Uncaught Exceptions](#uncaught-exceptions)
describes. The setting holds for the primary process and for every worker.

This should only be set to `false` for testing and debugging. NEVER release production code with this set to `false`.
Only set this to `false` if you have an uncaught exception firing and you are trying to debug application state
without the process exiting. Daemonix logs a warning at level `error` at the start and at every uncaught exception
while it is `false`.

In version 3 this setting was `workers.restartOnException`.

## The Contract

Daemonix holds the code it is given to an exact contract. It does not make a wrong value fit, and it does not guess
what the code meant. A method of your app that breaks the contract ends its worker: Daemonix logs what the method did
and what the contract takes, and the worker exits at once with code 1.

`init()` and `dinit()` each report their outcome once, and one way:

| Form     | The method                                     | Success                                     | Failure                                    |
| -------- | ---------------------------------------------- | ------------------------------------------- | ------------------------------------------ |
| Promise  | returns a `Promise`                            | The promise resolves with no value.         | The promise is rejected with an `Error`.   |
| Callback | returns nothing, and calls `done` exactly once | `done()`, `done(null)` or `done(undefined)` | `done(error)`, where `error` is an `Error` |

In both forms a method may throw an `Error` before it has reported. That is a failure too.

A `Promise` is the built-in one of Node.js, which is what an `async` function returns. A promise of another library,
or any other object with a `then` method, is not one. A built-in promise reports once. Daemonix does not rely on that:
it counts, and a second report from a promise breaks the contract the same way a second call of `done` does.

Each of these breaks the contract:

| What the method does                                                    | Example                                                 |
| ----------------------------------------------------------------------- | ------------------------------------------------------- |
| Calls `done` with a value that is not `undefined`, `null` or an `Error` | `done('0')`, `done(false)`, `done('no database')`       |
| Calls `done` more than once                                             | `done(); done();`                                       |
| Returns a value that is neither a `Promise` nor nothing                 | `init(done) { return server.listen(8080, done); }`      |
| Returns a promise and also calls `done`                                 | `async init(done) { await connect(); done(); }`         |
| Returns a promise that resolves with a value                            | `init() { return Promise.all([connect(), listen()]); }` |
| Rejects its promise with a value that is not an `Error`                 | `async init() { throw 'no database'; }`                 |
| Returns a promise that reports its outcome more than once               | a promise whose `then` method was replaced              |
| Throws a value that is not an `Error`                                   | `init(done) { throw 'no database'; }`                   |

Arguments to `done` after the first are not looked at, so `connect(done)` works with a `connect` that calls back
with `(error, result)`.

Daemonix logs a broken contract at level `error`. The message says what the method did, and what the contract takes:

```
daemonix contract broken: app.init() called done with '0'. done takes no argument or null for success, or an Error for failure.
```

The line carries the stack trace of a `ContractError` as `meta`. For a wrong call of `done`, that stack trace leads to
the line of your code that made the call.

Then the worker exits at once with code 1, without `dinit()`. The primary process starts a new worker after
`workers.restartTimeout`, as it does for every worker that exits. A fault in the code is in the new worker too, so
Daemonix logs the same line each time, until the code is fixed. `exitOnUncaughtException` does not change any of this.

A method that throws after it has called `done` has already reported its outcome. Daemonix handles what it throws as
an [uncaught exception](#uncaught-exceptions), and the message says where it came from:
`UNCAUGHT EXCEPTION in app.init() after it called done: ` followed by the message of the error.

Daemonix cannot tell a method that never reports from one that is slow, so each method has a time limit:
`workers.initTimeout` for `init()`, and `workers.shutdownTimeout` for `dinit()`. When the time is up, the worker
ends: the primary process kills it after `init()`, and it exits with code 0 after `dinit()`.

In TypeScript the compiler refuses most of this before the code runs, when the app is typed as `Types.App`: a wrong
value passed to `done`, and a method that returns a wrong value or a promise of one, do not compile. The compiler does
not see a second call of `done`, or a method that returns a promise and also calls `done`. Daemonix checks every rule
while the code runs, for apps written in JavaScript and for what the compiler cannot see.

### Functions you pass to Daemonix

Daemonix trusts no function it is given. It calls each one inside a trap. Whatever the function throws, and whatever
becomes of a promise it returns, has one outcome, and Daemonix decides it:

| Function                                                     | When it throws, or its promise is rejected                                                                     |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `app.init()` and `app.dinit()`                               | An `Error` is a failure of the method. Any other value breaks the contract, as described above.                |
| `config.log`                                                 | Daemonix writes the error and the line that was not logged to stderr, and carries on.                          |
| A callback given to `run()`, `stop()` or `waitForShutdown()` | Daemonix handles it as an [uncaught exception](#uncaught-exceptions). The log line says which callback it was. |

`run()`, `stop()` and `waitForShutdown()` take a callback function, or no argument. Given anything else, the method
throws a `ContractError` before it starts anything:

```
daemonix contract broken: run() was called with 'yes'. run() takes a callback function, or no argument.
```

A callback that throws, or that returns a promise that is rejected, gets this line in the log, with its stack trace:

```
UNCAUGHT EXCEPTION in the callback given to run(): no database
```

Daemonix does not wait for a callback, and it does not look at a value the callback returns.

In TypeScript a wrong argument to `run()`, `stop()` or `waitForShutdown()` does not compile.

### Why Daemonix is this strict

Daemonix is strict because we care whether your app stays up.

- The interface is small: two methods, and one way to report from each. It is easy to use correctly.
- Code that passes the text `'0'` where nothing or an `Error` belongs has a fault. The fault is there whether
  Daemonix reports it or not, and it will fail somewhere else, later, where it is harder to find.
- A tool that accepts a wrong value has to guess what it means. Is `done('0')` a success or a failure? Either guess
  is wrong for someone: a worker that failed to start is treated as running, or a worker that started is replaced.
- So Daemonix does not guess. It stops at the first wrong value, names the value, and says what belongs there. You
  see the fault the first time the code runs, not weeks later in production.

Daemonix cannot make up for faults in the code it runs, and it does not pretend to. What it can do is refuse to hide
them.

## Uncaught Exceptions

After an uncaught exception the state of a process is not known. Daemonix logs the exception and ends the process with
exit code 1. It does not start the process again.

| Where the exception is thrown | What Daemonix does                                                                                                                                                                 | What happens next                                                       |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| A worker process              | Logs the exception. Exits the worker at once with code 1, without `app.dinit()`.                                                                                                   | The primary process starts a new worker after `workers.restartTimeout`. |
| The primary process           | Logs the exception. Sends SIGTERM to every worker, so each one runs `app.dinit()`. Waits for them up to `workers.shutdownTimeout`, kills any still running, and exits with code 1. | Whatever started Daemonix gets exit code 1.                             |

The line Daemonix logs has the level `error`, the message `UNCAUGHT EXCEPTION: ` followed by the message of the error,
and the stack trace as `meta`. JavaScript can throw any value. When the value is not an Error, the message shows the
value, as in `UNCAUGHT EXCEPTION: a value that is not an Error was thrown: null`, and there is no stack trace.

Daemonix catches an exception itself where code it was given throws and nothing else can take the exception: a
method of the app that throws after it called `done`, and a callback given to `run()`, `stop()` or
`waitForShutdown()` that throws or returns a promise that is rejected. It handles that exception the same way, and
the message says where it was thrown:

```
UNCAUGHT EXCEPTION in app.init() after it called done: no database
UNCAUGHT EXCEPTION in the callback given to run(): no database
```

A worker exits as soon as the log function returns, and the primary process as soon as its workers have exited.
Daemonix does not wait for a log function that writes later: one that collects lines and writes them in batches, or
that returns a promise, can lose this line. Daemonix's own log function writes the line before it returns. The one case in which part of it is lost: stderr is a pipe or a socket,
and its reader is so far behind that there is no room left for the line.

**A worker process.** `app.dinit()` is not called, because code that has just failed in an unknown way cannot be
trusted to clean up. Requests the worker was handling are cut off. The other workers keep answering.

**The primary process.** The workers did not fail, so they stop the way they do on a shutdown: each one runs
`app.dinit()` and finishes the requests it was handling. The primary process starts no new workers while it waits.
It never leaves a worker running without it: the operating system does not end the children of a process that exits,
so the primary process kills every worker still running when `workers.shutdownTimeout` is up, and only then exits. A
second uncaught exception, or a signal to stop, while it waits means stop now: it kills the workers and exits with
code 1.

Daemonix does not keep the primary process running: that is the job of whatever started Daemonix, such as systemd or
a container runtime. Set it to start Daemonix again after a failure: `Restart=on-failure` for systemd,
`--restart on-failure` for Docker, `supervisor=supervise-daemon` for OpenRC, `daemon -r` in the rc.d script on
FreeBSD, `KeepAlive` with `SuccessfulExit` false for launchd. Each takes exit code 1 as a failure. A longrun of
s6-overlay needs no setting: s6 starts it again after every exit. Nor does a program of supervisord: its default
`autorestart=unexpected` with `exitcodes=0` starts it again after exit code 1.

**A primary process that is killed.** A primary process killed with SIGKILL, for example by the kernel when the
system runs out of memory, can do nothing more. Each worker sees its channel to the primary process close, logs it at
level `error`, runs `app.dinit()` within `workers.shutdownTimeout`, and exits. A worker whose `app.dinit()` blocks its
event loop cannot run a timer, so a `/bin/sh` process that the worker starts writes why to stderr and kills it with SIGKILL 1
second after `workers.shutdownTimeout`. One case is out of reach: in a container
where the primary process is the first process, PID 1, the kernel kills every other process in the container when it
exits, so the workers end without `app.dinit()`. The same holds under an init process that exits with its child, such
as tini, which `docker run --init` starts as PID 1, or dumb-init.

With `exitOnUncaughtException: false`, nothing of this happens: the exception is logged and the process keeps
running.

## Sizing CPU and Memory

### How many processes

Too little CPU is harmless. A process that gets less CPU than it wants keeps working, only slower. Nothing fails, and
nothing has to be configured.

A Node.js process runs your JavaScript on one thread, so it uses about one CPU core and no more. Capacity comes from
running more processes.

| Rule                             | Why                                                                         |
| -------------------------------- | --------------------------------------------------------------------------- |
| One Node.js process per CPU core | Fewer leaves cores idle. More makes processes wait for each other.          |
| At least 2 processes             | When one dies, the other keeps answering while Daemonix restarts the first. |

`workers.count: 'auto'` applies both rules for you: one worker for each CPU given to the machine or container,
rounded up, and at least 2.

| CPUs given to the machine or container | Workers `'auto'` starts |
| -------------------------------------: | ----------------------: |
|                                    0.5 |                       2 |
|                                      1 |                       2 |
|                                      2 |                       2 |
|                                    2.5 |                       3 |
|                                      4 |                       4 |
|                                      8 |                       8 |

Two workers on half a CPU share what there is. The second adds no capacity, but it keeps the app answering when the
first one dies.

### How much memory

Too little memory is harmful. Nothing slows a process down as it uses more memory. When the machine runs out, the
system kills processes, or the whole container, and the entire app can go down.

Sizing memory for Node.js is complicated, because it is circular. Node.js limits how much memory each process may
use, and it sets that limit from how much memory the machine has. So the memory you need depends on the limit, and
the limit depends on the memory you give. Change one, and the other changes with it.

The simple calculation breaks the circle. It gives every worker the most memory that Node.js allows any process,
whatever the size of the machine: **4.5 GB for each worker, plus 1 GB for the operating system and the control
process.**

| Workers | Memory |
| ------: | -----: |
|       2 |  10 GB |
|       4 |  19 GB |
|       8 |  37 GB |
|      16 |  73 GB |

That is always enough. On a machine below 15 GB it is more than the workers can use, because there Node.js limits
each process to less. With 2 workers, for example, the calculation gives 10 GB, and the workers can use 6 GB of it.
The rest is the price of not having to work out the exact number.

If memory is constrained and you need to be more precise, use the tables below to find the exact minimums.

#### Advanced: the exact minimums

Node.js decides how large the heap of each process may grow by the size of the machine, not by how many processes
run on it. Each worker also needs about 500 MB outside its heap.

| The machine or container has | Each process may grow its heap to | So each worker needs |
| ---------------------------- | --------------------------------: | -------------------: |
| Less than 15 GB (small)      |                              2 GB |               2.5 GB |
| 15 GB or more (large)        |                              4 GB |               4.5 GB |

Find your number of workers, and pick a small or a large machine. The numbers include 1 GB for the operating system
and the control process.

| CPUs | Workers | Small machine: memory needed | Large machine: memory needed |
| ---: | ------: | ---------------------------- | ---------------------------- |
|  1-2 |       2 | 6 GB                         | 15 GB or more                |
|    3 |       3 | 9 GB                         | 15 GB or more                |
|    4 |       4 | 11 GB                        | 19 GB or more                |
|    5 |       5 | 14 GB                        | 24 GB or more                |
|    6 |       6 | Does not fit                 | 28 GB or more                |
|    8 |       8 | Does not fit                 | 37 GB or more                |
|   12 |      12 | Does not fit                 | 55 GB or more                |
|   16 |      16 | Does not fit                 | 73 GB or more                |

- **Small machine:** give it the memory shown, up to 14 GB. More than shown is safe, but the workers cannot use it.
- **Large machine:** give it at least the memory shown. A large machine with less is not safe. For example, 4 workers
  on 16 GB: each may grow to 4 GB, and with 500 MB each and 1 GB for the system they need 19 GB.
- **Does not fit:** 6 workers or more need more memory than a small machine can have.

## Comparison

There are a lot of ways to keep a Node.js process alive. Daemonix is intentionally **not** trying to be most of
them. This section is an honest comparison with the tools people most commonly reach for, and why we believe
Daemonix is a better fit for modern, cloud-native, [12-factor](https://12factor.net) Node.js services.

The short version: Daemonix is a **library** that does **one thing well**. It turns your `App` class into a
well-behaved POSIX process tree with clustering, graceful shutdown, and crash recovery. It does not deploy your
code, monitor your code, watch your files, rotate your logs, manage your env vars, or pretend to be an init
system. Your container orchestrator, your CI/CD, and your OS already do those things, and they do them better.

**The intended combination is Daemonix _plus_ an execution system** (systemd, Docker, Kubernetes, ECS, Nomad,
Cloud Run, App Engine, etc.). Daemonix manages the daemon from the process inward: clustering, signal
coherence, graceful `dinit()`, crash recovery. The execution system manages the daemon from the process
outward: knowing when to start it on boot, restarting the host or container, draining traffic, scaling, and
stopping it on shutdown. Neither layer should try to do the other's job. The feature matrix below has a column
for that combination, and it is the column you should be aiming for.

A well-architected system puts each concern at the layer that owns it, and only at that layer. Orchestration
("is this host alive, should this container be running, drain traffic, scale out") lives _outside_ the
process, because that is the only place it can be observed and acted on. In-process concerns ("how do I
cluster this Node.js runtime across CPU cores, how do I funnel POSIX signals into a single coherent shutdown
event, how do I run my app's `dinit()` before the kernel kills me") live _inside_ the process, because that
is the only place they can be observed and acted on. Collapsing all of these concerns into a single layer,
the way PM2, forever, and naught try to, is the wrong architectural choice: it duplicates work the
orchestrator already does, hides the real workers from the layer that is supposed to supervise them, and
couples your deployment story to a tool that has no business being in that conversation.

The pairing that _is_ correct is POSIX signal handling plus Node.js clustering. Those two are genuinely
intertwined and cannot be cleanly decoupled: the cluster primary is the only thing that can fan a single OS
signal out to N workers in a deterministic order, and the worker-side signal trap is the only thing that can
escalate from "graceful `dinit()`" to "forced exit" on a bounded timeout. Daemonix wraps exactly that pair,
and nothing else. It is the minimal surface area required to handle either concern correctly, which is why
handling them together is not scope creep. It is the smallest honest unit of work at this layer.

### Feature Matrix

![Yes](https://img.shields.io/badge/Yes-2ea043) supported, first-class. ![Partial](https://img.shields.io/badge/Partial-0969da) partial, awkward or opinionated. ![No](https://img.shields.io/badge/No-d1242f) not supported. Not a goal: out of scope on purpose.

| Concern                                                           | **Daemonix**                                                                                                                  | **Orchestrator (systemd / Docker / k8s)**                                                                                   | **Daemonix + Orchestrator**                                                                   | PM2                                                                                 | forever                                                 | naught                                                  | nodemon                                                 | native `cluster`                                                                    |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Pure library (no global install, no daemon binary)                | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | ![No](https://img.shields.io/badge/No-d1242f)                                                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![No](https://img.shields.io/badge/No-d1242f)                                       | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     |
| Single, narrow responsibility (SRP)                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                             | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![No](https://img.shields.io/badge/No-d1242f)                                       | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     |
| Multi-CPU clustering with auto worker count                       | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | ![No](https://img.shields.io/badge/No-d1242f)                                                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     | ![No](https://img.shields.io/badge/No-d1242f)           | ![Yes](https://img.shields.io/badge/Yes-2ea043)         | ![No](https://img.shields.io/badge/No-d1242f)           | ![Partial (manual)](https://img.shields.io/badge/Partial%20%28manual%29-0969da)     |
| Coherent POSIX signal handling (SIGINT/SIGTERM funneled)          | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | ![Partial](https://img.shields.io/badge/Partial-0969da)                                                                     | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![Partial](https://img.shields.io/badge/Partial-0969da)                             | ![No](https://img.shields.io/badge/No-d1242f)           | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)                                       |
| Graceful shutdown lifecycle (`init` / `dinit`)                    | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | ![No](https://img.shields.io/badge/No-d1242f)                                                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![Partial (events)](https://img.shields.io/badge/Partial%20%28events%29-0969da)     | ![No](https://img.shields.io/badge/No-d1242f)           | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)                                       |
| Bounded shutdown timeout with forced kill                         | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                             | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     | ![No](https://img.shields.io/badge/No-d1242f)           | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)                                       |
| Restart on uncaught exception (controlled)                        | ![Partial (workers only)](https://img.shields.io/badge/Partial%20%28workers%20only%29-0969da)                                 | ![Partial (whole container)](https://img.shields.io/badge/Partial%20%28whole%20container%29-0969da)                         | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     | ![Yes](https://img.shields.io/badge/Yes-2ea043)         | ![Yes](https://img.shields.io/badge/Yes-2ea043)         | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![No](https://img.shields.io/badge/No-d1242f)                                       |
| Memory management: replaces a worker before it runs out of memory | [![Partial (workers only)](https://img.shields.io/badge/Partial%20%28workers%20only%29-0969da)](#workersmemory-on-by-default) | ![Partial (kills the whole container)](https://img.shields.io/badge/Partial%20%28kills%20the%20whole%20container%29-0969da) | ![Partial (workers only)](https://img.shields.io/badge/Partial%20%28workers%20only%29-0969da) | ![Partial (restarts)](https://img.shields.io/badge/Partial%20%28restarts%29-0969da) | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)                                       |
| Auto start/stop with the server, container, or cluster            | ![No](https://img.shields.io/badge/No-d1242f)                                                                                 | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                             | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![Partial](https://img.shields.io/badge/Partial-0969da)                             | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)                                       |
| 12-factor logs to stdout/stderr (no log files)                    | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                             | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![No (own)](https://img.shields.io/badge/No%20%28own%29-d1242f)                     | ![No](https://img.shields.io/badge/No-d1242f)           | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     |
| 12-factor config from the environment                             | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                             | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![Partial (JSON)](https://img.shields.io/badge/Partial%20%28JSON%29-0969da)         | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     |
| No PID files, no state on disk                                    | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                             | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![No](https://img.shields.io/badge/No-d1242f)                                       | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     |
| Container-native (PID 1 friendly, no double supervisor)           | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                             | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![No](https://img.shields.io/badge/No-d1242f)                                       | ![No](https://img.shields.io/badge/No-d1242f)           | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![No](https://img.shields.io/badge/No-d1242f)           | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     |
| Works under any orchestrator (k8s, ECS, Nomad, Cloud Run)         | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | n/a                                                                                                                         | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![Partial](https://img.shields.io/badge/Partial-0969da)                             | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![No](https://img.shields.io/badge/No-d1242f)           | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     |
| Tiny dependency footprint                                         | ![Yes (1 dep)](https://img.shields.io/badge/Yes%20%281%20dep%29-2ea043)                                                       | n/a                                                                                                                         | ![Yes (1 dep)](https://img.shields.io/badge/Yes%20%281%20dep%29-2ea043)                       | ![No (large)](https://img.shields.io/badge/No%20%28large%29-d1242f)                 | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     |
| TypeScript types shipped                                          | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                                                               | n/a                                                                                                                         | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                               | ![Partial](https://img.shields.io/badge/Partial-0969da)                             | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | ![Partial](https://img.shields.io/badge/Partial-0969da) | ![Yes (via @types)](https://img.shields.io/badge/Yes%20%28via%20%40types%29-2ea043) |
| Bundles a deploy / monitoring / log-rotation product              | Not a goal                                                                                                                    | Not a goal                                                                                                                  | Not a goal                                                                                    | ![Yes (PM2+)](https://img.shields.io/badge/Yes%20%28PM2%2B%29-2ea043)               | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | ![No](https://img.shields.io/badge/No-d1242f)           | Not a goal                                                                          |
| File-watching / dev reload                                        | Not a goal                                                                                                                    | ![No](https://img.shields.io/badge/No-d1242f)                                                                               | Not a goal                                                                                    | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     | ![Yes](https://img.shields.io/badge/Yes-2ea043)         | ![No](https://img.shields.io/badge/No-d1242f)           | ![Yes](https://img.shields.io/badge/Yes-2ea043)         | ![No](https://img.shields.io/badge/No-d1242f)                                       |
| Windows support                                                   | Not a goal                                                                                                                    | ![Partial](https://img.shields.io/badge/Partial-0969da)                                                                     | Not a goal                                                                                    | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     | ![Yes](https://img.shields.io/badge/Yes-2ea043)         | ![No](https://img.shields.io/badge/No-d1242f)           | ![Yes](https://img.shields.io/badge/Yes-2ea043)         | ![Yes](https://img.shields.io/badge/Yes-2ea043)                                     |

Daemonix leaves out the rows marked Not a goal on purpose: each is a job for another tool.

Daemonix replaces a worker whose heap grows toward its limit before the heap is full, so `app.dinit()` runs; see
[workers.memory](#workersmemory-on-by-default). That is the Partial in its row: it does not catch memory that jumps
all at once, and it does not keep all the workers together from exhausting the memory of the system. No tool in the
table does that. An orchestrator can only kill the container once it is over its memory limit, and PM2 can only
restart a process once it is over a size you set. Both act after the memory is gone. Preventing it is sizing: see
[Sizing CPU and Memory](#sizing-cpu-and-memory).

A few notes on how to read the matrix:

- **Daemonix** by itself does not know how to start your service when the machine boots, or how to stop it
  cleanly when the machine shuts down. That is a job for the OS / orchestrator. So Daemonix gets a No on the
  "auto start/stop with the server, container, or cluster" row, on purpose.
- **Daemonix + Orchestrator** is the intended deployment shape. The orchestrator handles boot, host failure,
  scaling, and shutdown lifecycle; Daemonix handles in-process clustering, signal coherence, and graceful
  `dinit()`. Together they cover every row.
- The **Orchestrator (systemd / Docker / k8s)** column specifically describes the case where you try to use
  those tools _without_ Daemonix or any other in-process supervisor. The orchestrator can keep _a_ process
  alive, but it has no way to cluster a single Node.js process across CPU cores, no way to call your
  `dinit()` before SIGKILL, and no way to coalesce noisy POSIX signals into one clean shutdown event.

### Why not PM2?

PM2 is the most common alternative, and it does a lot. That is exactly the problem.

- **It is its own daemon.** PM2 runs a long-lived `God` process and a CLI that talks to it over an IPC socket. In
  a container or under systemd, that means you are running a process supervisor inside a process supervisor. The
  outer supervisor (Docker, Kubernetes, systemd) cannot see your real workers, only PM2. Health checks, OOM
  signals, and lifecycle events get muddled.
- **It violates the [12-factor](https://12factor.net) "logs as event streams" rule.** PM2 captures your stdout
  and stderr, writes them to its own files in `~/.pm2/logs`, and then expects you to use `pm2 logs` and
  `pm2-logrotate` to read them. In a container, you want the kernel-level stdout stream so that
  `kubectl logs`, Cloud Logging, Datadog, etc. just work.
- **It bundles deploy, monitoring, ecosystem files, keymetrics, cluster mode, log rotation, startup scripts,
  and more.** This is the opposite of the [Single Responsibility Principle](https://en.wikipedia.org/wiki/SOLID).
  When any one of those features misbehaves, your process management is at risk too.
- **State on disk.** PID files, dump files, module store. None of that survives a container restart and none of
  it should be needed if your orchestrator is doing its job.
- **Heavy dependency surface.** Every transitive dependency is a supply-chain risk in a process that is, by
  definition, the parent of your production code.

Daemonix is a `require()` call. It has no daemon, no socket, no CLI, no state directory, and two runtime
dependencies. Your orchestrator stays in charge.

### Why not forever?

`forever` solves the original problem: "my Node script crashed and I want it to come back." It does not solve
the modern problem of running clustered, graceful, container-native services.

- No clustering, no graceful shutdown contract, no signal funneling.
- Maintains a global state directory (`~/.forever`) and PID files.
- Designed to be run from a CLI on a long-lived VM. It has no real story for containers, where the orchestrator
  is the thing that should restart you.
- Effectively unmaintained.

If you are using `forever` today, your container runtime or systemd unit can already do "restart on exit"
natively, and Daemonix layers clustering and graceful shutdown on top of that without adding a second
supervisor.

### Why not naught?

`naught` was a clever idea: zero-downtime deploys via cluster worker swapping. In practice:

- It is unmaintained.
- It is a CLI / daemon, not a library, and so it has the same "supervisor inside a supervisor" problem as PM2.
- Zero-downtime deploys are now the orchestrator's job (rolling updates in Kubernetes, blue/green in ECS,
  traffic splitting in Cloud Run / App Engine). Solving it inside the Node process is the wrong layer.

Daemonix focuses on the part of the problem that _must_ live inside the Node process (POSIX signal coherence,
clustering, lifecycle) and leaves deployment strategy to the platform that owns deployment.

### Why not nodemon?

`nodemon` is a development tool. It restarts your process when files change. That is not what Daemonix is for,
and it is not what you want in production. The two tools are complementary:

- Use `nodemon` (or `tsx watch`, etc.) in development.
- Use Daemonix in every environment, including development, to get the same lifecycle behavior locally that you
  get in production. (Dev/prod parity is [factor X](https://12factor.net/dev-prod-parity) of 12-factor.)

### Why not the native `cluster` module?

If you are not going to use Daemonix, the native `node:cluster` module is honestly the next best option, and
the matrix reflects that. It is built in, has zero supply-chain surface, and stays out of the orchestrator's
way. Daemonix is, at its core, a careful wrapper around `cluster` plus signal handling, so anything
`cluster` does well, Daemonix inherits.

The reason Daemonix exists at all is that every team that builds directly on `cluster` ends up rewriting the
same code:

- A loop that respawns dead workers with a backoff.
- Code to track which signal has already been handled, so a double Ctrl-C force-kills.
- A timeout that escalates SIGTERM to SIGKILL.
- A worker-side handler that ignores SIGINT, traps SIGTERM, runs cleanup, and exits.
- A way to call your app's startup and shutdown hooks deterministically.

That code is hard to get right (see [Signals Processing](#signals-processing) below for why). Daemonix is the
shared, tested implementation of exactly that code, and nothing else.

### Why not just systemd, Docker, or Kubernetes?

This subsection is specifically about the case of using systemd, Docker, or Kubernetes _alone_: that is,
trying to solve all of the Node.js process-management concerns with the orchestrator and nothing else, no
Daemonix and no other in-process supervisor. That is the column labeled "systemd / Docker / k8s _alone_" in
the matrix above.

You should absolutely use one of those tools. Daemonix is designed to live _inside_ a container or systemd
unit, not to replace it; the **intended combination is Daemonix + orchestrator**. The orchestrator handles:

- Restarting the process if it exits.
- Sending SIGTERM on shutdown and SIGKILL after a grace period.
- Health checks, rolling updates, scaling, log collection, secrets, env vars.

What the orchestrator **cannot** do is:

- Cluster a single Node.js process across multiple CPU cores within one container. (You would otherwise need to
  run N containers per host to use N cores, multiplying overhead.)
- Give your application code a deterministic `dinit()` callback that runs _before_ the SIGKILL grace period
  expires.
- Compress the noisy, OS-dependent stream of POSIX signals into a single, coherent shutdown event so your code
  can drain connections cleanly.

Daemonix fills exactly that gap, and only that gap.

### Design Principles

These are the rules Daemonix holds itself to. They are why the feature matrix above looks the way it does.

- **Single Responsibility.** Daemonix manages a Node.js process tree. It does not deploy code, watch files,
  rotate logs, ship metrics, or expose a dashboard. Each of those is a separate concern with a better tool.
- **Library, not framework.** You call Daemonix; Daemonix does not call you, except through the small `App`
  contract (`constructor`, `init`, `dinit`). No magic, no globals, no plugin system, no config file format to
  learn.
- **12-factor by default.** Logs go to a callback you control (write to stdout). Config comes from your code
  and the environment. There are no PID files, no log files, no state directory. Processes are disposable:
  fast startup, graceful shutdown.
- **Cloud-native and container-friendly.** Daemonix expects to be PID 1's child (or PID 1 itself) inside a
  container. It cooperates with the orchestrator's signals instead of fighting them. There is no second
  supervisor.
- **Open/Closed.** The `App` interface is the extension point. You bring your code; Daemonix doesn't grow new
  surface area to "support" your framework.
- **Dependency Inversion.** Daemonix depends on the `App` contract and on POSIX, not on your stack. It works
  the same with Express, Fastify, Koa, gRPC, raw TCP, queue consumers, or batch workers.
- **Small surface, small dependency tree.** Two runtime dependencies. The smaller the supervisor, the smaller
  the blast radius when something goes wrong.
- **Portability over features.** Any modern Linux/Unix, any orchestrator, any CI/CD, any logging backend.
  Daemonix has no opinion about how you ship code or where it runs.
- **Do one thing well.** If a feature can live outside Daemonix, it does.

## Deep Dive on Daemonix

Daemonix aims to be a very simple interface that does some very important things. In order of most, to least important:

1. Handles start and stop signals from the OS in a consistent, graceful manner.
1. Handles uncaught exceptions by logging them and exiting the process with code 1.
1. Handles un-expected process exits with a delay and restart.
1. Handles clustering to utilize multiple CPUs and to help balance memory/CPU consumption.
1. Logs what it is doing: to the log function you supply, or to stderr through its own.

### Life-Cycle

First thing to describe is how Daemonix manages the life cycle of your daemon. We will start at the command prompt in
this example, but you could be starting your daemon from systemd, a container, or any other process start/stop
management tool in your OS.

- Start your daemon with something like `node server.js`
- Your code creates the app and calls `new Daemonix(app, config)`. Daemonix checks the app and the config, and throws
  when either is not valid. Nothing else happens yet.
- Your code calls `run()`. From here Daemonix manages the process.
- Daemonix determines if it is running as the primary process, or as a worker process. The first process is always
  the primary. Only the primary process creates worker processes.
  - Primary process
    - Daemonix determines the number of workers from `workers.count`. With `'auto'`, the default, it is one worker
      per CPU the process may use, with a minimum of 2; see [workers.count](#workerscount-default-auto). A number is
      used as given, regardless of CPU count.
    - Daemonix starts that number of workers in a [Node.js cluster](https://nodejs.org/api/cluster.html).
    - Daemonix replaces a worker whose memory grows toward its limit; see
      [workers.memory](#workersmemory-on-by-default).
    - Daemonix keeps the correct number of workers running. If a worker exits unexpectedly, Daemonix waits
      `workers.restartTimeout`, and then starts a new worker to replace it. If a worker cannot be started, Daemonix
      logs the error, waits `workers.restartTimeout`, and tries again. The primary process keeps running either way.
    - If a shutdown signal is received from the OS, via Ctrl+C, or a kill command, Daemonix sends SIGTERM to each
      worker, which triggers a graceful shutdown in it. Daemonix waits `workers.shutdownTimeout` for the workers to
      exit. If a worker does not exit within that time, Daemonix kills the workers and the primary process. This is
      a critical step. Depending on how the process was started, and depending on what kind of signal was passed,
      the signal may propagate by the OS to child worker processes in the cluster, or may just stop at the primary
      process. It is essential that the worker processes are started and stopped by the primary in a consistent
      manner to ensure graceful start-up and shutdown occurs. Daemonix handles coordinating these signals and
      ensures all processes start and stop as expected regardless of the OS or signal used.
    - Once all workers have exited, the primary exits with code 0.
    - If an uncaught exception is thrown, Daemonix logs it and stops the workers the same way, killing any still
      running after `workers.shutdownTimeout`. Then the primary process exits with code 1. See
      [Uncaught Exceptions](#uncaught-exceptions).
  - Worker process
    - Daemonix calls `app.init()`. If init fails, Daemonix logs the error and exits the worker with code 1. When
      init has finished, Daemonix tells the primary process. If that has not happened within
      `workers.initTimeout`, the primary process logs it and kills the worker. In both cases the primary process
      starts a new worker after `workers.restartTimeout`.
    - All code in app runs on its own. Daemonix only looks for signals from the primary process and uncaught
      exceptions, and sends the primary process a memory profile every 2 seconds.
    - If SIGTERM is received, Daemonix calls `app.dinit()` to shut down the worker process, and exits with code 0
      when it has finished. If dinit takes more than `workers.shutdownTimeout`, Daemonix exits the worker without
      waiting longer.
    - If an uncaught exception is thrown, Daemonix logs it and exits the worker at once with code 1, and the primary
      process starts a new worker to replace it. See [Uncaught Exceptions](#uncaught-exceptions).
    - If the primary process is gone without stopping the worker, for example because it was killed, Daemonix logs it
      and stops the worker the same way as on SIGTERM.

### Signals Processing

In general purpose operating systems the relationship between your code and the operating system looks like this.

```
code
======
process
======
kernel
```

Your code runs inside a process. A process is a data structure used by the operating system to track all the resources
of your code as it executes. This includes open files, network access, consumed memory, program counter, etc. When you
first start running your code the kernel creates a process, sets the program counter to 0 and starts executing
instructions. This can be called the start signal, though it isn't technically a signal.

Stopping a process is more complicated. When a process stops a POSIX signal is passed from the kernel to the process.
Depending on the type of signal and whether the signal is sent directly to a process, or to a parent process impacts
what the code in the process can do about the signal. Ideally a process would be able to clean up resources and exit on
its own accord. SIGINT and SIGTERM signals can be trapped by code. But when they show up is inconsistent. Depending on a
number of factors a process could get a single SIGINT, maybe a SIGINT then a SIGTERM, maybe just a SIGTERM, maybe a
SIGTERM then a SIGINT. Sometimes a SIGINT on parent process propagates to child processes. Sometimes it doesn't.

The result is that multiple signals from the OS are possible which can result in more, less or the same number of
signals propagating to child processes. It looks something like this, where pipe (|) is a SIGINT, SIGTERM or SIGKILL
signal.

```
code
=|=|==||==
process
=|===|=|=
kernel
```

An ideal scenario would look like this.

```
code
=|=====
process
=||==|=|=|=
kernel
```

In this scenario all the signals are compressed into a single coherent event. Daemonix implements in code, thus
it is independent of your OS. Daemonix runs here, with your code, filtering the POSIX signals.

```
code
--|----
daemonix
=|=|==||==
process
=||==|=|=|=
kernel
```

In order to achieve this Daemonix implements the following logic to process signals in the primary and worker processes.

#### Primary Process

The primary process funnels all trappable signal types into a single stream of events. The first signal triggers
graceful shutdown. It doesn't matter if the signal is a SIGINT or SIGTERM. The primary process will issue a SIGTERM to
each worker process and wait for them to shut down. If they don't shut down within `workers.shutdownTimeout`, the
primary process sends a SIGKILL to each worker, which forces the process to halt immediately, and then to itself.

If the primary gets a second signal after the first is being processed, it will force shutdown workers and itself.
Essentially the primary will SIGKILL the worker processes and then itself. This is useful for when a process is
hanging on shutdown, perhaps due to a resource issue like thrashing or some other problem. In these cases an
administrator may simply issue a second Ctrl+C or issue an OS level signal twice to force a shutdown without having
to restart the server, which may also hang if the process won't exit.

A SIGKILL from the OS is a slightly different story. SIGKILL immediately, without any guile or reservation just deletes
the process. There is no chance for the primary to catch the signal and propagate it to the worker processes. The
workers notice that the primary is gone, because their channel to it closes, and each one runs `app.dinit()` and exits
by itself.

#### Worker Process

Worker processes ignore every signal that would end them, except SIGTERM and the ones Node.js reserves or uses
itself. SIGINT can sometimes propagate from the OS or other places and break the graceful shutdown logic you worked so
hard to implement. A terminal sends Ctrl+C (SIGINT), Ctrl+\ (SIGQUIT) and a hang-up (SIGHUP) to every process of its
group, workers included. The solution is that the primary process will issue a SIGTERM signal to a worker process when
it should stop.

A worker ignores SIGINT, SIGHUP, SIGQUIT, SIGABRT, SIGALRM, SIGUSR2, SIGVTALRM, SIGXCPU, SIGXFSZ, SIGSYS, SIGTRAP and
SIGIO, and on Linux SIGPWR and SIGSTKFLT. It logs each one at level `info`: `worker process ignored SIGQUIT signal`.
These still end a worker: SIGKILL and SIGSTOP, which no process can handle; SIGBUS, SIGFPE, SIGSEGV and SIGILL, after
which no JavaScript may run; SIGUSR1, with which Node.js starts its inspector; and SIGPROF, with which V8 samples its
CPU profiles. Node.js itself ignores SIGPIPE.

If a user sends a SIGTERM or SIGKILL signal to a worker process, it will shutdown according to that signal type, but the
primary will not expect this. The primary will start a new worker after `workers.restartTimeout`. If a user sends a
SIGINT signal to a worker process it will be ignored always.

The worker process should only be started/stopped by the primary process under normal circumstances. The only time it
may make sense to try and manipulate a child process directly is for unusual debugging situations.

## Contribute

If you want to contribute, feel free to. Fork the repo on GitHub, make a branch from `main`, and open a pull request
against `main`. A fix for version 3 goes to `main_v3` instead: see [Versions and Support](#versions-and-support).

Things to do:

- Work on Daemonix with the latest LTS version of Node.js, which is Node.js 26 today. `.nvmrc` names it, so
  `nvm use` selects it. Lint, the type check, the build and the release run on that version only. Older versions of
  Node.js are used for one thing: testing that Daemonix still runs on them. `engines` in `package.json` says which
  versions those are. From the day a newer LTS version exists than the one `.nvmrc` names, every pull request
  fails until Daemonix is moved to it. `.github/workflows/ci.yml` says how.
- The source is TypeScript, in `src`. `npm run build` compiles it into `dist`, which is what the package publishes.
  `dist` is not in git.
- The scripts in `bin`, `lint` and `.github/scripts` are TypeScript too, and so is the script in `test/real` that
  does the real runs. Node.js runs them as they are, with no build before them. That takes Node.js 22.18.0 or newer
  in the 22 line, and 24.3.0 or newer in the 24 line: before 24.3.0, Node.js prints a warning each time it runs one.
  The scripts in `.github/scripts` do what "Releases" below describes. Their tests are in `test/release`.
- The only JavaScript files are the apps in `test/real` that the real runs start. Each stands for an app of a user
  of Daemonix that is written in JavaScript. One of them, `site-example.js`, runs the example of the project's page
  on bluerival.com, from `site/`, as the page shows it.
- Run `npm run lint`, `npm run typecheck` and `npm test` before you open the pull request. The pull request runs them
  again on Node.js 26. It runs the tests on Node.js 22 and 24 too, which are the older versions Node.js still
  supports, and on the oldest version of each that the development scripts run on: 22.18.0 and 24.3.0. The real runs
  test the package on 22.18.0 and 24.0.0, the oldest versions it supports.
- Add tests with your change. `npm test` fails when coverage drops below its limits, which are set in
  `vitest.config.mts`. The tests in `test/unit` run Daemonix on mocks of the Node.js cluster, process and timers,
  so no test of Daemonix waits for time to pass. Only the tests of `src/system.ts`, the one file that calls Node.js
  itself, use real timers of at most 1 ms and real processes.
- A change that adds or changes a promise of this README adds or changes its line in `test/FEATURES.md`, with the
  test that checks it.
- `npm run test:real` builds the package and runs it for real on your machine:
  - with `require` and with `import`, and with real workers;
  - with `stop()` and `waitForShutdown()`;
  - with a worker that cannot be started, a log function that fails, and no log function;
  - with an app that breaks the contract, and with an app whose `init()` never reports or blocks its event loop;
  - with a worker whose memory grows toward its limit;
  - with a primary process that is killed;
  - with an uncaught exception in the primary process, also while the `dinit()` of a worker blocks its event loop;
  - with a worker whose `dinit()` blocks its event loop after its primary process is killed.

  With the name of a Node.js image, `node test/real/run.mts <package folder> node:26-slim`, it runs the package in
  containers of that image instead: under CPU and memory limits, and with an uncaught exception in a primary process
  that is PID 1, and stopped by `docker stop` within its grace period and past it. The last two also run under tini,
  with `docker run --init`, and under dumb-init. With `podman` after the image, it runs the containers under CPU and
  memory limits with Podman, rootless and rootful. With `kubernetes` after the image, it
  runs the same in pods of the Kubernetes cluster that `kubectl` reaches, with the limits set as resources of the pod,
  and stops an app by deleting its pod; CI makes that cluster with kind. With `services` in place of the image, it
  runs the package as a service of each service manager that `test/real/service-runs.mts` lists, in a container whose
  process 1 the service manager is: it starts, stops and restarts the service, and crashes its primary process. What
  each run must show is in
  `test/real/checks.mts`. Its tests are next to it, and `npm test` runs
  them.

- `npm run typecheck:package` builds the package and checks its types as a user of the package sees them, with the
  files in `test/consumer`: one loads Daemonix with `require`, one with `import`. `test/consumer/misuse` holds
  wrong uses, each marked `// does not compile:`, and `lint/must-not-compile.mts` fails unless the compiler reports
  an error on exactly those lines.
- Code style and patterns must conform to `.oxlintrc.json` and to Prettier. A commit formats, lints and type checks.
  The lint covers every JavaScript and TypeScript file, and limits how long, how branched and how hard to follow a
  function in `src`, `lint`, `bin`, `.github/scripts` and the script of the real runs may be. The lint rules of
  Daemonix's own are in `lint/rules.mts`, and their tests in `test/lint`.
- `npm run lint` builds the package first. The lint reads the types of the code, and the two user files in
  `test/consumer` get the types of Daemonix from the built package.
- No `any`, no `unknown`, no type assertion, no `!` after a value, and no function that calls itself. `npm run lint`
  fails on each of them.
- In a TypeScript file every lint rule that reads the types of the code is on. Some of what they require: a condition
  is a boolean, a promise is awaited or marked with `void`, a number becomes text through `String()` before it goes
  into a template, and a parameter type lets nothing of the value be changed. `.oxlintrc.json` names each setting
  that is not the strictest one, with the reason. A JavaScript file declares no types, so fewer of these rules run on
  it.
- No comment that switches a lint rule or the type check off for the code next to it, such as
  `// oxlint-disable-next-line` or `// @ts-ignore`. `npm run lint` fails on each of them: `lint/suppressions.mts`
  reads every JavaScript and TypeScript file for them. A rule changes only in `.oxlintrc.json` or `tsconfig.json`.

### Releases

Every change reaches `main` through a pull request, and every merged pull request is a release on npm, under the tag
`latest`.

Who may merge: anyone may clone or fork this repository, open a pull request, and review one. Only an organization
admin decides what merges into `main`, and the release bot does the merging.

- A pull request from anyone outside the `owners` team merges only after an admin approves its current head commit,
  in person. An agent may review it and comment; it never approves it.
- GitHub does not let an author approve their own pull request. An admin puts their own pull request in the release
  queue with the label `release`, or by running the queue by hand.
- The release queue admits a pull request only on one of those approvals, checked against the admin role at that
  moment. The write role is not enough, and the bot never admits its own work.
- The bot merges through a bypass that works only on pull requests: it never pushes to `main`, and it never merges
  past a failing or missing check.

Each GitHub release has the package exactly as npm has it, with its build provenance signed through Sigstore: which
workflow built it, from which commit. To check that a package was built by the release workflow of this repository:
`gh attestation verify daemonix-<version>.tgz --repo BlueRival/daemonix`.

1. The pull request description has one line that states the scope of the change:
   - `change_scope: revision` for a fix, or a change users do not notice. 3.1.4 becomes 3.1.5.
   - `change_scope: minor` for a new feature that keeps existing code working. 3.1.4 becomes 3.2.0.
   - `change_scope: major` for a change that can break existing code. 3.1.4 becomes 4.0.0.

   It also has a section `## Change log`: a list with one item for each thing a user of daemonix would notice. A
   change with nothing for users has one item that starts with `Internal:`. A description without that section, or
   with an empty one, fails the check `Change log`, which also shows the version a merge now would get.

2. A pull request enters the release queue only when an admin approves its current head commit. Passing checks alone
   never merge anything. An admin approves a pull request in one of three ways:
   - an approving review on GitHub;
   - the label `release`, for a pull request the admin opened, because GitHub does not let the author of a pull
     request approve it;
   - Actions, Release queue, Run workflow, or `gh workflow run release-queue.yml -f pull_request=<number>`.

   A push after the approval needs a new approval. Pull requests are merged one at a time, in the order they were
   approved. At its turn, the queue puts the branch on top of `main` as it is then, and adds one commit last that
   sets the version in `package.json` and `package-lock.json`, and writes the version, the day and the change log
   items at the top of `CHANGELOG.md` and of `site/pages/overview/history.md`, the release history of the project's
   page on bluerival.com. Do not set the version or edit those two files by hand. When the branch does not apply on
   `main`, the queue says so on the pull request and moves on: rebase the branch on `main`, push, and approve it
   again.

3. Lint and the type check run on the latest LTS version of Node.js. The tests run on each supported version. So
   does a real run: the package is built and packed once, on the latest LTS version, as it is published. That one
   package is then installed and started on each supported version, on a virtual machine and in containers with
   different CPU and memory limits. The number of workers that `'auto'` starts is checked, and so is the heap limit each worker gets.
   So is the replacement of a worker whose memory grows, before it runs out.
   `npm run test:real` does the runs that need no container on your own machine. Every check that a pull request
   runs has to pass before the merge: lint, the type check, the tests and the real runs on Linux (x86 and arm64),
   macOS and FreeBSD, the service runs, CodeQL, the dependency review and npm audit. Before the package is published,
   the release packs it from the tag. When the tag has the same code as the commit whose checks passed, and the
   package is the same, byte for byte, as the one those real runs installed, that package is published. Otherwise
   the real runs on Linux and FreeBSD are repeated with the package built from the tag.
   The last job of CI writes into the summary of the run how long the run took, against the limit in
   `.github/test-time.json`. Over the limit is a warning, not a failure: the time depends on how long GitHub takes to
   find runners. When a run is a whole minute or more under the limit, the job says how far the limit could come down.
4. The queue marks that commit with the check `Version`, waits until the required checks pass, and the release bot
   merges the pull request. Only then does the next pull request get its turn. Two rule sets guard `main`. The rule
   set `main` requires every check, `Version` among them, which only the queue sets, so nothing reaches `main` outside
   the queue. The rule set `main review` requires a review from a code owner (`.github/CODEOWNERS`); the release bot
   may skip that one rule, on a pull request only, because the admin's approval let the pull request into the queue. A
   failed check, or a push to the branch, ends the turn; the pull request needs a new approval. A check that failed
   before the turn began, which GitHub still shows when the turn pushed no new commit, is run again once instead. The queue runs its own
   code from `main` only, never code from the pull request. The queue cannot push to a fork, so for a pull request
   from a fork it pushes the approved commit, with its version commit, to the branch `fork/<number>` of this
   repository, merges a pull request from that branch, and closes the fork's pull request with a link to it.
5. Merging tags the commit `v<version>`, and the tag publishes the package to npm and creates the GitHub release.
   Only the release bot can create, move or delete a `v*` tag, and a release goes ahead only for a tag on the merge
   commit of a pull request into `main`, or into `main_v<major>` for an older major line.
   Releases run one at a time, in the order of their tags: each waits until the one before it has finished, and a
   release finishes only once npm shows its version. Before it starts, a release checks that the version below it
   is on npm, and stops if it is not.
   When GitHub cancels a job of a release or of CI because no runner took it, the Re-run workflow runs the failed
   jobs again, up to 3 attempts of the run in all. A release that fails for any other reason is run again by hand:
   Actions, Release, Run workflow, or `gh workflow run release.yml -f tag=v<version>`. If a higher version reached npm in
   the meantime, the release is published under the npm tag `previous`, and `latest` stays on the higher version.
6. Once the package is published, the release asks bluerival.com to deploy. The website then reads `site/` from
   `main`, checks it, and publishes https://bluerival.com/oss/daemonix with the new version within minutes. When the
   folder does not pass the website's checks, the page stays as it was, and the website opens the issue
   `bluerival.com cannot import site/` here, with every problem it found.

A pull request from Dependabot needs no scope line and no change log. It counts as a revision, and its one change log
item is `Internal:` followed by its title. Like every pull request, it waits for an admin's approval.
