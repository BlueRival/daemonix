// The lint rules of our own, each run on small pieces of code by the rule tester of the
// linter.

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, it } from 'vitest';
import plugin from '../../lint/rules.mjs';

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester();
const { rules } = plugin;

tester.run('no-unknown', rules['no-unknown'], {
  valid: [
    { code: 'const text: string = value;', filename: 'file.ts' },
    { code: "// unknown\nconst text = 'unknown';", filename: 'file.ts' },
  ],
  invalid: [
    {
      code: 'function read(value: unknown): void {}',
      filename: 'file.ts',
      errors: [
        {
          message:
            'unknown switches the type check off. Parse the value with a schema.',
          line: 1,
        },
      ],
    },
    {
      code: 'const list: readonly unknown[] = [];',
      filename: 'file.ts',
      errors: 1,
    },
  ],
});

tester.run('camelcase', rules.camelcase, {
  valid: [
    'const workerCount = 1;',
    'const MAX_WORKER_COUNT = 1024;',
    'const _hidden = 1; const trailing_ = 2;',
    // A name that other code chose is read as it is.
    'const state = event.pull_request.head_ref;',
    "const quoted = { 'pull_request': 1 };",
  ],
  invalid: [
    {
      code: 'const worker_count = 1;',
      errors: [{ message: "The name 'worker_count' is not in camel case." }],
    },
    { code: 'function start_workers() {}', errors: 1 },
    { code: 'const { worker_count } = config;', errors: 2 },
    { code: 'const config = { worker_count: 1 };', errors: 1 },
    { code: 'const Max_count = 1;', errors: 1 },
  ],
});

tester.run('strict', rules.strict, {
  valid: [
    { code: "'use strict';\nconst a = 1;", filename: 'script.js' },
    { code: "'use strict';\nconst a = 1;", filename: 'script.cjs' },
    { code: 'export const a = 1;', filename: 'module.ts' },
    { code: 'export const a = 1;', filename: 'module.mjs' },
  ],
  invalid: [
    {
      code: 'const a = 1;',
      filename: 'script.js',
      errors: [{ message: "A script starts with 'use strict'.", line: 1 }],
    },
    { code: '', filename: 'script.js', errors: 1 },
    {
      code: "const a = 1;\n'use strict';",
      filename: 'script.js',
      errors: 1,
    },
    {
      code: "'use strict';\nexport const a = 1;",
      filename: 'module.ts',
      errors: [
        { message: "A module is always strict. Remove 'use strict'.", line: 1 },
      ],
    },
  ],
});

tester.run('dot-notation', rules['dot-notation'], {
  valid: [
    'const a = record.name;',
    'const a = record[name];',
    "const a = record['two words'];",
    "const a = record['2nd'];",
    'const a = record[0];',
  ],
  invalid: [
    {
      code: "const a = record['name'];",
      errors: [{ message: "Write .name in place of ['name']." }],
    },
    { code: "record['$count_1'] = 2;", errors: 1 },
  ],
});

tester.run('no-recursion', rules['no-recursion'], {
  valid: [
    'function outer() { return inner(); } function inner() { return 1; }',
    'const walk = nodes => nodes.map(node => node.id);',
    // The same name in another function is another function.
    'function first() { return 1; } function second() { return first(); }',
    'function count(list) { return list.count(); }',
  ],
  invalid: [
    {
      code: 'function walk(node) { return node.children.map(child => walk(child)); }',
      errors: [
        {
          message:
            'This function calls itself. Use a loop or an explicit stack.',
        },
      ],
    },
    { code: 'const walk = node => (node ? walk(node.next) : 0);', errors: 1 },
    {
      code: 'const walk = function (node) { return walk(node.next); };',
      errors: 1,
    },
  ],
});
