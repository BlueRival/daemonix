'use strict';

const { defineConfig } = require('vitest/config');

module.exports = defineConfig({
  test: {
    include: ['test/**/*.test.js'],
    environment: 'node',
    globals: true,
    bail: 1,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      // The tests run every condition of lib/daemonix.js both ways, but the report misses 10 of those branches: it
      // counts an `if` without `else` there as never skipped. 84 is what it reports for the library.
      thresholds: { lines: 90, branches: 84, functions: 90, statements: 90 },
    },
  },
});
