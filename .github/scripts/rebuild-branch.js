'use strict';

// Rebuilds a branch on top of another commit without its version commits, in a throwaway
// working tree. The branch moves only at the very end, so every failure leaves it exactly
// where it was. Never pushes.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { git, gitSucceeds, committer } = require('./git');

function isVersionCommit(repo, commit) {
  const format = '--format=%(trailers:key=Version-Commit,valueonly)';
  return git(repo, ['log', '-1', format, commit]) === 'true';
}

function list(text) {
  return text === '' ? [] : text.split('\n');
}

// Applies each commit in the working tree, keeping its author, date and message. Returns
// the number of commits made, or the subject of the commit that did not apply.
function pick(tree, commits, env) {
  let made = 0;
  for (const commit of commits) {
    if (!gitSucceeds(tree, ['cherry-pick', '-n', commit])) {
      return { conflict: git(tree, ['log', '-1', '--format=%s', commit]) };
    }
    // A change the new base already has leaves nothing staged.
    if (!gitSucceeds(tree, ['diff', '--cached', '--quiet'])) {
      git(
        tree,
        [
          '-c',
          'commit.gpgsign=false',
          'commit',
          '-q',
          '--no-verify',
          '-C',
          commit,
        ],
        env,
      );
      made += 1;
    }
  }
  return { made };
}

function rebuildBranch({ repo, branch, onto, bot }) {
  const env = committer(bot);
  const old = git(repo, [
    'rev-parse',
    '--verify',
    `refs/heads/${branch}^{commit}`,
  ]);
  const base = git(repo, ['rev-parse', '--verify', `${onto}^{commit}`]);
  const range = `${base}..${old}`;
  const commits = list(git(repo, ['rev-list', '--reverse', range]));
  const picks = commits.filter(commit => !isVersionCommit(repo, commit));
  if (
    picks.length === commits.length &&
    git(repo, ['merge-base', base, old]) === base
  ) {
    return { status: 'up to date' };
  }
  if (git(repo, ['rev-list', '--merges', range]) !== '') {
    return { status: 'needs hands', reason: 'the branch has merge commits' };
  }
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'rebuild-'));
  try {
    git(repo, ['worktree', 'add', '-q', '--detach', tree, base]);
    const result = pick(tree, picks, env);
    if ('conflict' in result) {
      return {
        status: 'needs hands',
        reason: `conflict in "${result.conflict}"`,
      };
    }
    // The old value is passed so a branch that moved meanwhile is not overwritten.
    const tip = git(tree, ['rev-parse', 'HEAD']);
    git(repo, ['update-ref', `refs/heads/${branch}`, tip, old]);
    return { status: 'rebuilt', commits: result.made };
  } finally {
    gitSucceeds(repo, ['worktree', 'remove', '--force', tree]);
    fs.rmSync(tree, { recursive: true, force: true });
    git(repo, ['worktree', 'prune']);
  }
}

module.exports = { rebuildBranch };
