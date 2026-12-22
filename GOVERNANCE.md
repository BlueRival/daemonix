# Governance

daemonix is an open-source project of BlueRival, under the MIT license. This page says who decides what.

## Roles

- **Maintainers** are the admins of the BlueRival organization on GitHub. They set the direction of daemonix, approve
  pull requests, decide on security reports, and own the `daemonix` package on npm. Today there is one, @hildoer.
- **Contributors** are anyone who opens an issue, a pull request or a review. Anyone may. `CONTRIBUTING.md` says how.
- **The release bot** is a GitHub App. After a maintainer has approved a pull request and every required check has
  passed, it sets the version and merges. The release workflow then publishes to npm. The bot never decides what
  merges.

## How decisions are made

- A change is a pull request. It merges only after a maintainer approved it and every required check passed.
- `ROADMAP.md` says where daemonix is going.
- A disagreement is discussed in the issue or the pull request, and the maintainers decide.
- A report of a vulnerability follows `SECURITY.md`.
