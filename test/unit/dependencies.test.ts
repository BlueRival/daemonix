import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import * as manifest from '../../package.json';

const root = join(__dirname, '..', '..');

describe('the package', () => {
  it('has no dependencies', () => {
    const kinds = Object.keys(manifest).filter(name =>
      /dependencies$/iu.test(name),
    );
    assert.deepEqual(kinds, ['devDependencies']);
  });

  it('loads nothing but Node.js and its own files', () => {
    const files = globSync('src/**/*.{ts,mts}', { cwd: root });
    const loaded = files.flatMap(file =>
      [
        ...readFileSync(join(root, file), 'utf8')
          .replaceAll(/^\s*\/\/.*$/gmu, '')
          .matchAll(/\b(?:from|import|require\()\s*'(?<name>[^']+)'/gu),
      ].map(match => match.groups?.['name'] ?? ''),
    );
    assert.ok(loaded.includes('node:util'));
    assert.deepEqual(
      loaded.filter(name => !/^(?:node:|\.\/)/u.test(name)),
      [],
    );
  });
});
