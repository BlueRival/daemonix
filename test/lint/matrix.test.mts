import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';

const lines = (file: string): readonly string[] =>
  readFileSync(
    fileURLToPath(new URL(`../../${file}`, import.meta.url)),
    'utf8',
  ).split('\n');

/** The matrix under a heading: its legend, table and notes, to the last address of a picture. */
function matrixOf(file: string, heading: string): string {
  const all = lines(file);
  const start = all.indexOf(heading);
  assert.notEqual(start, -1, `${file} has no line "${heading}"`);
  const last = all.findLastIndex(line => line.startsWith('[Yes]: '));
  assert.ok(last > start, `${file} has no matrix under "${heading}"`);
  return all.slice(start + 1, last + 1).join('\n');
}

it('shows the same feature matrix in the README and on the page of the website', () => {
  assert.equal(
    matrixOf('site/pages/overview/overview.md', '## Feature matrix {#matrix}'),
    matrixOf('README.md', '### Feature Matrix'),
  );
});
