'use strict';

const { execFileSync } = require('child_process');

// Runs git in a repository and returns what it printed. A failure throws with git's own
// message. env adds to the environment of that one call.
function git(repo, args, env = {}) {
  return execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

// For a question git answers with its exit status.
function gitSucceeds(repo, args) {
  try {
    git(repo, args);
    return true;
  } catch {
    return false;
  }
}

// The commits this automation writes carry the bot as author and committer. They go in as
// environment variables: git prefers them over its configuration, so an identity inherited
// from the caller cannot replace the bot.
function identity(bot) {
  if (!bot || !bot.name || !bot.email) {
    throw new Error('BOT_NAME and BOT_EMAIL are required');
  }
  return {
    GIT_AUTHOR_NAME: bot.name,
    GIT_AUTHOR_EMAIL: bot.email,
    GIT_COMMITTER_NAME: bot.name,
    GIT_COMMITTER_EMAIL: bot.email,
  };
}

function committer(bot) {
  const all = identity(bot);
  return {
    GIT_COMMITTER_NAME: all.GIT_COMMITTER_NAME,
    GIT_COMMITTER_EMAIL: all.GIT_COMMITTER_EMAIL,
  };
}

module.exports = { git, gitSucceeds, identity, committer };
