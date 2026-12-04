// No TypeScript file may switch the type check off for a value: no `any`, no `unknown`,
// no type assertion (`value as Type`), no `value!`. `as const` only narrows and is allowed.
// The other form of a type assertion, `<Type>value`, needs no check here: Node.js refuses
// to take the types out of a file that has one, so this test and the lint fail on it.
//
// The types of a file are the text Node.js takes out when it turns the file into
// JavaScript, so only that text is searched: a word in a comment or in a string is not a
// type.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { glob } from 'glob';
import { describe, it } from 'vitest';

const KEPT = '\u0000';

// The pieces of type text in the code, each with the character that stands before it.
function typePieces(code: string): readonly string[] {
  const stripped = stripTypeScriptTypes(code);
  const marked = [...code]
    .map((character, index) => {
      const removed = character !== stripped.charAt(index);
      return removed || /\s/.test(character) ? character : KEPT;
    })
    .join('');
  const before = [...marked.matchAll(/(.?)\0*([^\0]+)/gsu)];
  return before
    .map(([, , piece = ''], index) => {
      const previous = code.slice(0, before[index]?.index ?? 0).trimEnd();
      return `${previous.slice(-1)}${KEPT}${piece.trim()}`;
    })
    .filter(piece => !piece.endsWith(KEPT));
}

const ESCAPES: readonly (readonly [string, RegExp])[] = [
  ['any', /\bany\b/u],
  ['unknown', /\bunknown\b/u],
  ['a type assertion with as', /\0as\s+(?!const\b)/u],
  ['a non-null assertion', /\0!$/u],
];

/** The names of the type escapes in the code. */
export function typeEscapes(code: string): readonly string[] {
  const pieces = typePieces(code);
  return ESCAPES.filter(([, pattern]) =>
    pieces.some(piece => pattern.test(piece)),
  ).map(([name]) => name);
}

describe('typeEscapes', () => {
  it.each([
    ['const value: any = 1;', ['any']],
    ['function f(value: unknown): void {}', ['unknown']],
    ['const text = value as string;', ['a type assertion with as']],
    ['const length = value!.length;', ['a non-null assertion']],
    ["const kinds = ['a', 'b'] as const;", []],
    ['const list = new Array<string>();', []],
    ["// any value\nconst text: string = 'unknown as any';", []],
    ["export type * as Types from './types';", []],
  ])('finds the escapes in: %s', (code, expected) => {
    assert.deepEqual(typeEscapes(code), expected);
  });
});

describe('type escapes', () => {
  const files = glob.sync('{src,test}/**/*.{ts,mts,cts}', {
    cwd: process.cwd(),
  });

  it('finds the TypeScript files', () => {
    assert.ok(files.length > 15, `only ${files.length} files`);
  });

  it('fails on a type assertion with angle brackets', () => {
    assert.throws(
      () => typeEscapes('const text = <string>value;'),
      SyntaxError,
    );
  });

  it.each(files)('has none in %s', file => {
    assert.deepEqual(typeEscapes(readFileSync(file, 'utf8')), []);
  });
});
