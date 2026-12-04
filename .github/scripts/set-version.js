'use strict';

// Makes a pull request branch hold the version that follows the version of its target
// branch, as a commit of its own. It commits and never pushes, so the caller decides when
// the result is published.
//
//   node set-version.js <scope>           set the version (needs BOT_NAME and BOT_EMAIL)
//   node set-version.js --check <scope>   only fail when the branch holds another version
//
// BASE_REF names the target branch as this clone knows it. Run inside the repository.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { git, gitSucceeds, identity } = require('./git');
const { nextVersion, highestVersion } = require('./release-rules');

const FILES = ['package.json', 'package-lock.json'];

// The version a pull request is raised from: the higher of the package version on the
// target branch and the highest release tag vX.Y.Z that branch holds. Both are read because
// either can be behind: a version that was never released must not be lowered by an older
// tag, and a tag must not be reused when the package file was left behind.
function baseVersion(repo, baseRef) {
  const manifest = JSON.parse(git(repo, ['show', `${baseRef}:package.json`]));
  const tags = git(repo, ['tag', '--list', 'v*', '--merged', baseRef]).split(
    '\n',
  );
  return highestVersion([manifest.version, ...tags.map(tag => tag.slice(1))]);
}

function wantedVersion(repo, baseRef, scope) {
  return nextVersion(baseVersion(repo, baseRef), scope);
}

function currentVersion(repo) {
  const manifest = fs.readFileSync(path.join(repo, 'package.json'), 'utf8');
  return JSON.parse(manifest).version;
}

function setVersion({ repo, baseRef, scope, bot }) {
  const author = identity(bot);
  const version = wantedVersion(repo, baseRef, scope);
  execFileSync(
    'npm',
    [
      'version',
      version,
      '--no-git-tag-version',
      '--allow-same-version',
      '--ignore-scripts',
    ],
    { cwd: repo, stdio: 'ignore' },
  );
  git(repo, ['add', ...FILES]);
  if (gitSucceeds(repo, ['diff', '--cached', '--quiet', '--', ...FILES])) {
    return { version, committed: false };
  }
  // Two -m options make the trailer its own paragraph, which is where git looks for one.
  // The trailer is how the rebuild of a branch finds this commit and leaves it out.
  git(
    repo,
    ['-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify']
      .concat(['-m', `Set version to ${version}`, '-m', 'Version-Commit: true'])
      .concat(['--', ...FILES]),
    author,
  );
  return { version, committed: true };
}

// Does what the command line asks, in the repository at `repo`. Returns the line to print.
function main(args, env, repo) {
  const check = args[0] === '--check';
  const scope = check ? args[1] : args[0];
  const baseRef = env.BASE_REF || 'origin/main';
  if (check) {
    const wanted = wantedVersion(repo, baseRef, scope);
    const have = currentVersion(repo);
    if (have !== wanted) {
      throw new Error(
        `package.json and package-lock.json must hold version ${wanted} ` +
          `(change_scope is ${scope}); the branch holds ${have}. ` +
          `Run: npm version ${wanted} --no-git-tag-version`,
      );
    }
    return `version: ${wanted}`;
  }
  const bot = { name: env.BOT_NAME, email: env.BOT_EMAIL };
  const result = setVersion({ repo, baseRef, scope, bot });
  return `version: ${result.version} (${result.committed ? 'committed' : 'unchanged'})`;
}

if (require.main === module) {
  try {
    console.log(main(process.argv.slice(2), process.env, process.cwd()));
  } catch (error) {
    console.error(`set-version: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { main, setVersion, wantedVersion };
