// Makes the checked out pull request branch ready to merge: it puts the branch on top of
// its target branch as it is now, without the version commits it held, and adds one commit
// last that sets the version that follows the version of the target. The release queue runs
// it right before the merge, one pull request at a time. It commits and never pushes, so the
// caller decides when the result is published. It resets the working tree, so run it in a
// clean clone.
//
//   node set-version.mts <scope>             set the version (needs BOT_NAME and BOT_EMAIL)
//   node set-version.mts --preview <scope>   only print the version a merge now would get
//
// BASE_REF names the target branch as this clone knows it. Run inside the repository.

import { execFileSync } from 'node:child_process';
import {
  baseRefOf,
  botOf,
  git,
  gitSucceeds,
  identity,
  type Bot,
  type Environment,
} from './git.mts';
import {
  highestVersion,
  nextVersion,
  parseManifest,
  parseScope,
  type Scope,
} from './release-rules.mts';
import { rebuildBranch } from './rebuild-branch.mts';

const FILES = ['package.json', 'package-lock.json'];

const USAGE = 'usage: set-version.mts [--preview] <revision|minor|major>';

/** What setVersion works on: a repository, its target branch, the scope, and the bot. */
export interface VersionChange {
  readonly repo: string;
  readonly baseRef: string;
  readonly scope: Scope;
  readonly bot: Bot;
}

/** What setVersion did: the version the branch holds, and whether that took a commit. */
export interface VersionSet {
  readonly version: string;
  readonly committed: boolean;
}

// The version a pull request is raised from: the higher of the package version on the
// target branch and the highest release tag vX.Y.Z that branch holds. Both are read because
// either can be behind: a version that was never released must not be lowered by an older
// tag, and a tag must not be reused when the package file was left behind.
function baseVersion(repo: string, baseRef: string): string {
  const manifest = parseManifest(
    git(repo, ['show', `${baseRef}:package.json`]),
  );
  const tags = git(repo, ['tag', '--list', 'v*', '--merged', baseRef]).split(
    '\n',
  );
  return highestVersion([manifest.version, ...tags.map(tag => tag.slice(1))]);
}

/** The version the branch must hold: the one that follows the version of its target. */
export function wantedVersion(
  repo: string,
  baseRef: string,
  scope: Scope,
): string {
  return nextVersion(baseVersion(repo, baseRef), scope);
}

// Writes the version into both package files. npm owns their format, so npm writes them.
function writeVersion(repo: string, version: string): void {
  const options = [
    '--no-git-tag-version',
    '--allow-same-version',
    '--ignore-scripts',
  ];
  execFileSync('npm', ['version', version, ...options], {
    cwd: repo,
    stdio: 'ignore',
  });
}

/** Sets the version in both package files and commits them as the bot. */
export function setVersion({
  repo,
  baseRef,
  scope,
  bot,
}: VersionChange): VersionSet {
  const author = identity(bot);
  const version = wantedVersion(repo, baseRef, scope);
  writeVersion(repo, version);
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

// Whether the commit holds the same files as HEAD, and sits on top of the target branch.
function sameAs(repo: string, commit: string, baseRef: string): boolean {
  return (
    gitSucceeds(repo, ['diff', '--quiet', commit, 'HEAD']) &&
    gitSucceeds(repo, ['merge-base', '--is-ancestor', baseRef, commit])
  );
}

// Puts the checked out branch on its target without its version commits, then sets the
// version. A branch that held the same result already is left as it was, so a run that
// changes nothing pushes nothing.
function rebuildAndSet(change: VersionChange): string {
  const { repo, baseRef, bot } = change;
  const branch = git(repo, ['symbolic-ref', '--short', 'HEAD']);
  const old = git(repo, ['rev-parse', 'HEAD']);
  const rebuilt = rebuildBranch({ repo, branch, onto: baseRef, bot });
  if (rebuilt.status === 'needs hands') {
    return `needs hands: ${rebuilt.reason}`;
  }
  git(repo, ['reset', '-q', '--hard', branch]);
  const { version } = setVersion(change);
  if (sameAs(repo, old, baseRef)) {
    git(repo, ['reset', '-q', '--hard', old]);
    return `version: ${version} (unchanged)`;
  }
  return `version: ${version} (committed)`;
}

// The scope the command line names.
function scopeOf(text?: string): Scope {
  if (text === undefined) {
    throw new Error(USAGE);
  }
  return parseScope(text);
}

/** Does what the command line asks, in the repository at `repo`. Returns the line to print. */
export function main(
  args: readonly string[],
  environment: Environment,
  repo: string,
): string {
  const [first, second] = args;
  const baseRef = baseRefOf(environment);
  if (first === '--preview') {
    return `version: ${wantedVersion(repo, baseRef, scopeOf(second))}`;
  }
  const scope = scopeOf(first);
  const bot = botOf(environment);
  return rebuildAndSet({ repo, baseRef, scope, bot });
}

if (import.meta.main) {
  try {
    console.log(main(process.argv.slice(2), process.env, process.cwd()));
  } catch (caught) {
    if (!(caught instanceof Error)) {
      throw caught;
    }
    console.error(`set-version: ${caught.message}`);
    process.exitCode = 1;
  }
}
