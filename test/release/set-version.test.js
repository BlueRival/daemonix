'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { git } = require('../../.github/scripts/git');
const {
  setVersion,
  wantedVersion,
} = require('../../.github/scripts/set-version');
const { BOT, makeRepo, write, commitAll, removeRepo } = require('./repo');

function versionIn(repo, file) {
  return JSON.parse(fs.readFileSync(path.join(repo, file), 'utf8')).version;
}

describe('setVersion', function () {
  let repo = null;

  beforeEach(function () {
    repo = makeRepo('1.2.3');
    git(repo, ['checkout', '-q', '-b', 'change']);
    write(repo, 'a.txt', 'a\n');
    commitAll(repo, 'Add a');
  });

  afterEach(function () {
    removeRepo(repo);
  });

  it('commits the next version as the bot, in both package files', function () {
    const result = setVersion({
      repo,
      baseRef: 'main',
      scope: 'minor',
      bot: BOT,
    });

    assert.deepStrictEqual(result, { version: '1.3.0', committed: true });
    assert.strictEqual(versionIn(repo, 'package.json'), '1.3.0');
    assert.strictEqual(versionIn(repo, 'package-lock.json'), '1.3.0');
    assert.strictEqual(
      git(repo, [
        'log',
        '-1',
        '--format=%an <%ae>|%s|%(trailers:key=Version-Commit)',
      ]),
      'release[bot] <release[bot]@example.com>|Set version to 1.3.0|Version-Commit: true',
    );
    assert.strictEqual(git(repo, ['status', '--porcelain']), '');
  });

  it('commits nothing when the branch already holds that version', function () {
    setVersion({ repo, baseRef: 'main', scope: 'revision', bot: BOT });
    const before = git(repo, ['rev-parse', 'HEAD']);

    const result = setVersion({
      repo,
      baseRef: 'main',
      scope: 'revision',
      bot: BOT,
    });

    assert.deepStrictEqual(result, { version: '1.2.4', committed: false });
    assert.strictEqual(git(repo, ['rev-parse', 'HEAD']), before);
  });
});

describe('wantedVersion', function () {
  let repo = null;

  beforeEach(function () {
    repo = makeRepo('1.2.3');
  });

  afterEach(function () {
    removeRepo(repo);
  });

  it('counts from the package version of the target branch', function () {
    assert.strictEqual(wantedVersion(repo, 'main', 'major'), '2.0.0');
  });

  it('counts from a release tag that is higher than the package version', function () {
    git(repo, ['tag', 'v1.4.0']);
    git(repo, ['tag', 'v9.0.0-rc.1']);

    assert.strictEqual(wantedVersion(repo, 'main', 'revision'), '1.4.1');
  });

  it('leaves out a tag that the target branch does not hold', function () {
    git(repo, ['checkout', '-q', '-b', 'other']);
    write(repo, 'b.txt', 'b\n');
    commitAll(repo, 'Add b');
    git(repo, ['tag', 'v5.0.0']);

    assert.strictEqual(wantedVersion(repo, 'main', 'revision'), '1.2.4');
  });
});
