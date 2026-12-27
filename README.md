# daemonix

<img src="https://bluerival.com/oss/daemonix/_assets/_mascot/icon_center_300.png" alt="The daemonix dragon" width="180" align="right">

[![Release](https://github.com/BlueRival/daemonix/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/daemonix/actions/workflows/release.yml)
[![codecov](https://codecov.io/gh/BlueRival/daemonix/branch/main/graph/badge.svg)](https://codecov.io/gh/BlueRival/daemonix)
[![Quality Gate Status](https://sonarqube.us/api/project_badges/measure?project=BlueRival_daemonix&metric=alert_status)](https://sonarqube.us/summary/new_code?id=BlueRival_daemonix)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/daemonix/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/daemonix)
[![Socket Badge](https://badge.socket.dev/npm/package/daemonix)](https://badge.socket.dev/npm/package/daemonix)

**Runs a Node.js app as a cluster of worker processes, keeps the workers running, and stops them in order.**

[Documentation and examples](https://bluerival.com/oss/daemonix) · [Change log](https://github.com/BlueRival/daemonix/blob/main/CHANGELOG.md)

One request throws, and everyone connected to that server gets an error. A deploy stops the process, and the requests it
was still answering are cut off. With daemonix, the other workers keep answering while the one that failed is replaced,
and each worker gets time to finish its open requests before it stops. It is for Node.js servers and queue consumers that
keep running on Linux, macOS or FreeBSD.

- **Every CPU used:** one worker for each CPU, or the number you set. It counts the CPU limit of a container.
- **Failures stay small:** a worker that crashes, or does not start in time, is replaced while the others keep working.
- **Slow memory leaks handled:** a worker whose heap grows steadily toward its limit is replaced before it is full.
- **Clean shutdown:** every signal to stop becomes one shutdown, and your own code closes connections within a time limit.
- **Mistakes show early:** a wrong setting or a wrong result from your code is refused, with a message that says why.
- **Little to add:** your app needs two methods, `init()` and `dinit()`, and daemonix has one dependency.

<br clear="right">

## Compared with other tools

|                                                | daemonix                      | PM2                              | Node.js `cluster` | systemd, Docker or Kubernetes alone |
| ---------------------------------------------- | ----------------------------- | -------------------------------- | ----------------- | ----------------------------------- |
| Uses every CPU for one app                     | Yes                           | Yes                              | You write it      | No                                  |
| Replaces a crashed worker, others keep going   | Yes                           | Yes                              | You write it      | Restarts the whole app              |
| Runs your code before the process stops        | Yes, within a time limit      | Partly, through events           | You write it      | Sends the signal, you write it      |
| Acts on a worker that is running out of memory | Before its heap is full       | After it passes a size you set   | No                | Kills the whole container           |
| Starts your app when the machine starts        | No, the system around it does | Partly                           | No                | Yes                                 |
| What you take on                               | A library, 1 dependency       | A daemon and a command line tool | Nothing, built in | Nothing in your app                 |

daemonix is made to run under systemd, Docker, Kubernetes or a similar system. That system starts the app and restarts
the machine or container; daemonix looks after the processes inside.

The [feature matrix](https://bluerival.com/oss/daemonix#matrix) compares more features, and forever, naught and nodemon
too. [The full comparison](https://github.com/BlueRival/daemonix/blob/main/docs/comparison.md) gives the reasons.

## Should you use it?

Use daemonix when:

- your app is a Node.js server or queue consumer that keeps running;
- one process is not enough, for the load or because a crash must not stop everything;
- open requests, jobs or connections have to be finished before the app stops.

Choose something else when:

- **the app runs on a function platform**, such as AWS Lambda: it gives the workers no socket to share;
- **it has to run on Windows**: daemonix does not support it;
- **you want one tool that also deploys and monitors the app**: PM2 does that;
- **you want a restart when a file changes**, during development: nodemon does that, and works beside daemonix;
- **requests share data in the memory of one process**: workers are separate processes and share no memory. Move that data
  to a store such as Redis first, or set `workers.count` to 1 and lose the second worker.

## Install

```sh
npm install daemonix
```

daemonix runs on Node.js 22.18.0 and newer. It is tested on Linux (x86 and arm64), macOS (Apple silicon)
and FreeBSD.

## Quick start

```javascript
const { createServer } = require('node:http');
const { Daemonix } = require('daemonix');

class App {
  server = createServer((request, response) => response.end('Hello'));

  // start: finished when the app can take requests
  init() {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(8080, () => resolve());
    });
  }

  // stop: finished when every open request has its answer
  dinit() {
    return new Promise((resolve, reject) => {
      this.server.close(error => (error ? reject(error) : resolve()));
    });
  }
}

new Daemonix(new App()).run();
// one worker process for each CPU, at least two, all answering on port 8080
// on SIGTERM or Ctrl+C: each worker runs dinit(), then every process exits
```

## Exports

| Export                            | What it is                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------- |
| [`Daemonix`](#the-daemonix-class) | The class that runs your app. Also the default export.                            |
| [`CONSTANTS`](#constants)         | `CONSTANTS.PROCESS_TYPES`: what `run()` reports, the primary process or a worker. |
| [`Types`](#types)                 | The types of the app, the config and the log function, for TypeScript.            |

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

const daemonix = new Daemonix(new MyApp(), {
  log: (level, message, meta) => console.error(level, message, meta),
  workers: { count: 4, shutdownTimeout: 60000 },
});

await daemonix.run();
```

The config is optional, and so is every setting in it.

### Your app

- **Do the work in `init()`, not in the constructor.** Your code runs in every process, so the constructor runs in the
  primary process too, which never calls `init()`.
- **Finish `init()` only when the app is ready** to take requests, and `dinit()` only when the process may end.
- **Report once, and one way.** Return a promise, or take the callback `done` and call it once. Success has no value;
  failure is an `Error`. Anything else ends the worker with exit code 1. See [the contract](https://github.com/BlueRival/daemonix/blob/main/docs/contract.md).
- **Keep nothing in memory that another request needs.** The next request may go to another worker.

### Settings

| Setting                   | Default                                       | What to know                                                                                                                   |
| ------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `workers.count`           | `'auto'`                                      | One worker for each CPU, and at least 2. Or a whole number from 1 to 4096.                                                     |
| `workers.initTimeout`     | `30000`                                       | Milliseconds for `init()`, then the worker is killed and replaced. Set it to 2 to 3 times the normal start time.               |
| `workers.shutdownTimeout` | `30000`                                       | Milliseconds for `dinit()`, then the worker is killed. Set it to 2 to 3 times the normal stop time.                            |
| `workers.restartTimeout`  | `1000`                                        | Milliseconds to wait before a worker that ended is replaced.                                                                   |
| `workers.memory`          | `{ restartAtPercent: 90, killAtPercent: 95 }` | When a worker is replaced for its memory, in percent of its heap limit. `false` turns it off.                                  |
| `log`                     | errors, to stderr                             | A function that gets the level, the message and details of each line. Pass one to see the lines of level `info` and `warning`. |
| `exitOnUncaughtException` | `true`                                        | `false` is for debugging only, never for production.                                                                           |

A setting that is not valid, or that daemonix does not know, throws an error in the constructor that names it.
[Settings and methods in full](https://github.com/BlueRival/daemonix/blob/main/docs/configuration.md) explains each one.

### Methods

| Method              | What it does                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run()`             | Starts daemonix. Call it once. It reports the [kind of process](#constants): in the primary process when the workers have been started, in a worker when `init()` has finished. |
| `stop()`            | Stops daemonix, as SIGTERM does. In a worker it stops only that worker, which is then replaced.                                                                                 |
| `waitForShutdown()` | Waits until the shutdown is finished. The process exits right after.                                                                                                            |

Each returns a promise, or takes a callback.

### In production

- **Give it a longer grace period than `workers.shutdownTimeout`.** Otherwise the system kills the app while `dinit()`
  still runs. With the default of 30000, set `--stop-timeout 40` in Docker, which waits 10 seconds by itself,
  and `terminationGracePeriodSeconds: 40` in Kubernetes, which waits 30. [Others](https://github.com/BlueRival/daemonix/blob/main/docs/configuration.md#workersshutdowntimeout-default-30000) have the same
  setting.
- **Have it started again after a failure.** An uncaught exception in a worker replaces that worker. One in the primary
  process stops the workers and exits with code 1, and starting it again is the job of the system around it: for example
  `Restart=on-failure` in systemd, or `--restart on-failure` in Docker. See
  [uncaught exceptions](https://github.com/BlueRival/daemonix/blob/main/docs/uncaught-exceptions.md).
- **Give it enough memory:** 4.5 GB for each worker, plus 1 GB, is always enough. [Sizing](https://github.com/BlueRival/daemonix/blob/main/docs/sizing.md) has the exact
  minimums, which are lower on a machine below 15 GB.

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

## More documentation

- [Settings and methods](https://github.com/BlueRival/daemonix/blob/main/docs/configuration.md): every setting and method in full.
- [The contract](https://github.com/BlueRival/daemonix/blob/main/docs/contract.md): what `init()`, `dinit()` and your callbacks may do.
- [Uncaught exceptions](https://github.com/BlueRival/daemonix/blob/main/docs/uncaught-exceptions.md): what happens, and how each process manager starts the app again.
- [Sizing CPU and memory](https://github.com/BlueRival/daemonix/blob/main/docs/sizing.md): how much a machine or container needs.
- [How daemonix works](https://github.com/BlueRival/daemonix/blob/main/docs/how-it-works.md): from start to stop, and how signals reach the processes.
- [The full comparison](https://github.com/BlueRival/daemonix/blob/main/docs/comparison.md) with other tools, and the design principles.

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
| What a method returns, and how often it calls `done`, is not checked.                    | A method reports its outcome once, and one way. A method that breaks [the contract](https://github.com/BlueRival/daemonix/blob/main/docs/contract.md) ends its worker with exit code 1.                   |
| `init()` has no time limit. A worker whose `init()` never reports stays as it is.        | `workers.initTimeout`, default 30000 ms. The primary process kills a worker whose `init()` has not finished by then, also one whose `init()` blocks its event loop, and starts a new one.                 |
| Nothing watches the memory of a worker.                                                  | `workers.memory`, on from 4.1.0. The primary process replaces a worker whose memory is projected to reach 90% of its limit, and kills one projected to reach 95%. `false` turns it off.                   |
| Without a `log` function, Daemonix logs nothing.                                         | Without a `log` function, Daemonix logs only errors, to stderr, one JSON object per line. To log nothing, pass a function that does nothing.                                                              |
| Runs on Node.js 16 and newer.                                                            | Runs on Node.js 22.18.0 and newer.                                                                                                                                                                        |

[Uncaught Exceptions](https://github.com/BlueRival/daemonix/blob/main/docs/uncaught-exceptions.md) describes the two rows about an uncaught exception in full.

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
