'use strict';

const { defineConfig } = require('vitest/config');

module.exports = defineConfig({
  test: {
    include: ['test/**/*.test.{js,ts}'],
    environment: 'node',
    globals: true,
    bail: 1,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      // Branches stay at 85 until the count for lib/daemonix.js can be trusted: the report lists lines as never
      // run that the tests prove do run, and counts an `if` without `else` there as never skipped.
      thresholds: { lines: 90, branches: 85, functions: 90, statements: 90 },
    },
  },
});
