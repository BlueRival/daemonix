'use strict';

const assert = require('assert');
const {
  readChangeScope,
  nextVersion,
  highestVersion,
} = require('../../.github/scripts/release-rules');

describe('readChangeScope', function () {
  it('reads each allowed value', function () {
    assert.strictEqual(readChangeScope('change_scope: revision'), 'revision');
    assert.strictEqual(readChangeScope('change_scope: minor'), 'minor');
    assert.strictEqual(readChangeScope('change_scope: major'), 'major');
  });

  it('reads the line among other text, with CRLF line ends', function () {
    const body = '## What changes\r\nA fix.\r\n\r\nchange_scope: minor  \r\n';
    assert.strictEqual(readChangeScope(body), 'minor');
  });

  it('ignores the field inside comments and code blocks', function () {
    const body = [
      '<!--',
      'change_scope: revision   a fix',
      '-->',
      '```',
      'change_scope: major',
      '```',
      'change_scope: minor',
    ].join('\n');
    assert.strictEqual(readChangeScope(body), 'minor');
  });

  it('refuses a description without the field', function () {
    assert.throws(() => readChangeScope('A fix.'), /change_scope: missing/);
  });

  it('refuses the empty template line', function () {
    assert.throws(
      () => readChangeScope('change_scope:'),
      /change_scope: "" is not valid\. Use revision, minor or major\./,
    );
  });

  it('refuses an unknown value', function () {
    assert.throws(
      () => readChangeScope('change_scope: patch'),
      /"patch" is not valid/,
    );
  });

  it('refuses the field given twice', function () {
    const body = 'change_scope: minor\nchange_scope: revision';
    assert.throws(() => readChangeScope(body), /given 2 times/);
  });

  it('uses the default only when the field is missing', function () {
    assert.strictEqual(readChangeScope('Bump x', 'revision'), 'revision');
    assert.strictEqual(
      readChangeScope('change_scope: minor', 'revision'),
      'minor',
    );
    assert.throws(() => readChangeScope('Bump x', 'anything'), /missing/);
  });
});

describe('nextVersion', function () {
  it('raises the part the scope names and resets the parts after it', function () {
    assert.strictEqual(nextVersion('3.1.4', 'revision'), '3.1.5');
    assert.strictEqual(nextVersion('3.1.4', 'minor'), '3.2.0');
    assert.strictEqual(nextVersion('3.1.4', 'major'), '4.0.0');
    assert.strictEqual(nextVersion('0.9.9', 'revision'), '0.9.10');
  });

  it('refuses a version that is not X.Y.Z', function () {
    assert.throws(() => nextVersion('3.1', 'minor'), /"3\.1" is not X\.Y\.Z/);
    assert.throws(() => nextVersion('3.1.4-rc.1', 'minor'), /is not X\.Y\.Z/);
    assert.throws(() => nextVersion('3.01.4', 'minor'), /is not X\.Y\.Z/);
  });

  it('refuses an unknown scope', function () {
    assert.throws(() => nextVersion('3.1.4', 'patch'), /scope "patch"/);
  });
});

describe('highestVersion', function () {
  it('compares each part as a number', function () {
    assert.strictEqual(highestVersion(['0.9.0', '0.10.0', '0.2.30']), '0.10.0');
    assert.strictEqual(highestVersion(['1.2.9', '1.2.10', '1.2.3']), '1.2.10');
  });

  it('skips anything that is not X.Y.Z and falls back to 0.0.0', function () {
    assert.strictEqual(
      highestVersion(['3.1.4-rc.1', 'next', '3.1.3']),
      '3.1.3',
    );
    assert.strictEqual(highestVersion([]), '0.0.0');
  });
});

describe('majorRuntimeUpdates', function () {
  const {
    majorRuntimeUpdates,
  } = require('../../.github/scripts/release-rules');
  const base = {
    dependencies: { async: '^3.2.6', doublescore: '^1.0.2' },
    devDependencies: { vitest: '^3.1.3' },
  };

  it('names a runtime dependency whose major version changes', function () {
    const head = {
      ...base,
      dependencies: { async: '^4.0.0', doublescore: '^1.0.2' },
    };
    assert.deepStrictEqual(majorRuntimeUpdates(base, head), ['async']);
  });

  it('names a runtime dependency that is added or removed', function () {
    const head = { ...base, dependencies: { async: '^3.2.6', other: '1.0.0' } };
    assert.deepStrictEqual(majorRuntimeUpdates(base, head), [
      'doublescore',
      'other',
    ]);
  });

  it('names nothing for a minor or revision update of a runtime dependency', function () {
    const head = {
      ...base,
      dependencies: { async: '^3.9.0', doublescore: '~1.0.3' },
    };
    assert.deepStrictEqual(majorRuntimeUpdates(base, head), []);
  });

  it('names nothing for any update of a development dependency', function () {
    const head = {
      ...base,
      devDependencies: { vitest: '^9.0.0', eslint: '^10.0.0' },
    };
    assert.deepStrictEqual(majorRuntimeUpdates(base, head), []);
  });

  it('reads a package without runtime dependencies', function () {
    assert.deepStrictEqual(majorRuntimeUpdates({}, {}), []);
  });
});
