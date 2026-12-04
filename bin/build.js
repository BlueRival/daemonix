'use strict';

// Builds the package that is published: removes dist, then compiles src into it. A file
// left in dist from an earlier build would otherwise be published with the new ones.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');

fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });

const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const built = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], {
  cwd: root,
  stdio: 'inherit',
});
process.exitCode = built.status === 0 ? 0 : 1;
