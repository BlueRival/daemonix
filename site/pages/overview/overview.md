## Node process management built for enterprise {#enterprise}

daemonix is built for the way enterprises already run Node.js: many services, many teams, and a platform that is already in place.

### Release in working hours

Each worker gets time to finish its open requests before it stops, so a rolling deploy doesn't cut customers off. With hundreds of services that deploy every day, cut-off requests would be a constant error rate.

### Fewer people woken at night

A crash or a slow memory leak costs one worker, not the service. In 200 containers with 8 workers each, that is 1 of 1,600.

### Keep the platform you have

Kubernetes, Datadog and Terraform stay in charge of what they do now. There is no second system to run, secure and teach to every team.

### Every service behaves the same

Each one starts, stops and fails in the same way, so an engineer on call can handle a service they have never seen.

### Easy to approve

daemonix has no dependencies: an install adds one package of under 200 KB. It has the Apache 2.0 license, which includes a patent grant. PM2 has 24 direct dependencies and the AGPL-3.0 license.

If you need a different license, write to `oss@bluerival.com` and we will discuss the details.

## Overview {#points}

### How many workers you get

Each worker runs a copy of your app. By default, daemonix starts one worker for each CPU your app can use, with a minimum of two. You can also set the worker count yourself.

### Maintains active workers

When a worker stops unexpectedly, daemonix ensures it is properly cleared and a fresh worker started in its place.

### When a worker runs low on memory

If a worker's heap grows steadily toward its limit, daemonix can start a replacement before stopping the old worker. A sudden jump can fill the heap too fast for daemonix to react. Memory outside the heap doesn't count toward that limit.

### How long workers have to finish

When the system stops your app, each worker gets up to 30 seconds by default to finish what it's doing. In Docker or Kubernetes, set the grace period longer than `workers.shutdownTimeout` so the container doesn't stop too soon.

### Who restarts your app

You can start and stop your app with systemd, Docker or Kubernetes. The primary process in daemonix replaces workers. Set your process manager to restart the app if the primary process fails.

## Feature matrix {#matrix}

![Yes] supported, first-class. ![Partial] partial, awkward or opinionated. ![No] not supported. ![Not a goal] out of scope on purpose.

| Concern                                                           | **Daemonix**                                                                                                                 | **Orchestrator (systemd / Docker / k8s)** | **Daemonix + Orchestrator** | PM2                             | forever                            | naught                       | nodemon                         | native `cluster`        |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | --------------------------- | ------------------------------- | ---------------------------------- | ---------------------------- | ------------------------------- | ----------------------- |
| Pure library (no global install, no daemon binary)                | ![Yes]                                                                                                                       | ![No]                                     | ![Yes]                      | ![No]                           | ![No]                              | ![No]                        | ![No]                           | ![Yes]                  |
| Single, narrow responsibility (SRP)                               | ![Yes]                                                                                                                       | ![Yes]                                    | ![Yes]                      | ![No]                           | ![Partial]                         | ![Partial]                   | ![Partial]                      | ![Yes]                  |
| Multi-CPU clustering with auto worker count                       | ![Yes]                                                                                                                       | ![No]                                     | ![Yes]                      | ![Yes]                          | ![No]                              | ![Yes]                       | ![No]                           | ![Partial] manual       |
| Coherent POSIX signal handling (SIGINT/SIGTERM funneled)          | ![Yes]                                                                                                                       | ![Partial]                                | ![Yes]                      | ![Partial]                      | ![No]                              | ![Partial]                   | ![No]                           | ![No]                   |
| Graceful shutdown lifecycle (`init` / `dinit`)                    | ![Yes]                                                                                                                       | ![No]                                     | ![Yes]                      | ![Partial] events               | ![No]                              | ![Partial]                   | ![No]                           | ![No]                   |
| Bounded shutdown timeout with forced kill                         | ![Yes]                                                                                                                       | ![Yes]                                    | ![Yes]                      | ![Yes]                          | ![Partial] only in forever-monitor | ![Partial] off by default    | ![No]                           | ![No]                   |
| Restart on uncaught exception (controlled)                        | ![Partial] workers only                                                                                                      | ![Partial] whole container                | ![Yes]                      | ![Yes]                          | ![Yes]                             | ![Yes]                       | ![Partial] after a file changes | ![No]                   |
| Memory management: replaces a worker before it runs out of memory | ![Partial] [workers only](https://github.com/BlueRival/daemonix/blob/main/docs/configuration.md#workersmemory-on-by-default) | ![Partial] kills the whole container      | ![Partial] workers only     | ![Partial] restarts             | ![No]                              | ![No]                        | ![No]                           | ![No]                   |
| Auto start/stop with the server, container, or cluster            | ![No]                                                                                                                        | ![Yes]                                    | ![Yes]                      | ![Partial]                      | ![No]                              | ![No]                        | ![No]                           | ![No]                   |
| 12-factor logs to stdout/stderr (no log files)                    | ![Yes]                                                                                                                       | ![Yes]                                    | ![Yes]                      | ![Partial] own files by default | ![No]                              | ![Partial]                   | ![Partial]                      | ![Yes]                  |
| 12-factor config from the environment                             | ![Yes]                                                                                                                       | ![Yes]                                    | ![Yes]                      | ![Partial] JSON                 | ![Partial]                         | ![Partial]                   | ![Partial]                      | ![Yes]                  |
| No PID files, no state on disk                                    | ![Yes]                                                                                                                       | ![Yes]                                    | ![Yes]                      | ![No]                           | ![No]                              | ![No]                        | ![No]                           | ![Yes]                  |
| Container-native (PID 1 friendly, no double supervisor)           | ![Yes]                                                                                                                       | ![Yes]                                    | ![Yes]                      | ![Partial] with `pm2-runtime`   | ![No]                              | ![Partial]                   | ![No]                           | ![Yes]                  |
| Works under any orchestrator (k8s, ECS, Nomad, Cloud Run)         | ![Yes]                                                                                                                       | n/a                                       | ![Yes]                      | ![Partial]                      | ![Partial]                         | ![Partial]                   | ![No]                           | ![Yes]                  |
| Tiny dependency footprint                                         | ![Yes] none                                                                                                                  | n/a                                       | ![Yes] 1 direct             | ![No] 24 direct                 | ![Partial] 14 direct               | ![Yes] 2 direct              | ![Partial] 10 direct            | ![Yes] built in         |
| TypeScript types shipped                                          | ![Yes]                                                                                                                       | n/a                                       | ![Yes]                      | ![Yes]                          | ![No]                              | ![No]                        | ![Yes]                          | ![Yes] in `@types/node` |
| Deploy                                                            | ![Not a goal] \*                                                                                                             | ![Not a goal] \*                          | ![Not a goal] \*            | ![Yes]                          | ![No]                              | ![Partial] swaps in new code | ![No]                           | ![No]                   |
| Monitoring                                                        | ![Not a goal] \*\*                                                                                                           | ![Not a goal] \*\*                        | ![Not a goal] \*\*          | ![Yes]                          | ![No]                              | ![No]                        | ![No]                           | ![No]                   |
| Log rotation                                                      | ![Not a goal] \*\*\*                                                                                                         | ![Yes] \*\*\*\*                           | ![Yes] \*\*\*\*             | ![Partial] separate module      | ![No]                              | ![Yes]                       | ![No]                           | ![No]                   |
| File-watching / dev reload                                        | ![Not a goal] \*\*\*\*\*                                                                                                     | ![Not a goal]                             | ![Not a goal] \*\*\*\*\*    | ![Yes]                          | ![Yes]                             | ![No]                        | ![Yes]                          | ![No]                   |
| Windows support                                                   | ![Not a goal]                                                                                                                | ![Partial]                                | ![Not a goal]               | ![Yes]                          | ![Yes]                             | ![No]                        | ![Yes]                          | ![Yes]                  |

\* Deploy: Enterprises use Terraform, Pulumi or similar.

\*\* Monitoring: Enterprises use Datadog, New Relic, native cloud tools, Prometheus and so on.

\*\*\* Log rotation in Daemonix: use your orchestrator.

\*\*\*\* Log rotation in an orchestrator: they all let you connect logging through configuration.

\*\*\*\*\* File-watching and dev reload: that is the job of a dev tool, which sits above the process. Daemonix is within the process.

[No]: https://bluerival.com/oss/daemonix/_assets/matrix/no.svg
[Not a goal]: https://bluerival.com/oss/daemonix/_assets/matrix/not-a-goal.svg
[Partial]: https://bluerival.com/oss/daemonix/_assets/matrix/partial.svg
[Yes]: https://bluerival.com/oss/daemonix/_assets/matrix/yes.svg
