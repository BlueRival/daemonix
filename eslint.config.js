'use strict';

const { stripTypeScriptTypes } = require('node:module');
const js = require('@eslint/js');
const globals = require('globals');

// TypeScript files are linted as the JavaScript that is left when their types are taken out.
// Node.js takes the types out and puts spaces in their place, so each line and column that
// ESLint reports is the place in the TypeScript file. The types themselves are checked by
// `npm run typecheck` and by test/lint/type-escapes.test.ts.
const withoutTypes = {
  meta: { name: 'without-types', version: '1.0.0' },
  preprocess: text => [
    { text: stripTypeScriptTypes(text), filename: 'code.mjs' },
  ],
  postprocess: messages => messages.flat(),
  supportsAutofix: false,
};

const TYPESCRIPT = ['**/*.ts', '**/*.mts', '**/*.cts'];
const TYPESCRIPT_CODE = TYPESCRIPT.map(pattern => `${pattern}/*.mjs`);

module.exports = [
  { ignores: ['coverage/**', 'dist/**', '.real/**'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
        ...globals.vitest,
        localRequire: 'writable',
      },
    },
    rules: {
      camelcase: 'error',
      curly: 'error',
      'default-case': 'error',
      'dot-notation': ['error', { allowKeywords: true }],
      eqeqeq: 'error',
      'getter-return': ['error', { allowImplicit: false }],
      'guard-for-in': 'error',
      'new-cap': ['error', { newIsCap: true }],
      'no-eq-null': 'error',
      'no-extend-native': 'error',
      'no-implicit-globals': 'error',
      'no-loop-func': 'error',
      'no-new': 'error',
      'no-return-assign': 'error',
      'no-throw-literal': 'error',
      'no-undefined': 'error',
      'no-unused-expressions': 'error',
      'no-useless-return': 'error',
      'no-var': 'error',
      'vars-on-top': 'error',
      strict: ['error', 'global'],
    },
  },
  { files: TYPESCRIPT, processor: withoutTypes },
  {
    files: TYPESCRIPT_CODE,
    languageOptions: { ecmaVersion: 2024, sourceType: 'module' },
    rules: {
      // In TypeScript, undefined is how a value that is absent is written.
      'no-undefined': 'off',
      // A module is always in strict mode.
      strict: ['error', 'never'],
    },
  },
  {
    // How large and how branched a unit of the library may be.
    files: ['src/*.ts/*.mjs', 'src/*.mts/*.mjs'],
    rules: {
      complexity: ['error', 8],
      'max-depth': ['error', 3],
      'max-lines': ['error', 500],
      'max-lines-per-function': [
        'error',
        { max: 30, skipBlankLines: true, skipComments: true },
      ],
      'max-nested-callbacks': ['error', 2],
      'max-params': ['error', 3],
      'max-statements': ['error', 15],
    },
  },
];
