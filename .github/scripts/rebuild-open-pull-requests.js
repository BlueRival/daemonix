'use strict';

// Rebuilds every open pull request of a repository on the tip of its target branch and
// pushes the result, so each one looks as if it had been started from the tip. The checks
// of the pull request then set its version again.
//
//   node rebuild-open-pull-requests.js <owner/repo> <target branch>
//
// Run inside a full clone whose origin can be pushed to, with GH_TOKEN, BOT_NAME and
// BOT_EMAIL set. The git work is in rebuild-branch.js, which is tested on its own.

const { execFileSync } = require('child_process');
const { git, gitSucceeds } = require('./git');
const { rebuildBranch } = require('./rebuild-branch');

function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8' });
}

function openPullRequests(repository, base) {
  const filter = [
    '--repo',
    repository,
    '--base',
    base,
    '--state',
    'open',
    '--limit',
    '200',
  ];
  const fields = 'number,headRefName,isCrossRepository';
  return JSON.parse(gh(['pr', 'list', ...filter, '--json', fields]));
}

// The lease makes the push fail, and not overwrite, when the author pushed meanwhile.
// Their push starts the checks, which sets things right.
function push(repo, branch, before) {
  const ref = `refs/heads/${branch}`;
  const pushed = gitSucceeds(repo, [
    'push',
    '--quiet',
    `--force-with-lease=${ref}:${before}`,
    'origin',
    `${ref}:${ref}`,
  ]);
  return pushed ? 'pushed' : 'changed while it was rebuilt; left as it is';
}

function askTheAuthor({ repository, base, number, reason }) {
  const body =
    `\`${base}\` moved and this branch could not be rebuilt on it automatically: ` +
    `${reason}. Merge \`${base}\` into this branch locally, resolve it there, and push. ` +
    'The checks then set the version again.';
  gh(['pr', 'comment', String(number), '--repo', repository, '--body', body]);
}

function rebuildOne({ repo, repository, base, bot, pullRequest }) {
  const branch = pullRequest.headRefName;
  // The bot cannot push to a fork. There the version check asks the author instead.
  if (pullRequest.isCrossRepository) {
    return 'from a fork, skipped';
  }
  git(repo, [
    'fetch',
    '--quiet',
    'origin',
    `+refs/heads/${branch}:refs/heads/${branch}`,
  ]);
  const before = git(repo, ['rev-parse', `refs/heads/${branch}`]);
  const result = rebuildBranch({ repo, branch, onto: `origin/${base}`, bot });
  if (result.status === 'needs hands') {
    askTheAuthor({
      repository,
      base,
      number: pullRequest.number,
      reason: result.reason,
    });
    return `needs hands: ${result.reason}`;
  }
  return result.status === 'rebuilt'
    ? `rebuilt, ${push(repo, branch, before)}`
    : result.status;
}

function main([repository, base], env) {
  if (!repository || !base) {
    throw new Error(
      'usage: rebuild-open-pull-requests.js <owner/repo> <target branch>',
    );
  }
  const repo = process.cwd();
  const bot = { name: env.BOT_NAME, email: env.BOT_EMAIL };
  git(repo, [
    'fetch',
    '--quiet',
    'origin',
    `+refs/heads/${base}:refs/remotes/origin/${base}`,
  ]);
  let failures = 0;
  for (const pullRequest of openPullRequests(repository, base)) {
    const label = `#${pullRequest.number} (${pullRequest.headRefName})`;
    // One pull request that fails must be seen, and must not stop the others.
    try {
      console.log(
        `${label}: ${rebuildOne({ repo, repository, base, bot, pullRequest })}`,
      );
    } catch (error) {
      console.log(`::error::${label}: ${error.message}`);
      failures += 1;
    }
  }
  if (failures > 0) {
    throw new Error(`${failures} pull request(s) could not be handled`);
  }
}

try {
  main(process.argv.slice(2), process.env);
} catch (error) {
  console.error(`rebuild-open-pull-requests: ${error.message}`);
  process.exitCode = 1;
}
