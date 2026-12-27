# daemonix

<img src="https://bluerival.com/oss/daemonix/_assets/_mascot/icon_center_300.png" alt="The daemonix dragon" width="180" align="right">

[![Release](https://github.com/BlueRival/daemonix/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/daemonix/actions/workflows/release.yml)
[![codecov](https://codecov.io/gh/BlueRival/daemonix/branch/main/graph/badge.svg)](https://codecov.io/gh/BlueRival/daemonix)
[![Quality Gate Status](https://sonarqube.us/api/project_badges/measure?project=BlueRival_daemonix&metric=alert_status)](https://sonarqube.us/summary/new_code?id=BlueRival_daemonix)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/daemonix/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/daemonix)
[![Socket Badge](https://badge.socket.dev/npm/package/daemonix)](https://badge.socket.dev/npm/package/daemonix)

**Runs a Node.js app as a cluster of worker processes, keeps the workers running, and stops them in order.**

[Documentation and examples](https://bluerival.com/oss/daemonix) · [Change log](https://github.com/BlueRival/daemonix/blob/main/CHANGELOG.md)

daemonix runs on Linux, macOS and FreeBSD. It is for servers that keep running, started by systemd, Docker, Kubernetes
or another process manager, not for function platforms such as AWS Lambda, which give the workers no socket to share.

- **Sized:** one worker for each CPU, or the number you set, and it counts the CPU limit of a container.
- **Self-healing:** a worker that dies, or whose `init()` does not finish in time, is replaced. So is one whose
  memory is about to reach its limit.
- **Orderly shutdown:** SIGINT and SIGTERM become one shutdown, in which each worker runs your `dinit()` within a time
  limit.
- **Loud failures:** an uncaught exception is logged, and the process exits with code 1.
- **Strict:** every value it is given is checked, and one that breaks its contract is refused with a message that
  says why.
- **Small contract:** your app needs two methods, `init()` to start and `dinit()` to stop.

<br clear="right">

## Install

```sh
npm install daemonix
```

daemonix runs on Node.js 22.18.0 and newer. It is tested on Linux (x86 and arm64), macOS (Apple silicon)
and FreeBSD. It is not tested on Windows and does not support it.

## Quick start

```javascript
const { Daemonix } = require('daemonix');

class App {
  async init() {
    // open connections, listen on ports
  }

  async dinit() {
    // finish open requests, close connections
  }
}

new Daemonix(new App()).run();
// one worker process for each CPU, each running init()
// on SIGTERM: each worker runs dinit(), then every process exits with code 0
```

## Exports

| Export                            | What it is                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------- |
| [`Daemonix`](#the-daemonix-class) | The class that runs your app. Also the default export.                            |
| [`CONSTANTS`](#constants)         | `CONSTANTS.PROCESS_TYPES`: what `run()` reports, the primary process or a worker. |
| [`Types`](#types)                 | The types of the app, the config and the log function, for TypeScript.            |

Further down: [The Contract](#the-contract), [Uncaught Exceptions](#uncaught-exceptions),
[Sizing CPU and Memory](#sizing-cpu-and-memory), [Comparison](#comparison) with other process managers, and
[Deep Dive on Daemonix](#deep-dive-on-daemonix), on how it works.

## Usage

`require` and `import` both work, and both give the same class.

In a CommonJS file:

```javascript
const { Daemonix } = require('daemonix');
```

In an ES module, either line:

```javascript
import Daemonix from 'daemonix';
import { Daemonix } from 'daemonix';
```

In TypeScript, whose types come with the package:

```typescript
import { Daemonix, type Types } from 'daemonix';
```

## The Daemonix class

### Basic Usage

The minimum to have Daemonix manage your process is an app with the two methods `init()` and `dinit()`. Create an
instance of it, hand the instance to the constructor of `Daemonix`, and call `run()`.

- `init()` runs in each worker process when it starts. It must not finish until the app is 100% online and ready to
  accept requests and work.
- `dinit()` runs in each worker process at graceful shutdown. It must not finish until the app is 100% ready for the
  process to exit.

`init()` and `dinit()` each take one of two forms:

- **Promise form:** no parameters, returns `Promise<void>`. Reject with an `Error` on failure.
- **Callback form:** one parameter, a Node.js style callback `done`, and returns nothing.
  Call `done()` when finished, or give it an `Error` on failure.

The type of `done`:

```typescript
type Done = (error?: Error | null) => void;
```

A method reports its outcome once, and one way. Daemonix holds it to that exactly. A value that is not an `Error`
where a failure belongs, such as a text, a second call of `done`, or a method that returns a promise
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

### Advanced Usage

The constructor of `Daemonix` takes the app, and then a config that sets logging and worker behavior. Every setting is optional.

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

A setting that is not valid, or a setting Daemonix does not know, throws an error in the constructor. The
error names each setting and says what is wrong with it:

```text
daemonix config is not valid:
  workers.count: expected 'auto' or a whole number from 1 to 4096
  workers.shutdownTimeout: Too small: expected number to be >=0
  Unrecognized key: "logs"
```

#### Methods

Each method returns a promise when it is called without a callback, and returns nothing when it is given one.

A method takes a callback function, or no argument. Given anything else, such as a text, the method throws a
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

#### app

An instance with the methods `init` and `dinit`, as described in [Basic Usage](#basic-usage). Anything else throws an
error in the constructor.

#### config.log

A function that gets every line Daemonix logs. Since this is logging outside your app, and probably outside your
logging system, we recommend writing to stderr.

Without a log function, Daemonix logs through its own. It writes only the lines of level `error`, each to stderr as
one JSON object. Lines of level `info` and `warning` are not written; to see them, pass a log function.

```text
{"source":"daemonix","level":"error","pid":4243,"message":"UNCAUGHT EXCEPTION: boom","stack":"Error: boom\n    at ..."}
```

`pid` is the id of the process that logged the line. A stack trace is in `stack`, inside the object, so every line on
stderr is one complete event.

Daemonix never runs without a log. To log nothing, pass a function that does nothing:

```javascript
const config = { log: () => {} };
```

A log function that fails does not stop Daemonix. When the function throws, or returns a promise that is rejected,
Daemonix writes the error and the line that was not logged to stderr, and carries on. Daemonix does not wait for a
promise that the function returns.

#### config.workers

##### workers.count: default 'auto'

The number of worker processes: `'auto'`, or a whole number from 1 to 4096.

- A number is used as given.
- `'auto'` starts one worker for each CPU the process may use, and never fewer than 2.

`'auto'` finds the CPU count by itself. There is no setting for it, and the same code runs on a laptop, a virtual
machine, and a container:

1. If a CPU limit applies to the process, the limit is the count, rounded up. A limit of 2.5 CPUs counts as 3, and
   a limit of 0.5 CPU counts as 1. This is the limit set by Docker or Podman `--cpus`, Kubernetes
   `resources.limits.cpu`, systemd `CPUQuota`, or an ECS task. Daemonix reads it from the Linux cgroup files, at every
   level from the process's own cgroup up to the root, and uses the smallest one.
2. If no limit applies, the count is the number of CPUs the process can run on, from
   [`os.availableParallelism()`](https://nodejs.org/api/os.html#osavailableparallelism).
3. A count of 1 becomes 2.

The count and what decided it are logged once at start, at level `info`:

```text
auto worker count: 3 (cgroup quota)
```

Why two workers on auto even if the system only has 1 CPU? If your process dies due to an uncaught exception, you
don't want to take down your entire server. Having a minimum of two workers prevents this from happening. If you need
to scale differently, set a number.

[Sizing CPU and Memory](#sizing-cpu-and-memory) says how much CPU and memory to give the count that `'auto'` picks.

##### workers.initTimeout: default 30000

How long in ms a worker gets, from the moment its process starts, until `app.init()` has finished. The primary
process holds this limit. When it is up, the primary process logs an error and kills the worker with SIGKILL, without
`app.dinit()`, and starts a new worker after `workers.restartTimeout`. A whole number from 1 to 2147483647.

```text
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

A listener of your app for the event `message` of the cluster or of a worker, in the primary process, receives this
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

##### workers.memory: on by default

The primary process replaces a worker before the worker runs out of memory, so that its `app.dinit()` runs and no
request is cut off by a crash. By default `restartAtPercent` is 90 and `killAtPercent` is 95. `false` turns it off.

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

```text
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
primary process, like the message of `app.init()` above, so a listener of your app for the event `message` sees it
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

##### workers.restartTimeout: default 1000

If a worker process exits unexpectedly, this is how long in ms Daemonix waits before starting a new one. It waits the
same time before it tries again to start a worker that could not be started. A whole number from 0 to 2147483647.

##### workers.shutdownTimeout: default 30000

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
Linux container, which is shorter than the default of this limit: set `--stop-timeout` when
you run the container, or `-t` when you stop it. Kubernetes waits 30 seconds by default: set `terminationGracePeriodSeconds` in the spec of the pod.

OpenRC stops a service of `supervise-daemon` the same way: SIGTERM to the primary process, and SIGKILL 5 seconds later
by default. Set `retry` in the service script to a time longer than `workers.shutdownTimeout`, for example:

```shell
retry="SIGTERM/60"
```

launchd on macOS stops a daemon the same way, and sends SIGKILL `ExitTimeOut` seconds after SIGTERM. Its manual gives
the default only as "system-defined". Set `ExitTimeOut` in the property list to a time longer than
`workers.shutdownTimeout`, for example 60.

s6-rc of s6-overlay stops a longrun with SIGTERM, and sends SIGKILL only when the service has a `timeout-kill` file.
Set it longer than `workers.shutdownTimeout`, or leave it out.

supervisord stops a program with its `stopsignal`, SIGTERM by default, and sends SIGKILL `stopwaitsecs` seconds later,
10 by default. Set `stopwaitsecs` longer than `workers.shutdownTimeout`, for example 60.

#### config.exitOnUncaughtException: default true

With `true`, a process exits with code 1 on an uncaught exception, as [Uncaught Exceptions](#uncaught-exceptions)
describes. The setting holds for the primary process and for every worker.

This should only be set to `false` for testing and debugging. NEVER release production code with this set to `false`.
Only set this to `false` if you have an uncaught exception firing and you are trying to debug application state
without the process exiting. Daemonix logs a warning at level `error` at the start and at every uncaught exception
while it is `false`.

In version 3 this setting was `workers.restartOnException`.

## CONSTANTS

```typescript
import Daemonix, { CONSTANTS } from 'daemonix';

const type = await new Daemonix(new MyApp()).run();
if (type === CONSTANTS.PROCESS_TYPES.PRIMARY) {
  // the primary process
}
```

`CONSTANTS.PROCESS_TYPES` holds `PRIMARY`, which is 0, and `WORKER`, which is 1: the kind of process `run()` reports.

## Types

```typescript
import { type Types } from 'daemonix';

class MyApp implements Types.App {
  // ...
}
```

`Types` holds `App`, `AppMethod`, `Config`, `WorkersConfig`, `LogCallback`, `MemoryProfile`, `System`, `ProcessTypes`
and `ProcessTypeValues`. The callbacks of the methods are `DoneCallback` and `RunCallback`, exported beside `Types`.

## The Contract

Daemonix holds the code it is given to an exact contract. It does not make a wrong value fit, and it does not guess what
the code meant. `init()` and `dinit()` each report their outcome once, and one way:

| Form     | The method                                     | Success                                          | Failure                                  |
| -------- | ---------------------------------------------- | ------------------------------------------------ | ---------------------------------------- |
| Promise  | returns a `Promise`                            | The promise resolves with no value.              | The promise is rejected with an `Error`. |
| Callback | returns nothing, and calls `done` exactly once | `done` gets no argument, `null`, or `undefined`. | `done` gets an `Error`.                  |

A method that breaks the contract ends its worker. Daemonix logs what the method did and what the contract takes, and the
worker exits at once with code 1, without `dinit()`:

```text
daemonix contract broken: app.init() called done with '0'. done takes no argument or null for success, or an Error for failure.
```

The functions you pass to Daemonix are called inside a trap. A log function that fails does not stop Daemonix. A
callback that fails is an [uncaught exception](#uncaught-exceptions).

[The full contract](https://github.com/BlueRival/daemonix/blob/main/docs/contract.md) has an example of each way to break it, what TypeScript refuses
before the code runs, and why Daemonix is this strict.

## Uncaught Exceptions

After an uncaught exception the state of a process is not known. Daemonix logs the exception and ends the process with
exit code 1. It does not start the process again.

| Where the exception is thrown | What Daemonix does                                                                                                                                       | What happens next                                                       |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| A worker process              | Exits the worker at once, without `app.dinit()`. The other workers keep answering.                                                                       | The primary process starts a new worker after `workers.restartTimeout`. |
| The primary process           | Stops every worker with SIGTERM, so each one runs `app.dinit()`. Kills any still running after `workers.shutdownTimeout`, and exits when all have ended. | Whatever started Daemonix gets exit code 1.                             |

Daemonix does not keep the primary process running: that is the job of whatever started Daemonix, such as systemd or a
container runtime. Set it to start Daemonix again after a failure, for example with `Restart=on-failure` in systemd or
`--restart on-failure` in Docker.

[Uncaught exceptions in full](https://github.com/BlueRival/daemonix/blob/main/docs/uncaught-exceptions.md) has the setting for
each process manager, the lines Daemonix logs, and what the workers do when the primary process is killed.

## Sizing CPU and Memory

**CPU:** one worker for each CPU core, and at least 2. `workers.count` does this by itself when it is `'auto'`. Too
little CPU is harmless: a process that gets less than it wants keeps working, only slower.

**Memory:** 4.5 GB for each worker, plus 1 GB for the operating system and the control process. Too little memory is
harmful: when the machine runs out, the system kills processes, or the whole container.

| Workers | Memory |
| ------: | -----: |
|       2 |  10 GB |
|       4 |  19 GB |
|       8 |  37 GB |
|      16 |  73 GB |

That is always enough, and on a machine below 15 GB it is more than the workers can use.
[Sizing in full](https://github.com/BlueRival/daemonix/blob/main/docs/sizing.md) has the exact minimums, and how Node.js picks the
limit of each process.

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
stopping it on shutdown. Neither layer should try to do the other's job. The
[feature matrix](https://bluerival.com/oss/daemonix#matrix) has a column for that combination, and it is the column you should be aiming for.

In one sentence each:

- **PM2** is a daemon of its own with a command line, log files and state on disk, so in a container it is a supervisor
  inside a supervisor.
- **forever** restarts a script that crashed. It has no clustering and no graceful shutdown, and is effectively
  unmaintained.
- **naught** swaps workers to deploy without downtime, which is the job of the orchestrator now, and is unmaintained.
- **nodemon** restarts a process when files change. It is a development tool, and works well beside Daemonix.
- **The native `cluster` module** is the next best option. Daemonix wraps it, and adds the restarts, the signal handling
  and the time limits that every team otherwise writes again.
- **systemd, Docker or Kubernetes alone** cannot run one Node.js app on several CPU cores inside one container, or call
  your `dinit()` before the process is killed.

Daemonix does one thing, as a library with one runtime dependency. It keeps no files, and what can live outside it does.

[The full comparison](https://github.com/BlueRival/daemonix/blob/main/docs/comparison.md) has the reasons for each tool, how to read the
matrix, and the design principles of Daemonix.

## Deep Dive on Daemonix

The first process is the primary process. It starts the workers, replaces the ones that end, and turns every signal to
stop into one shutdown: SIGTERM to each worker, `app.dinit()` in each, and SIGKILL to those still running after
`workers.shutdownTimeout`. A second signal to stop kills the workers and the primary process at once. Workers ignore
SIGINT and the other signals a terminal sends to the whole group, so Ctrl+C is one shutdown, led by the primary process.

[How Daemonix works](https://github.com/BlueRival/daemonix/blob/main/docs/how-it-works.md) follows both kinds of process from start to
stop, and explains how signals reach them.

## Version 4

Version 4 is Daemonix written in TypeScript, with a new interface. It needs Node.js 22.18.0 or newer.

With version 3, your code loaded and started Daemonix like this:

```javascript
const daemonix = require('daemonix');
daemonix({ app: App, log, workers });
```

With version 4, like this:

```javascript
const { Daemonix } = require('daemonix');
new Daemonix(new App(), { log, workers }).run();
```

What else changes when you move from version 3:

| Version 3                                                                                | Version 4                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| You pass the App class. Daemonix creates an instance in each worker process.             | You pass an App instance. Your code creates it, so its constructor runs in every process, the primary included. Do the work in `init()`.                                                                  |
| The App constructor gets the environment name.                                           | Daemonix passes nothing to your app.                                                                                                                                                                      |
| `workers.count` defaults to 2.                                                           | `workers.count` defaults to `'auto'`.                                                                                                                                                                     |
| A count that is not valid becomes 1. A setting Daemonix does not know is ignored.        | A setting that is not valid, or that Daemonix does not know, throws in the constructor. A count written as text, `'4'`, is not valid.                                                                     |
| On an uncaught exception a worker runs `dinit()` and exits.                              | On an uncaught exception a worker exits at once with code 1, without `dinit()`.                                                                                                                           |
| `workers.restartOnException`                                                             | `exitOnUncaughtException`, at the top level of the config: it holds for the primary process as much as for the workers. The old name throws in the constructor, and the error names the new one.          |
| On an uncaught exception the primary process stops the workers and exits with code 0.    | On an uncaught exception the primary process stops the workers, so each one runs `dinit()`, and then exits with code 1. Before 4.1.1 it exited at once, and its workers ended with it, without `dinit()`. |
| When the primary process is killed, Node.js ends each worker at once, without `dinit()`. | From 4.1.1, a worker whose primary process is killed runs `dinit()` and exits. From 4.1.3, it is killed even when its `dinit()` blocks its event loop.                                                    |
| Every falsy value passed to `done` reports success, such as `false`.                     | `done` takes no argument or `null` for success, and an `Error` for failure. Any other value, such as `false` or `'0'`, breaks the contract.                                                               |
| What a method returns, and how often it calls `done`, is not checked.                    | A method reports its outcome once, and one way. A method that breaks [the contract](#the-contract) ends its worker with exit code 1.                                                                      |
| `init()` has no time limit. A worker whose `init()` never reports stays as it is.        | `workers.initTimeout`, default 30000 ms. The primary process kills a worker whose `init()` has not finished by then, also one whose `init()` blocks its event loop, and starts a new one.                 |
| Nothing watches the memory of a worker.                                                  | `workers.memory`, on from 4.1.0. The primary process replaces a worker whose memory is projected to reach 90% of its limit, and kills one projected to reach 95%. `false` turns it off.                   |
| Without a `log` function, Daemonix logs nothing.                                         | Without a `log` function, Daemonix logs only errors, to stderr, one JSON object per line. To log nothing, pass a function that does nothing.                                                              |
| Runs on Node.js 16 and newer.                                                            | Runs on Node.js 22.18.0 and newer.                                                                                                                                                                        |

[Uncaught Exceptions](#uncaught-exceptions) describes the two rows about an uncaught exception in full.

## Versions and Support

| Version | Branch    | npm tag    | What it gets                                                           |
| ------- | --------- | ---------- | ---------------------------------------------------------------------- |
| 4       | `main`    | `latest`   | New features and all fixes.                                            |
| 3       | `main_v3` | `latest-3` | Security fixes and fixes for serious bugs only, until its end of life. |

To install version 4, or the latest version 3:

```shell
npm install daemonix
npm install daemonix@latest-3
```

The two versions share no git history after 3.2.5: no branch of one is ever merged into the other. A bug in both is
fixed in each, by a pull request of its own. The
[README of version 3](https://github.com/BlueRival/daemonix/blob/main_v3/README.md) describes version 3.

## Contribute

[CONTRIBUTING.md](https://github.com/BlueRival/daemonix/blob/main/CONTRIBUTING.md) says how to build and test daemonix,
how to open a pull request, who may merge it, and how a change is released.

## Security

See [SECURITY.md](https://github.com/BlueRival/daemonix/blob/main/SECURITY.md) to report a vulnerability.

## License

MIT. See [LICENSE](https://github.com/BlueRival/daemonix/blob/main/LICENSE).
