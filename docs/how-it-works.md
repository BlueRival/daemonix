# How Daemonix works

Daemonix aims to be a very simple interface that does some very important things. In order of most, to least important:

1. Handles start and stop signals from the OS in a consistent, graceful manner.
1. Handles uncaught exceptions by logging them and exiting the process with code 1.
1. Handles un-expected process exits with a delay and restart.
1. Handles clustering to utilize multiple CPUs and to help balance memory/CPU consumption.
1. Logs what it is doing: to the log function you supply, or to stderr through its own.

## Life-Cycle

First thing to describe is how Daemonix manages the life cycle of your daemon. We will start at the command prompt in
this example, but you could be starting your daemon from systemd, a container, or any other process start/stop
management tool in your OS.

- Start your daemon with something like this:

  ```shell
  node server.js
  ```

- Your code creates the app, and an instance of `Daemonix` with the app and the config. Daemonix checks the app and the config, and throws
  when either is not valid. Nothing else happens yet.
- Your code calls `run()`. From here Daemonix manages the process.
- Daemonix determines if it is running as the primary process, or as a worker process. The first process is always
  the primary. Only the primary process creates worker processes.
  - Primary process
    - Daemonix determines the number of workers from `workers.count`. With `'auto'`, the default, it is one worker
      per CPU the process may use, with a minimum of 2; see [workers.count](https://github.com/BlueRival/daemonix#workerscount-default-auto). A number is
      used as given, regardless of CPU count.
    - Daemonix starts that number of workers in a [Node.js cluster](https://nodejs.org/api/cluster.html).
    - Daemonix replaces a worker whose memory grows toward its limit; see
      [workers.memory](https://github.com/BlueRival/daemonix#workersmemory-on-by-default).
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
      [Uncaught Exceptions](uncaught-exceptions.md).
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
      process starts a new worker to replace it. See [Uncaught Exceptions](uncaught-exceptions.md).
    - If the primary process is gone without stopping the worker, for example because it was killed, Daemonix logs it
      and stops the worker the same way as on SIGTERM.

## Signals Processing

In general purpose operating systems the relationship between your code and the operating system looks like this.

```text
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

```text
code
=|=|==||==
process
=|===|=|=
kernel
```

An ideal scenario would look like this.

```text
code
=|=====
process
=||==|=|=|=
kernel
```

In this scenario all the signals are compressed into a single coherent event. Daemonix implements in code, thus
it is independent of your OS. Daemonix runs here, with your code, filtering the POSIX signals.

```text
code
--|----
daemonix
=|=|==||==
process
=||==|=|=|=
kernel
```

In order to achieve this Daemonix implements the following logic to process signals in the primary and worker processes.

### Primary Process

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

### Worker Process

Worker processes ignore every signal that would end them, except SIGTERM and the ones Node.js reserves or uses
itself. SIGINT can sometimes propagate from the OS or other places and break the graceful shutdown logic you worked so
hard to implement. A terminal sends Ctrl+C (SIGINT), Ctrl+\ (SIGQUIT) and a hang-up (SIGHUP) to every process of its
group, workers included. The solution is that the primary process will issue a SIGTERM signal to a worker process when
it should stop.

A worker ignores SIGINT, SIGHUP, SIGQUIT, SIGABRT, SIGALRM, SIGUSR2, SIGVTALRM, SIGXCPU, SIGXFSZ, SIGSYS, SIGTRAP and
SIGIO, and on Linux SIGPWR and SIGSTKFLT. It logs each one at level `info`:

```text
worker process ignored SIGQUIT signal
```

These still end a worker: SIGKILL and SIGSTOP, which no process can handle; SIGBUS, SIGFPE, SIGSEGV and SIGILL, after
which no JavaScript may run; SIGUSR1, with which Node.js starts its inspector; and SIGPROF, with which V8 samples its
CPU profiles. Node.js itself ignores SIGPIPE.

If a user sends a SIGTERM or SIGKILL signal to a worker process, it will shutdown according to that signal type, but the
primary will not expect this. The primary will start a new worker after `workers.restartTimeout`. If a user sends a
SIGINT signal to a worker process it will be ignored always.

The worker process should only be started/stopped by the primary process under normal circumstances. The only time it
may make sense to try and manipulate a child process directly is for unusual debugging situations.
