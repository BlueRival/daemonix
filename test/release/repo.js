'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { git } = require('../../.github/scripts/git');

const AUTHOR = {
  GIT_AUTHOR_NAME: 'Author',
  GIT_AUTHOR_EMAIL: 'author@example.com',
  GIT_COMMITTER_NAME: 'Author',
  GIT_COMMITTER_EMAIL: 'author@example.com',
  GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
  GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
};

const BOT = { name: 'release[bot]', email: 'release[bot]@example.com' };

// A new repository in a temporary directory with one commit on main: a package at the
// given version.
function makeRepo(version) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'release-test-'));
  git(repo, ['init', '-q', '-b', 'main']);
  const manifest = { name: 'sample', version };
  const lock = {
    name: 'sample',
    version,
    lockfileVersion: 3,
    packages: { '': { name: 'sample', version } },
  };
  write(repo, 'package.json', JSON.stringify(manifest, null, 2) + '\n');
  write(repo, 'package-lock.json', JSON.stringify(lock, null, 2) + '\n');
  commitAll(repo, 'Start');
  return repo;
}

function write(repo, file, text) {
  fs.writeFileSync(path.join(repo, file), text);
}

function commitAll(repo, message) {
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '--no-verify', '-m', message], AUTHOR);
  return git(repo, ['rev-parse', 'HEAD']);
}

function removeRepo(repo) {
  fs.rmSync(repo, { recursive: true, force: true });
}

module.exports = { AUTHOR, BOT, makeRepo, write, commitAll, removeRepo };
