# Add a feature or change what Daemonix does

1. Take or open the issue, then make a branch from `main`. A change for version 3 branches from `main_v3`.
2. A change to the public interface (the constructor of `Daemonix`, the config keys, the app contract, `stop()`,
   `waitForShutdown()`, the types, or what Daemonix logs and exits with) that can break code written against it
   needs the explicit approval of an owner on the issue before any code is written.
3. Write the test first, in the file of `test/unit` that covers the part, and see it fail. The tests run Daemonix on
   the mocks in `test/unit/mocks.ts`, so no test waits for time to pass. Only `src/system.ts` calls Node.js itself.
   Add a property to `test/unit/properties.test.ts` when the change takes arbitrary config or input.
4. Change the code in `src`. The rules in `CONTRIBUTING.md`, "Build and test", hold: no `any`, no `unknown`, no type
   assertion, no `!` after a value, no function that calls itself, and no comment that switches a lint rule off.
5. A change to a public type: add a use to `test/consumer/use.cts` and `test/consumer/use.mts`, and a wrong use that
   must not compile to `test/consumer/misuse/misuse.mts`, marked like this:

   ```typescript
   // does not compile: <why>
   ```

6. A change to what processes, signals or exits do: extend `test/real`, and say in `test/real/checks.mts` what the
   run must show.
7. A change to a promise of the README: update its section, and its line in `test/FEATURES.md` with the test that
   checks it. The README holds the benefits, the comparison with other tools, how to decide whether to use Daemonix, and
   how to use it correctly. Everything else, such as how a setting works inside, is in `docs`. Update both when both say
   it. Update the example in `site/pages/overview/examples` when it no longer shows the change right. The feature matrix
   is in `site/pages/overview/overview.md` only.
8. Run every check. Coverage is at least 90% of lines, branches, functions and statements.

   ```shell
   npm run format:check
   npm run lint
   npm run typecheck
   npm test
   npm run typecheck:package
   npm run test:real
   ```

9. Open the pull request. Scope: `minor` for a new feature, `major` when existing code can break.
10. When every check has passed, approve your own finished work with the label `release`, without asking anyone. Never
    approve, label or merge a pull request from the public: that waits for an owner. `release.md` has the rules.
