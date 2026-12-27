# Daemonix

Daemonix is an open-source npm package that runs a Node.js app as a well-behaved process tree: workers, graceful
shutdown and crash recovery. Its home page is https://bluerival.com/oss/daemonix.

- `CONTRIBUTING.md` says how to work on Daemonix: "Build and test" for the toolchain and the checks, "Releases" for
  how a change reaches npm. Follow both.
- Work on Node.js 26, as `.nvmrc` says. `engines` in `package.json` names the oldest version Daemonix runs on.
- Before a commit, run:

  ```shell
  npm run format:check
  npm run lint
  npm run typecheck
  npm test
  ```

  A change to a public type also needs the first of these, and a change to what runs across processes the second:

  ```shell
  npm run typecheck:package
  npm run test:real
  ```

  The pre-commit
  hook runs Prettier, the lint and the type check.

- Code is TypeScript in `src`, built into `dist`. Coverage is at least 90% of lines, branches,
  functions and statements.
- A pull request description has one `change_scope` line: `revision`, `minor` or `major`, and a "Change log"
  section that lists what a user would notice. Never set the version by hand, and never edit `CHANGELOG.md` or
  `site/pages/overview/history.md`: the release bot writes them.
- `site` is the folder of the home page. Its example runs in the real runs, the script `test:real`.
- Every change has a GitHub issue, and one pull request per issue. The description names it:

  ```text
  Closes #<number>
  ```

- A fix for version 3 goes to the branch `main_v3`.

## Procedures

Read the file in `.agents/` that matches the work before starting it. `.agents/index.md` lists them.
