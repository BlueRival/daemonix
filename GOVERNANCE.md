# Governance

daemonix is an open-source project of BlueRival, under the Apache License 2.0. This page says who decides what.

## Roles

- **Maintainers** are the owners: the admins of the BlueRival organization on GitHub. They set the direction of
  daemonix, approve any pull request, decide on security reports, and own the `daemonix` package on npm. Today there is
  one, @hildoer.
- **Release managers** are some people, and a personal AI agent directed by a maintainer or a release manager. They
  approve their own work and internal work, never work from the public or an unknown source.
- **Internal developers** are the organization's other engineers. They open pull requests and approve none.
- **Contributors** are anyone who opens an issue, a pull request or a review. Anyone may. `CONTRIBUTING.md` says how.
- **The release bot** is a GitHub App. After someone who may do so has approved a pull request and every
  required check has passed, it sets the version and merges. The release workflow then publishes to npm. The bot never
  decides what merges.

## How decisions are made

- A change is a pull request. It merges only after someone who may do so approved it and every required check passed.
  `CONTRIBUTING.md`, "Who may approve", has each role.
- A pull request from the public waits for a maintainer. Release managers review it and comment.
- Nobody, in any role, merges past a required test that failed, was skipped or did not run. Only a maintainer approves
  an exception, case by case. `CONTRIBUTING.md`, "Nobody bypasses a test", has the whole rule.
- `ROADMAP.md` says where daemonix is going.
- A disagreement is discussed in the issue or the pull request, and the maintainers decide.
- A report of a vulnerability follows `SECURITY.md`.
