'use strict';

// Prints the runtime dependencies whose major version this branch changes, compared with
// the target branch BASE_REF, separated by spaces. Prints an empty line when there are
// none. Run inside the repository, on the branch.

const fs = require('fs');
const { git } = require('./git');
const { majorRuntimeUpdates } = require('./release-rules');

try {
  const baseRef = process.env.BASE_REF || 'origin/main';
  const base = JSON.parse(
    git(process.cwd(), ['show', `${baseRef}:package.json`]),
  );
  const head = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  console.log(majorRuntimeUpdates(base, head).join(' '));
} catch (error) {
  console.error(`major-runtime-updates: ${error.message}`);
  process.exitCode = 1;
}
