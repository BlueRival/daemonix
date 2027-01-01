## 4.5.3 - 2027-01-01

- SECURITY.md says that version 0 is strictly for non-production use, and that all our software is used at your own risk and has no warranty.

## 4.5.2 - 2026-12-28

- Changed: the README says how to ask for a different license.

## 4.5.1 - 2026-12-28

- Changed: the README says how much an install adds: one package of under 200 KB, with no dependencies.

## 4.5.0 - 2026-12-28

- Changed: daemonix has no dependencies. It checks its config and messages itself, and no longer installs zod. It loads faster in every process.
- Changed: two error texts for a config that is not valid. A number too large to be exact gives one line where it gave two, and an object such as a `Date` in place of a number is called `object`.

## 4.4.0 - 2026-12-28

- Changed: the license is now the Apache License 2.0, which includes a patent grant. It was MIT. Versions up to 4.3.0, and all of version 3, stay under MIT.

## 4.3.0 - 2026-12-28

- Daemonix logs an error at start when the system has less than half of the memory its workers need at least, and a warning when it has less than all of it. The line gives the memory there is and the minimum for the number of workers. An app without a `log` function sees the error.

## 4.2.0 - 2026-12-28

- Added: at start, daemonix logs a warning when the system has too little memory for the number of workers.

## 4.1.120 - 2026-12-27

- Changed: the package has more keywords, so it is easier to find on npm.

## 4.1.119 - 2026-12-27

- Changed: the project's page on bluerival.com opens with what a company that runs many services gets from daemonix.

## 4.1.118 - 2026-12-27

- Changed: the first section of the README is called "Node process management built for enterprise".

## 4.1.117 - 2026-12-27

- Changed: the README says what a company that runs many services gets from daemonix. The comparison with other tools is in `docs/comparison.md` on GitHub.

## 4.1.116 - 2026-12-27

- Changed: the README says what daemonix gives you, how it compares, when to use it and how to use it correctly. Every setting and method in full is in `docs/configuration.md` on GitHub.

## 4.1.115 - 2026-12-27

- Changed: the README is shorter, so the npm page can show all of it. The full explanations are in `docs/` on GitHub.

## 4.1.114 - 2026-12-27

- Added: the project's page on bluerival.com shows the feature matrix.

## 4.1.113 - 2026-12-27

- Changed: the feature matrix in the README is split into clearer rows, and its cells about PM2, forever, naught, nodemon and `cluster` are corrected.

## 4.1.112 - 2026-12-27

- Internal: test coverage has a floor of 90 percent, and the number of tests is no longer recorded.

## 4.1.111 - 2026-12-26

- Changed: the project's page on bluerival.com says how many workers you get, what happens when a worker runs low on memory, and what your process manager has to do.

## 4.1.110 - 2026-12-26

- Internal: the documents say who may approve a pull request, and that nobody bypasses a test.

## 4.1.109 - 2026-12-24

- Internal: `CODEOWNERS` names the team that reviews every change by its new name.

## 4.1.108 - 2026-12-24

- Changed: the README no longer shows the OpenSSF Best Practices badge.

## 4.1.107 - 2026-12-24

- Internal: Bump prettier from 3.10.2 to 3.10.3

## 4.1.106 - 2026-12-24

- Fixed: A GitHub release lists the change log entries of its version.

## 4.1.105 - 2026-12-24

- Internal: the property tests use fast-check 5.

## 4.1.104 - 2026-12-24

- Internal: version 3 gets update pull requests of Dependabot.

## 4.1.103 - 2026-12-24

- Changed: the README no longer shows badges for the npm version and the license. The License section still states the license.

## 4.1.102 - 2026-12-24

- Changed: Intel Macs are no longer supported or tested. Apple ends support for them.

## 4.1.101 - 2026-12-23

- Fixed: The documented command to check a published package works again.

## 4.1.100 - 2026-12-23

- Internal: Bump oxlint from 1.95.0 to 1.98.0

## 4.1.99 - 2026-12-23

- Internal: Bump ossf/scorecard-action from 2.5.0 to 2.6.0

## 4.1.98 - 2026-12-23

- Internal: Bump @types/node from 26.6.11 to 26.6.12

## 4.1.97 - 2026-12-23

- Internal: Bump github/codeql-action/upload-sarif from 4.39.3 to 4.39.7 in the codeql-action group across 1 directory

## 4.1.96 - 2026-12-23

- Internal: a release no longer stops when GitHub does not list the pull request of its merge commit.

## 4.1.95 - 2026-12-23

- Internal: a pull request of Dependabot runs on macOS at its turn in the queue, not after every rebase.

## 4.1.94 - 2026-12-23

- Internal: removed the release workflows and scripts that are now shared with other projects.

## 4.1.93 - 2026-12-23

- Internal: releases run on a workflow that is shared with other projects.

## 4.1.92 - 2026-12-22

- Internal: the release queue takes its scripts from the same commit as its workflow.

## 4.1.91 - 2026-12-22

- Internal: a real run that was only slow is made again, up to 3 times, before it fails.

## 4.1.90 - 2026-12-22

- Fixed: the Codecov badge shows the coverage of `main` in place of "unknown".

## 4.1.89 - 2026-12-22

- Internal: a release no longer waits for a scanning service that is down.

## 4.1.88 - 2026-12-22

- Internal: the Podman runs of CI no longer download an image that is already on the machine.

## 4.1.87 - 2026-12-22

- The README shows the coverage badge.
- Internal: CI sends the coverage to Codecov.

## 4.1.86 - 2026-12-22

- Internal: the openSUSE service run leaves a mirror that is too slow, and a service run that cannot boot says which step it was in.

## 4.1.85 - 2026-12-22

- Every code example of the README is in a block that can be copied.

## 4.1.84 - 2026-12-22

- Internal: the commands in the documents for contributors are in blocks that can be copied.

## 4.1.83 - 2026-12-22

- Daemonix is built and checked with TypeScript 7.1.2.

## 4.1.82 - 2026-12-22

- Internal: CodeQL scans the workflows too.

## 4.1.81 - 2026-12-22

- The project's page on bluerival.com shows the badges of the README.

## 4.1.80 - 2026-12-22

- The README and the project's page show the OpenSSF Best Practices badge.

## 4.1.79 - 2026-12-22

- The npm page links to the homepage and to the place to report bugs.

## 4.1.78 - 2026-12-22

- Internal: the tests check the project's pages on bluerival.com against the rules of the website.

## 4.1.77 - 2026-12-22

- New documents on governance, the roadmap, the architecture and the security of Daemonix.

## 4.1.76 - 2026-12-21

- Internal: one file holds every health metric, and `npm run metrics` measures them.

## 4.1.75 - 2026-12-21

- Internal: CI fails on a file Prettier would change.

## 4.1.74 - 2026-12-21

- Internal: `socket.yml` for Socket, which scans the dependency changes of pull requests.

## 4.1.73 - 2026-12-21

- The package is 4 percent smaller: the README no longer repeats the address of each badge.
- Internal: CI fails when the package is larger than 125 percent of the median of comparable packages.

## 4.1.72 - 2026-12-21

- Internal: the CI workflow says which platforms are tested, and why.

## 4.1.71 - 2026-12-21

- Internal: SonarQube Cloud analyzes `src` as code and `test` as tests, and the README shows its quality gate.

## 4.1.70 - 2026-12-21

- Internal: the real runs end a command that hangs at the limit, also one that ignores SIGTERM.

## 4.1.69 - 2026-12-21

- The README shows the Socket badge.

## 4.1.68 - 2026-12-21

- The README follows the layout of the other BlueRival packages: summary, install, quick start and exports first.

## 4.1.67 - 2026-12-21

- Internal: CONTRIBUTING.md, a code of conduct, issue forms, Dependabot and .editorconfig.

## 4.1.66 - 2026-12-21

- Internal: `.agents/` holds the procedures for developing and releasing Daemonix.

## 4.1.65 - 2026-12-21

- Internal: `AGENTS.md` tells agents how to work on Daemonix.

## 4.1.64 - 2026-12-21

- Internal: the release queue runs again a required check that failed before its turn, instead of ending the turn.

## 4.1.63 - 2026-12-21

- Internal: the release history on https://bluerival.com/oss/daemonix lists 4.1.61 and 4.1.62.

## 4.1.62 - 2026-12-21

- Internal: the page https://bluerival.com/oss/daemonix is published from this repository and shows each release within minutes.

## 4.1.61 - 2026-12-21

- Internal: the release queue works for a branch with the name of a file or folder.

## 4.1.60 - 2026-12-21

## 4.1.59 - 2026-12-21

## 4.1.58 - 2026-12-21

## 4.1.57 - 2026-12-21

## 4.1.56 - 2026-12-21

## 4.1.55 - 2026-12-09

## 4.1.54 - 2026-12-09

## 4.1.53 - 2026-12-09

## 4.1.52 - 2026-12-09

## 4.1.51 - 2026-12-09

## 4.1.50 - 2026-12-09

## 4.1.49 - 2026-12-09

## 4.1.48 - 2026-12-09

## 4.1.47 - 2026-12-09

## 4.1.46 - 2026-12-09

## 4.1.45 - 2026-12-09

## 4.1.44 - 2026-12-09

## 4.1.43 - 2026-12-09

## 4.1.42 - 2026-12-09

## 4.1.41 - 2026-12-09

## 4.1.40 - 2026-12-09

## 4.1.39 - 2026-12-09

## 4.1.38 - 2026-12-09

## 4.1.37 - 2026-12-09

## 4.1.36 - 2026-12-09

## 4.1.35 - 2026-12-09

## 4.1.34 - 2026-12-09

## 4.1.33 - 2026-12-09

## 4.1.32 - 2026-12-09

## 4.1.31 - 2026-12-09

## 4.1.30 - 2026-12-09

## 4.1.29 - 2026-12-09

## 4.1.28 - 2026-12-09

## 4.1.27 - 2026-12-08

## 4.1.26 - 2026-12-08

## 4.1.25 - 2026-12-08

## 4.1.24 - 2026-12-08

## 4.1.23 - 2026-12-08

## 4.1.22 - 2026-12-08

## 4.1.21 - 2026-12-08

## 4.1.20 - 2026-12-08

## 4.1.19 - 2026-12-08

## 4.1.18 - 2026-12-08

## 4.1.17 - 2026-12-08

## 4.1.16 - 2026-12-08

## 4.1.15 - 2026-12-08

## 4.1.14 - 2026-12-08

## 4.1.13 - 2026-12-07

## 4.1.12 - 2026-12-08

## 4.1.11 - 2026-12-07

## 4.1.10 - 2026-12-07

## 4.1.9 - 2026-12-07

## 4.1.8 - 2026-12-07

## 4.1.7 - 2026-12-07

## 4.1.6 - 2026-12-07

## 4.1.5 - 2026-12-07

## 4.1.4 - 2026-12-07

## 4.1.3 - 2026-12-07

## 4.1.2 - 2026-12-07

## 4.1.1 - 2026-12-06

## 4.1.0 - 2026-12-06

## 4.0.1 - 2026-12-06

## 4.0.0 - 2026-12-06

## 3.2.6 - 2026-12-06

## 3.2.5 - 2026-12-04

## 3.2.4 - 2026-12-04

## 3.2.3 - 2026-12-04

## 3.2.2 - 2026-12-04

## 3.2.1 - 2026-12-04

## 3.2.0 - 2026-12-04

## 3.1.13 - 2026-12-04

## 3.1.12 - 2026-12-04

## 3.1.11 - 2026-12-04

## 3.1.10 - 2026-12-04

## 3.1.9 - 2026-12-04

## 3.1.8 - 2026-12-04

## 3.1.7 - 2026-12-04

## 3.1.6 - 2026-12-04

## 3.1.5 - 2026-12-04
