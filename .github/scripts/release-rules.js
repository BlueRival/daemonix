'use strict';

// The rules that turn a pull request description into the next version. Nothing here reads
// a file, git or the network, so every rule is tested without them.

const SCOPES = ['revision', 'minor', 'major'];
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const FIELD = /^change_scope:(.*)$/i;

// Comments and fenced code blocks are dropped, so the template can explain the field, or
// show an example of it, without that text counting as the author's choice.
function visibleLines(body) {
  const lines = body
    .replace(/\r/g, '')
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .split('\n');
  const visible = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
    } else if (!inFence) {
      visible.push(line);
    }
  }
  return visible;
}

// Returns the scope a pull request description declares. defaultScope is for authors that
// cannot fill in the field, such as a dependency bot; it counts only when the field is missing.
function readChangeScope(body, defaultScope) {
  const values = visibleLines(body)
    .map(line => FIELD.exec(line))
    .filter(Boolean)
    .map(match => match[1].trim());
  if (values.length === 0 && SCOPES.includes(defaultScope)) {
    return defaultScope;
  }
  if (values.length === 0) {
    throw new Error(
      'change_scope: missing. Add one line to the description: ' +
        '"change_scope: revision", "change_scope: minor" or "change_scope: major".',
    );
  }
  if (values.length > 1) {
    throw new Error(
      `change_scope: given ${values.length} times. Give it once.`,
    );
  }
  if (!SCOPES.includes(values[0])) {
    throw new Error(
      `change_scope: "${values[0]}" is not valid. Use revision, minor or major.`,
    );
  }
  return values[0];
}

function parts(version) {
  const match = VERSION.exec(version);
  return match ? match.slice(1).map(Number) : null;
}

function nextVersion(current, scope) {
  const now = parts(current);
  if (!now) {
    throw new Error(`version "${current}" is not X.Y.Z`);
  }
  const [major, minor, revision] = now;
  const next = {
    revision: [major, minor, revision + 1],
    minor: [major, minor + 1, 0],
    major: [major + 1, 0, 0],
  }[scope];
  if (!next) {
    throw new Error(`scope "${scope}" is not revision, minor or major`);
  }
  return next.join('.');
}

function compare(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

// The highest X.Y.Z in the list. Anything else in the list is skipped, so a tag with a
// suffix such as -rc.1 never counts as a release.
function highestVersion(versions) {
  const sorted = versions.map(parts).filter(Boolean).toSorted(compare);
  return sorted.length > 0 ? sorted[sorted.length - 1].join('.') : '0.0.0';
}

// The major version a dependency range allows: the first number in it. A range without a
// number, such as a tag or an address, stands for itself.
function majorOf(range) {
  const match = /\d+/.exec(range);
  return match ? match[0] : range;
}

// The runtime dependencies that differ in major version between two package.json contents,
// including one that only exists on one side. Users of the package install these, so such
// an update can break them while the tests of the package still pass. Development
// dependencies are left out: users never install them.
function majorRuntimeUpdates(base, head) {
  const before = base.dependencies || {};
  const after = head.dependencies || {};
  const names = [
    ...new Set([...Object.keys(before), ...Object.keys(after)]),
  ].toSorted();
  return names.filter(
    name =>
      !(name in before) ||
      !(name in after) ||
      majorOf(before[name]) !== majorOf(after[name]),
  );
}

module.exports = {
  readChangeScope,
  nextVersion,
  highestVersion,
  majorRuntimeUpdates,
};
