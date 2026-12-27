# Uncaught Exceptions

After an uncaught exception the state of a process is not known. Daemonix logs the exception and ends the process with
exit code 1. It does not start the process again.

| Where the exception is thrown | What Daemonix does                                                                                                                                                                 | What happens next                                                       |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| A worker process              | Logs the exception. Exits the worker at once with code 1, without `app.dinit()`.                                                                                                   | The primary process starts a new worker after `workers.restartTimeout`. |
| The primary process           | Logs the exception. Sends SIGTERM to every worker, so each one runs `app.dinit()`. Waits for them up to `workers.shutdownTimeout`, kills any still running, and exits with code 1. | Whatever started Daemonix gets exit code 1.                             |

The line Daemonix logs has the level `error`, the message of the error, and the stack trace as `meta`. JavaScript can
throw any value. When the value is not an Error, the message shows the value, and there is no stack trace:

```text
UNCAUGHT EXCEPTION: no database
UNCAUGHT EXCEPTION: a value that is not an Error was thrown: null
```

Daemonix catches an exception itself where code it was given throws and nothing else can take the exception: a
method of the app that throws after it called `done`, and a callback given to `run()`, `stop()` or
`waitForShutdown()` that throws or returns a promise that is rejected. It handles that exception the same way, and
the message says where it was thrown:

```text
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
a container runtime. Set it to start Daemonix again after a failure.
Each of these settings takes exit code 1 as one:

```text
systemd    Restart=on-failure
Docker     --restart on-failure
OpenRC     supervisor=supervise-daemon
FreeBSD    daemon -r, in the rc.d script
launchd    KeepAlive, with SuccessfulExit false
```

A longrun of s6-overlay needs no setting: s6 starts it again after every exit. Nor does a program of supervisord: its
defaults for `autorestart` and `exitcodes` start it again after exit code 1.

**A primary process that is killed.** A primary process killed with SIGKILL, for example by the kernel when the
system runs out of memory, can do nothing more. Each worker sees its channel to the primary process close, logs it at
level `error`, runs `app.dinit()` within `workers.shutdownTimeout`, and exits. A worker whose `app.dinit()` blocks its
event loop cannot run a timer, so a `/bin/sh` process that the worker starts writes why to stderr and kills it with SIGKILL 1
second after `workers.shutdownTimeout`. One case is out of reach: in a container
where the primary process is the first process, PID 1, the kernel kills every other process in the container when it
exits, so the workers end without `app.dinit()`. The same holds under an init process that exits with its child, such
as tini, which Docker starts as PID 1 with the option `--init`, or dumb-init.

With `exitOnUncaughtException` set to `false`, nothing of this happens: the exception is logged and the process keeps
running.
