# Assurance case

This page argues why daemonix meets its security requirements: the threats it considers, where it stops trusting, the
design principles it applies, and how it counters common weaknesses. `docs/architecture.md` describes the parts named
here.

## Security requirements

1. A fault in one worker does not end the primary process or the other workers.
2. A signal to stop always ends every process daemonix started, within the time limits of the config.
3. Code given to daemonix, such as the app and the log function, cannot put daemonix into a state it does not handle.
4. daemonix opens no network port, and writes nothing except log lines, through the log function or to stderr.
5. The published package holds only the code built from this repository by its release workflow.

## Threat model

daemonix is a library inside the caller's processes. It has the permissions of those processes and no others. The
threats it considers:

- An app that throws, hangs, never reports, reports twice, or uses more and more memory.
- A log function or a callback that throws, or whose promise is rejected.
- A message between the processes that is not one of daemonix's own, or is not formed right.
- A config with wrong values.
- A change to the published package that did not come from a reviewed pull request: a stolen token, a tampered build,
  a hostile dependency.

Out of scope: an attacker who can already run code in the processes or send them signals, and the security of the app
itself, such as the requests its server answers.

## Trust boundaries

1. **The config.** daemonix checks every setting: its type, its range, and that no setting is unknown. A config that is
   not valid throws, so daemonix never runs with one.
2. **The app, the log function and the callbacks.** daemonix trusts nothing they do. Each call goes through one place,
   which catches what is thrown and handles every promise.
3. **The messages from a worker.** The primary process acts only on a message that is exactly one of daemonix's own.
4. **The files of the operating system.** The CPU limit of a container is read from the cgroup files, and a value is
   used only when it has the form the kernel writes.
5. **The release.** Only a pull request approved by someone who may do so enters the release queue: an owner for any
   work, a release manager for internal work only. Every required check passes before the merge, and only the release
   workflow publishes, with provenance.

## Secure design principles

- **Economy of mechanism:** daemonix does one job, and has no runtime dependencies.
- **Fail-safe defaults:** a worker in an unknown state ends and is replaced. Every wait on the app has a time limit.
- **Complete mediation:** every call of outside code and every message goes through the same checks, every time.
- **Least privilege:** daemonix never raises its permissions. CI jobs ask only for the permissions each needs, and the
  workflow token is read-only by default.
- **Open design:** the code, the tests and the release process are public in this repository.

## Countering common weaknesses

- **Injection:** daemonix starts workers with the cluster of Node.js. It runs one shell script, which ends a worker whose
  `app.dinit()` blocks. The text of the script is fixed, and every value reaches it as an argument, never as part of the
  script.
- **Unchecked input:** the checks in `src/validate.ts` cover the config, the app and the messages. A lint rule refuses values of an unknown type.
- **Running out of memory:** a worker is replaced before its heap is full. This does not cover memory that jumps all at
  once, nor all workers together using up the memory of the system. The README says so.
- **Processes left behind:** a worker whose primary process is gone stops itself.
- **Unhandled errors:** an uncaught exception is logged and ends its process with exit code 1. It is never ignored.
- **Recursion:** a lint rule of the project refuses it.
- **Memory safety:** daemonix is TypeScript on Node.js, which is memory safe.
- **Supply chain:** there is no runtime dependency, and the lock file pins the development packages.
  Dependabot, the audit of npm, the dependency review and Socket check them. Actions are pinned by commit SHA.

## Evidence

- Tests: unit tests that cover at least 90% of statements, branches, functions and lines. Real runs of the packed
  package on Linux, macOS and FreeBSD, in containers, in Kubernetes, and under real service managers. `test/FEATURES.md`
  names the test of each promise.
- Static analysis: CodeQL, SonarQube Cloud, oxlint with type-aware rules and zero warnings, and the type check.
- Scores: the OpenSSF Scorecard and the OpenSSF Best Practices level.
