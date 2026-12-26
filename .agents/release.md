# Release

`CONTRIBUTING.md`, "Releases", describes the whole process. The points below are what an agent or a maintainer does
by hand.

- Read the result of every check. Then approve your own finished work, or internal work, with the label `release`,
  without asking anyone. An approving review does the same on a pull request that another account opened.
  `CONTRIBUTING.md`, "Who may approve", has the roles: an AI agent directed by an owner or a release manager is a
  release manager.
- A pull request from the public, or from an unknown source, waits for an owner. An agent reviews it and comments, and
  never approves, labels or merges it.
- On a pull request from Dependabot, first check that only versions change, and that each pinned commit is the one of
  the release it names. Then approve it as internal work.
- Nothing merges past a required test that failed, was skipped or did not run. Only an owner approves skipping a test
  or an exception to one, for that one case, in writing on the pull request. The release tests that a merge starts are
  never disabled or bypassed; `CONTRIBUTING.md`, "Nobody bypasses a test", has the one exception.
- When the approval did not start the queue, start it by hand:

  ```shell
  gh workflow run release.yml -f pull_request=<number>
  ```

- Never set the version, and never edit `CHANGELOG.md` or `site/pages/overview/history.md`. The queue writes them in
  the version commit it adds at the pull request's turn.
- A push to the branch after the approval ends its turn: it needs a new approval.
- When the queue says the branch does not apply on `main`, rebase it on `main`, push, and approve it again.
- Never merge by hand. The release bot merges once every required check passes.
- A release that failed: fix the cause, then run it again for its tag. Never make a new tag for the same version.

  ```shell
  gh workflow run release.yml -f tag=v<version>
  ```

- To check a published package:

  ```shell
  gh attestation verify daemonix-<version>.tgz --repo BlueRival/daemonix --signer-repo BlueRival/.github-oss
  ```
