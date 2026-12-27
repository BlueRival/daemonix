# Your app, settings and methods

The [README](https://github.com/BlueRival/daemonix#settings) has each setting in one line. This is the full text.

## Basic Usage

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
and also calls `done`, ends the worker with exit code 1. [The Contract](contract.md) has every rule, and the reason.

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

## Advanced Usage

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

## Methods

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
- A worker in which `app.init()` or `app.dinit()` breaks [the contract](contract.md) logs how and exits at once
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
  process first stops its workers, as [Uncaught Exceptions](uncaught-exceptions.md) describes.
- A callback that throws, or that returns a promise that is rejected, is handled as an
  [uncaught exception](uncaught-exceptions.md). The log line says which callback it was.
- When a worker is stopped by itself, with `stop()` or with SIGTERM to that worker, the primary process starts a new
  worker in its place.

## app

An instance with the methods `init` and `dinit`, as described in [Basic Usage](#basic-usage). Anything else throws an
error in the constructor.

## config.log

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

## config.workers

### workers.count: default 'auto'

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

[Sizing CPU and Memory](sizing.md) says how much CPU and memory to give the count that `'auto'` picks.

### workers.initTimeout: default 30000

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

### workers.memory: on by default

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
then too the heap limit V8 reports is used. [Sizing CPU and Memory](sizing.md) says how much memory the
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

### workers.restartTimeout: default 1000

If a worker process exits unexpectedly, this is how long in ms Daemonix waits before starting a new one. It waits the
same time before it tries again to start a worker that could not be started. A whole number from 0 to 2147483647.

### workers.shutdownTimeout: default 30000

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

## config.exitOnUncaughtException: default true

With `true`, a process exits with code 1 on an uncaught exception, as [Uncaught Exceptions](uncaught-exceptions.md)
describes. The setting holds for the primary process and for every worker.

This should only be set to `false` for testing and debugging. NEVER release production code with this set to `false`.
Only set this to `false` if you have an uncaught exception firing and you are trying to debug application state
without the process exiting. Daemonix logs a warning at level `error` at the start and at every uncaught exception
while it is `false`.

In version 3 this setting was `workers.restartOnException`.
