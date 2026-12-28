# Comparison

The [README](https://github.com/BlueRival/daemonix#node-process-management-built-for-enterprise) has the short version. This is the full one.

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

## In short

|                                                | daemonix                      | PM2                              | Node.js `cluster` | systemd, Docker or Kubernetes alone |
| ---------------------------------------------- | ----------------------------- | -------------------------------- | ----------------- | ----------------------------------- |
| Uses every CPU for one app                     | Yes                           | Yes                              | You write it      | No                                  |
| Replaces a crashed worker, others keep going   | Yes                           | Yes                              | You write it      | Restarts the whole app              |
| Runs your code before the process stops        | Yes, within a time limit      | Partly, through events           | You write it      | Sends the signal, you write it      |
| Acts on a worker that is running out of memory | Before its heap is full       | After it passes a size you set   | No                | Kills the whole container           |
| Starts your app when the machine starts        | No, the system around it does | Partly                           | No                | Yes                                 |
| What you take on                               | A library, 0 dependencies     | A daemon and a command line tool | Nothing, built in | Nothing in your app                 |

## Feature Matrix

The [feature matrix](https://bluerival.com/oss/daemonix#matrix) is on the project's page. It compares Daemonix, an
orchestrator, and the two together with PM2, forever, naught, nodemon and the native `cluster` module.

Daemonix leaves out the rows marked Not a goal on purpose: each is a job for another tool.

Daemonix replaces a worker whose heap grows toward its limit before the heap is full, so `app.dinit()` runs; see
[workers.memory](configuration.md#workersmemory-on-by-default). That is the Partial in its row: it does not catch memory that jumps
all at once, and it does not keep all the workers together from exhausting the memory of the system. No tool in the
table does that. An orchestrator can only kill the container once it is over its memory limit, and PM2 can only
restart a process once it is over a size you set. Both act after the memory is gone. Preventing it is sizing: see
[Sizing CPU and Memory](sizing.md).

A few notes on how to read the matrix:

- **Daemonix** by itself does not know how to start your service when the machine boots, or how to stop it
  cleanly when the machine shuts down. That is a job for the OS / orchestrator. So Daemonix gets a No on the
  "auto start/stop with the server, container, or cluster" row, on purpose.
- **Daemonix + Orchestrator** is the intended deployment shape. The orchestrator handles boot, host failure,
  scaling, and shutdown lifecycle; Daemonix handles in-process clustering, signal coherence, and graceful
  `dinit()`. Together they cover every row that is a goal.
- The **Orchestrator (systemd / Docker / k8s)** column specifically describes the case where you try to use
  those tools _without_ Daemonix or any other in-process supervisor. The orchestrator can keep _a_ process
  alive, but it has no way to cluster a single Node.js process across CPU cores, no way to call your
  `dinit()` before SIGKILL, and no way to coalesce noisy POSIX signals into one clean shutdown event.

## Why not PM2?

PM2 is the most common alternative, and it does a lot. That is exactly the problem.

- **It is its own daemon.** PM2 runs a long-lived `God` process and a CLI that talks to it over an IPC socket. In
  a container or under systemd, that means you are running a process supervisor inside a process supervisor. The
  outer supervisor (Docker, Kubernetes, systemd) cannot see your real workers, only PM2. Health checks, OOM
  signals, and lifecycle events get muddled.
- **It violates the [12-factor](https://12factor.net) "logs as event streams" rule.** PM2 captures your stdout
  and stderr, writes them to its own files in `~/.pm2/logs`, and then expects you to use its own `logs` command
  and `pm2-logrotate` to read them. In a container, you want the kernel-level stdout stream so that
  `kubectl`, Cloud Logging, Datadog, etc. just work.
- **It bundles deploy, monitoring, ecosystem files, keymetrics, cluster mode, log rotation, startup scripts,
  and more.** This is the opposite of the [Single Responsibility Principle](https://en.wikipedia.org/wiki/SOLID).
  When any one of those features misbehaves, your process management is at risk too.
- **State on disk.** PID files, dump files, module store. None of that survives a container restart and none of
  it should be needed if your orchestrator is doing its job.
- **Heavy dependency surface.** Every transitive dependency is a supply-chain risk in a process that is, by
  definition, the parent of your production code.

Daemonix is a `require()` call. It has no daemon, no socket, no CLI, no state directory, and no
dependencies. Your orchestrator stays in charge.

## Why not forever?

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

## Why not naught?

`naught` was a clever idea: zero-downtime deploys via cluster worker swapping. In practice:

- It is unmaintained.
- It is a CLI / daemon, not a library, and so it has the same "supervisor inside a supervisor" problem as PM2.
- Zero-downtime deploys are now the orchestrator's job (rolling updates in Kubernetes, blue/green in ECS,
  traffic splitting in Cloud Run / App Engine). Solving it inside the Node process is the wrong layer.

Daemonix focuses on the part of the problem that _must_ live inside the Node process (POSIX signal coherence,
clustering, lifecycle) and leaves deployment strategy to the platform that owns deployment.

## Why not nodemon?

`nodemon` is a development tool. It restarts your process when files change. That is not what Daemonix is for,
and it is not what you want in production. The two tools are complementary:

- Use `nodemon` (or `tsx` in its watch mode, etc.) in development.
- Use Daemonix in every environment, including development, to get the same lifecycle behavior locally that you
  get in production. (Dev/prod parity is [factor X](https://12factor.net/dev-prod-parity) of 12-factor.)

## Why not the native `cluster` module?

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

That code is hard to get right (see [Signals Processing](how-it-works.md#signals-processing) for why). Daemonix is the
shared, tested implementation of exactly that code, and nothing else.

## Why not just systemd, Docker, or Kubernetes?

This subsection is specifically about the case of using systemd, Docker, or Kubernetes _alone_: that is,
trying to solve all of the Node.js process-management concerns with the orchestrator and nothing else, no
Daemonix and no other in-process supervisor. That is the column labeled "Orchestrator (systemd / Docker / k8s)" in
the feature matrix.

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

## Design Principles

These are the rules Daemonix holds itself to. They are why the feature matrix looks the way it does.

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
- **Small surface, no dependencies.** Installing daemonix installs one package of under 200 KB. The smaller the
  supervisor, the smaller the blast radius when something goes wrong.
- **Portability over features.** Any modern Linux/Unix, any orchestrator, any CI/CD, any logging backend.
  Daemonix has no opinion about how you ship code or where it runs.
- **Do one thing well.** If a feature can live outside Daemonix, it does.
