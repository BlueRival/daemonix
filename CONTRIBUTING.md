# Contributing to daemonix

Thank you for helping. Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).

- To report a bug or ask for a feature, open an issue and pick its form.
- To report a vulnerability, never open an issue: follow [SECURITY.md](SECURITY.md).
- To change the code or the documentation, open a pull request.

## Your right to contribute

When you open a pull request, you certify the [Developer Certificate of Origin 1.1](https://developercertificate.org)
for every commit in it: you wrote the change, or you have the right to submit it under the Apache License 2.0 of daemonix. You
may add a `Signed-off-by:` line to your commits. The certificate holds either way.

[GOVERNANCE.md](GOVERNANCE.md) says who decides what, and [docs/architecture.md](docs/architecture.md) how daemonix is
built.

## Build and test

If you want to contribute, feel free to. Fork the repo on GitHub, make a branch from `main`, and open a pull request
against `main`. A fix for version 3 goes to `main_v3` instead: see
[Versions and Support](https://github.com/BlueRival/daemonix#versions-and-support).

- Work on Daemonix with the latest LTS version of Node.js, which is Node.js 26 today. `.nvmrc` names it, for
  version managers such as `nvm`. Lint, the type check, the build and the release run on that version only. Older versions of
  Node.js are used for one thing: testing that Daemonix still runs on them. `engines` in `package.json` says which
  versions those are. From the day a newer LTS version exists than the one `.nvmrc` names, every pull request
  fails until Daemonix is moved to it. `.agents/node-lines.md` says how.
- The source is TypeScript, in `src`. The build compiles it into `dist`, which is what the package publishes.
  `dist` is not in git.

  ```shell
  npm run build
  ```

- The scripts in `bin`, `lint` and `.github/scripts` are TypeScript too, and so is the script in `test/real` that
  does the real runs. Node.js runs them as they are, with no build before them. That takes Node.js 22.18.0 or newer
  in the 22 line, and 24.3.0 or newer in the 24 line: before 24.3.0, Node.js prints a warning each time it runs one.
  The scripts in `.github/scripts` measure the health numbers of `.github/metrics.json`. Their tests are in
  `test/release`.
- The only JavaScript files are the apps in `test/real` that the real runs start. Each stands for an app of a user
  of Daemonix that is written in JavaScript. One of them, `site-example.js`, runs the example of the project's page
  on bluerival.com, from `site/`, as the page shows it.
- Run the format check, the lint, the type check and the tests before you open the pull request:

  ```shell
  npm run format:check
  npm run lint
  npm run typecheck
  npm test
  ```

  The pull request runs them again on Node.js 26. It runs the tests on Node.js 22 and 24 too, which are the older versions Node.js still
  supports, and on the oldest version of each that the development scripts run on: 22.18.0 and 24.3.0. The real runs
  test the package on 22.18.0 and 24.0.0, the oldest versions it supports.

- Before you add or remove a system in `.github/pipeline.json`, consider whether differences between systems can
  affect how well daemonix works. JSON does not allow comments, so we explain our choices here.

  We test on Linux (x86 and arm64), macOS (Apple silicon) and FreeBSD (14.4, 14.5 and 15.1) because process handling,
  CPU and memory limits and service managers vary by operating system and processor.

  We test several Linux distributions because they use different service managers. `test/real/service-runs.mts`
  lists the distributions.

  We do not test browsers because daemonix runs only on Node.js.

  We neither support nor test Windows or Intel Macs. Apple is ending support for Intel Macs.

- Add tests with your change. The test run fails when the coverage of lines, branches, functions or statements is
  below 90 percent, the floor in `.github/metrics.json`. Above the floor coverage may fall, and the number of tests
  does not matter. The tests in `test/unit` run Daemonix on mocks of the Node.js cluster, process and timers,
  so no test of Daemonix waits for time to pass. Only the tests of `src/system.ts`, the one file that calls Node.js
  itself, use real timers of at most 1 ms and real processes.
- `.github/metrics.json` holds the health metrics. After the tests, this command measures each one and compares it
  with the file:

  ```shell
  npm run metrics
  ```

  CI fails when coverage is below its floor, when lint warnings or known vulnerabilities get worse, or when the package is
  larger than its ceiling: 125 percent of the median of the comparable packages the file names. Below the ceiling the
  package may grow freely. The OpenSSF Scorecard score and the time from the merge to npm only warn. To record what got better:

  ```shell
  npm run metrics -- --write
  ```

- A change that adds or changes a promise of the README or of this file adds or changes its line in
  `test/FEATURES.md`, with the test that checks it.
- A test fails when `site/`, the project's pages on bluerival.com, breaks a rule the website checks before it takes
  the folder, such as a paragraph longer than 260 characters. A change log item is shown there too, so the same rules
  hold for it. The rules are in `lint/site.mts`.
- The real runs build the package and run it on your machine:

  ```shell
  npm run test:real
  ```

  They run it:
  - with `require` and with `import`, and with real workers;
  - with `stop()` and `waitForShutdown()`;
  - with a worker that cannot be started, a log function that fails, and no log function;
  - with an app that breaks the contract, and with an app whose `init()` never reports or blocks its event loop;
  - with a worker whose memory grows toward its limit;
  - with a primary process that is killed;
  - with an uncaught exception in the primary process, also while the `dinit()` of a worker blocks its event loop;
  - with a worker whose `dinit()` blocks its event loop after its primary process is killed.

  With the name of a Node.js image, the script runs the package in containers of that image instead:

  ```shell
  node test/real/run.mts <package folder> node:26-slim
  ```

  The package runs there under CPU and memory limits, and with an uncaught exception in a primary process
  that is PID 1, and stopped by Docker within its grace period and past it. The last two also run under tini,
  with the option `--init` of Docker, and under dumb-init. With `podman` after the image, it runs the containers under CPU and
  memory limits with Podman, rootless and rootful. With `kubernetes` after the image, it
  runs the same in pods of the Kubernetes cluster that `kubectl` reaches, with the limits set as resources of the pod,
  and stops an app by deleting its pod; CI makes that cluster with kind. With `services` in place of the image, it
  runs the package as a service of each service manager that `test/real/service-runs.mts` lists, in a container whose
  process 1 the service manager is: it starts, stops and restarts the service, and crashes its primary process. What
  each run must show is in
  `test/real/checks.mts`. Its tests are next to it, and run
  with the others.

- This command builds the package and checks its types as a user of the package sees them:

  ```shell
  npm run typecheck:package
  ```

  It uses the files in `test/consumer`: one loads Daemonix with `require`, one with `import`. `test/consumer/misuse` holds
  wrong uses, and `lint/must-not-compile.mts` fails unless the compiler reports an error on exactly the lines marked
  like this:

  ```typescript
  // does not compile: <why>
  ```

- Code style and patterns must conform to `.oxlintrc.json` and to Prettier. A commit formats, lints and type checks.
  The lint covers every JavaScript and TypeScript file, and limits how long, how branched and how hard to follow a
  function in `src`, `lint`, `bin`, `.github/scripts` and the script of the real runs may be. The lint rules of
  Daemonix's own are in `lint/rules.mts`, and their tests in `test/lint`.
- The lint builds the package first. It reads the types of the code, and the two user files in
  `test/consumer` get the types of Daemonix from the built package.
- No `any`, no `unknown`, no type assertion, no `!` after a value, and no function that calls itself. The lint
  fails on each of them.
- In a TypeScript file every lint rule that reads the types of the code is on. Some of what they require: a condition
  is a boolean, a promise is awaited or marked with `void`, a number becomes text through `String()` before it goes
  into a template, and a parameter type lets nothing of the value be changed. `.oxlintrc.json` names each setting
  that is not the strictest one, with the reason. A JavaScript file declares no types, so fewer of these rules run on
  it.
- No comment that switches a lint rule or the type check off for the code next to it, such as
  `oxlint-disable-next-line` or `@ts-ignore`. The lint fails on each of them: `lint/suppressions.mts`
  reads every JavaScript and TypeScript file for them. A rule changes only in `.oxlintrc.json` or `tsconfig.json`.

## Open a pull request

1. Make a branch from `main`, and open a pull request against `main`. A fix for version 3 goes to `main_v3`.
2. Fill in every section of the pull request template.
3. The description states the scope of the change on one line, with `revision`, `minor` or `major`. The release bot sets
   the version from it.

   ```text
   change_scope: revision
   ```

4. The section "Change log" lists each thing a user of daemonix would notice, one item each. A change with
   nothing for users has one item that starts with `Internal:`.
5. Do not set the version, and do not edit `CHANGELOG.md` or `site/pages/overview/history.md`. The release bot
   writes them.

## Releases

Every change reaches `main` through a pull request, and every merged pull request is a release on npm, under the tag
`latest`.

### Who may approve

Anyone may clone or fork this repository, open a pull request, and review one. Nothing merges into `main` without an
approval by someone who may give it. The release bot does the merging.

| Role               | Who                                                                          | May open a pull request on      | May approve                                                                            |
| ------------------ | ---------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------- |
| Owner or admin     | The organization's admins, the `maintainers` team                            | Anything                        | Anything: their own work, internal work, and work from the public or an unknown source |
| Release manager    | Some people, and a personal AI agent directed by an owner or release manager | Anything                        | Their own work and internal work. Never work from the public or an unknown source      |
| Internal developer | The organization's other engineers                                           | Private and public repositories | Nothing                                                                                |
| Public developer   | Everyone else                                                                | Public repositories             | Nothing                                                                                |

- An approval is an approving review of the current head commit, or the label `release`. The label is how owners and
  release managers approve their own work, because GitHub does not let an author approve their own pull request. It
  does not count on a pull request from a fork. A push after the approval needs a new one.
- Owners and release managers approve their own finished work and internal work without asking anyone. This includes
  AI agents.
- A pull request from the public, or from an unknown source, waits for an owner. A release manager or an AI agent
  reviews it and comments, and never approves, labels or merges it.
- A pull request from Dependabot is internal work. Whoever approves it first checks that only versions change, and
  that each pinned commit is the one of the release it names.
- The release queue checks the role of the account at that moment. The version of the queue that daemonix uses accepts
  only accounts with the admin role, and never the release bot. An AI agent works through the account of the person
  who directs it.

### Nobody bypasses a test

- Nothing merges into `main` or `main_v3` past a required test or check that failed, was skipped or did not run. This
  holds for every role, and for the release bot, which merges only through pull requests and never pushes to `main`.
  An outage of SonarQube Cloud or Socket has its own rule: see step 3 below.
- Only an owner approves skipping a test, or an exception to one. The approval covers that one case, and is written on
  the pull request.
- The release tests that a merge starts are never disabled or bypassed, not even by an owner. The one exception is a
  release that is stuck, or a circular dependency that cannot be solved with the test on: an owner approves that one
  case in writing, and the test is on again right after it.

### From a pull request to npm

Each GitHub release has the package exactly as npm has it, with its build provenance signed through Sigstore: which
workflow built it, from which commit. The shared workflow signs, so to check a package:

```shell
gh attestation verify daemonix-<version>.tgz --repo BlueRival/daemonix --signer-repo BlueRival/.github-oss
```

The steps are in the workflow that BlueRival's open-source projects share,
https://github.com/BlueRival/.github-oss. `.github/pipeline.json` holds what is particular to daemonix: its commands,
the systems and versions of Node.js to test on, and where to publish. `.github/workflows/release.yml` names the exact
commit of the shared workflow that daemonix uses.

1. The pull request description has one line, `change_scope`, that states the scope of the change:
   - `revision` for a fix, or a change users do not notice. 3.1.4 becomes 3.1.5.
   - `minor` for a new feature that keeps existing code working. 3.1.4 becomes 3.2.0.
   - `major` for a change that can break existing code. 3.1.4 becomes 4.0.0.

   It also has a section "Change log": a list with one item for each thing a user of daemonix would notice. A
   change with nothing for users has one item that starts with `Internal:`. A description without that section, or
   with an empty one, fails the check "Change log", which also shows the version a merge now would get.

2. A pull request enters the release queue only on an approval of its current head commit by someone who may give it:
   see [Who may approve](#who-may-approve). Passing checks alone never merge anything. When an approval did not start
   the queue, start it by hand: Actions, Release, Run workflow, or the command below. That counts as an approval by the
   account that starts it, so only someone who may approve the pull request does it.

   ```shell
   gh workflow run release.yml -f pull_request=<number>
   ```

   Pull requests are merged one at a time, in the order they were approved. At its turn, the queue puts the branch on
   top of `main` as it is then, and adds one commit last that sets the version in `package.json` and `package-lock.json`, and writes the version, the day and the change log
   items at the top of `CHANGELOG.md` and of `site/pages/overview/history.md`, the release history of the project's
   page on bluerival.com. Do not set the version or edit those two files by hand. When the branch does not apply on
   `main`, the queue says so on the pull request and moves on: rebase the branch on `main`, push, and approve it
   again.

3. Lint and the type check run on the latest LTS version of Node.js. The tests run on each supported version. So
   does a real run: the package is built and packed once, on the latest LTS version, as it is published. That one
   package is then installed and started on each supported version, on a virtual machine and in containers with
   different CPU and memory limits. The number of workers that `'auto'` starts is checked, and so is the heap limit
   each worker gets. So is the replacement of a worker whose memory grows, before it runs out.
   `test/real/run-package.sh` does those runs, and the script `test:real` does the ones that need no container on your
   own machine. Every check has to pass before the merge: lint, the type check, the tests and the real runs on Linux
   (x86 and arm64), macOS and FreeBSD, the service runs, CodeQL, SonarQube Cloud, Socket, the dependency review and
   npm audit. When the service of SonarQube Cloud or Socket is down, the queue merges without its result, and opens
   an issue to read it later. `testTimeMinutes` in `.github/pipeline.json` is the limit for the time of all checks.
   Over the limit is a warning, not a failure: the time depends on how long GitHub takes to find runners.
4. The queue marks that commit with the checks `Version` and `Outside checks`, which only the queue sets, waits until
   the required checks pass, and the release bot merges the pull request. Only then does the next pull request get its
   turn. Two rule sets guard `main`. The rule set `main` requires every check, so nothing reaches `main` outside the
   queue. The rule set `main review` requires a review from a code owner (`.github/CODEOWNERS`); the release bot may
   skip that one rule, on a pull request only, because an approval already let the pull request into the queue. A
   failed check, or a push to the branch, ends the turn; the pull request needs a new approval. The queue never runs
   code from the pull request. It cannot push to a fork, so for a pull request from a fork it pushes the approved
   commit, with its version commit, to the branch `fork/<number>` of this repository, merges a pull request from that
   branch, and closes the fork's pull request with a link to it.
5. Merging tags the commit `v<version>`, and the tag publishes the package to npm and creates the GitHub release.
   Only the release bot can create, move or delete a `v*` tag, and a release goes ahead only for a tag on the merge
   commit of a pull request. The release packs the package from the tag, and publishes it only when it is the same,
   byte for byte, as the one the real runs installed. Releases run one at a time, in the order of their tags. When
   GitHub cancels a job because no runner took it, the failed jobs run again, up to 3 attempts in all. A release that
   fails for any other reason opens an issue, and is run again by hand: Actions, Release, Run workflow, or this
   command:

   ```shell
   gh workflow run release.yml -f tag=v<version>
   ```

   A version of an older major version gets the npm tag `latest-<major>`, and `latest` stays on the newest major
   version.

6. Once the package is published, the release asks bluerival.com to deploy. The website then reads `site/` from
   `main`, checks it, and publishes https://bluerival.com/oss/daemonix with the new version within minutes. When the
   folder does not pass the website's checks, the page stays as it was, and the website opens the issue
   "bluerival.com cannot import site/" here, with every problem it found.

A pull request from Dependabot needs no scope line and no change log. It counts as a revision, and its one change log
item is `Internal:` followed by its title. It is approved as internal work.
