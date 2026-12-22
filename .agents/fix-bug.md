# Fix a bug

1. Reproduce the report with the shortest app, on the Node.js version and system it names.
2. Write a test in `test/unit` that fails the same way, before any fix. A bug that needs real processes, signals or
   a container gets its run in `test/real` as well.
3. Find the first wrong decision in the code, and fix it there. Do not add a special case where the fault only
   shows.
4. When the bug comes from a kind of config or input, add that kind to the generators in
   `test/unit/properties.test.ts`.
5. Run the checks:

   ```shell
   npm run format:check
   npm run lint
   npm run typecheck
   npm test
   npm run test:real
   ```

6. Open the pull request with scope `revision`, and a change log item that starts with `Fixed:`. A fix that version 3
   needs too gets a second pull request into `main_v3`.
