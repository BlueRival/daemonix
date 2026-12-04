// The lint rules of our own, for what the linter has no rule for. `.oxlintrc.json` loads
// this file as the plugin "daemonix". Each rule visits the syntax tree of one file.
// test/lint/rules.test.mts runs each rule on small pieces of code.

import type { RuleTester } from 'oxlint/plugins-dev';

// The linter gives the type of a rule only through its rule tester.
type Rule = Parameters<RuleTester['run']>[1];

const UNKNOWN =
  'unknown switches the type check off. Parse the value with a schema.';
const SCRIPT_NOT_STRICT = "A script starts with 'use strict'.";
const MODULE_STRICT = "A module is always strict. Remove 'use strict'.";
const RECURSION =
  'This function calls itself. Use a loop or an explicit stack.';

// `unknown` as a type. The linter has rules for `any`, for a type assertion and for `!`.
const noUnknown: Rule = {
  create: context => ({
    TSUnknownKeyword(node) {
      context.report({ node, message: UNKNOWN });
    },
  }),
};

// An underscore between two other characters.
const INNER_UNDERSCORE = /[^_]_+[^_]/u;

// A constant is written in capitals with underscores: MAX_WORKER_COUNT.
function isCamelCase(name: string): boolean {
  return !INNER_UNDERSCORE.test(name) || name === name.toUpperCase();
}

// A name this code gives to a thing is in camel case. A property that is only read, as in
// `event.pull_request`, is a name other code chose, and is not checked.
const camelcase: Rule = {
  create: context => ({
    Identifier(node) {
      const { parent } = node;
      const isPropertyRead =
        parent.type === 'MemberExpression' &&
        parent.property.start === node.start;
      if (!isPropertyRead && !isCamelCase(node.name)) {
        const message = `The name '${node.name}' is not in camel case.`;
        context.report({ node, message });
      }
    },
  }),
};

// A file that Node.js runs as a script, where strict mode has to be asked for.
const SCRIPT_FILE = /\.c?js$/u;

// A script starts with 'use strict'. A module is strict already, and does not say so.
const strict: Rule = {
  create: context => ({
    Program(node) {
      const isScript = SCRIPT_FILE.test(context.filename);
      const [first] = node.body;
      const directive =
        first?.type === 'ExpressionStatement' &&
        first.directive === 'use strict'
          ? first
          : undefined;
      if (isScript && directive === undefined) {
        context.report({ node, message: SCRIPT_NOT_STRICT });
      }
      if (!isScript && directive !== undefined) {
        context.report({ node: directive, message: MODULE_STRICT });
      }
    },
  }),
};

// A property name that can be written after a dot.
const DOT_NAME = /^[A-Za-z_$][\w$]*$/u;

// `record.name`, not `record['name']`. For JavaScript files only: in a TypeScript file the
// compiler decides, because it wants brackets for a name that the type does not declare.
const dotNotation: Rule = {
  create: context => ({
    MemberExpression(node) {
      if (!node.computed || node.property.type !== 'Literal') {
        return;
      }
      const { value } = node.property;
      if (typeof value === 'string' && DOT_NAME.test(value)) {
        const message = `Write .${value} in place of ['${value}'].`;
        context.report({ node: node.property, message });
      }
    },
  }),
};

// What a rule gives the linter: one function for each kind of syntax node it visits.
type Visitor = ReturnType<NonNullable<Rule['create']>>;

interface FunctionNames {
  /** The names of the functions the visitor is in, outermost first. */
  readonly inside: readonly (string | undefined)[];
  /** Keeps `inside` up to date while the linter walks the file. */
  readonly visitor: Visitor;
}

// A function is known by the name it is declared with, or by the name of the variable it is
// assigned to. A function with neither has no name to call itself by.
function trackFunctionNames(): FunctionNames {
  const inside: (string | undefined)[] = [];
  const assignedNames = new Map<number, string>();
  const leave = (): void => {
    inside.pop();
  };
  const visitor: Visitor = {
    VariableDeclarator(node) {
      if (node.id.type === 'Identifier' && node.init !== null) {
        assignedNames.set(node.init.start, node.id.name);
      }
    },
    FunctionDeclaration(node) {
      inside.push(node.id?.name);
    },
    'FunctionDeclaration:exit': leave,
    FunctionExpression(node) {
      inside.push(node.id?.name ?? assignedNames.get(node.start));
    },
    'FunctionExpression:exit': leave,
    ArrowFunctionExpression(node) {
      inside.push(assignedNames.get(node.start));
    },
    'ArrowFunctionExpression:exit': leave,
  };
  return { inside, visitor };
}

// A function that calls itself by its own name. Calls through `this` are not followed.
const noRecursion: Rule = {
  create: context => {
    const { inside, visitor } = trackFunctionNames();
    return {
      ...visitor,
      CallExpression(node) {
        const { callee } = node;
        if (callee.type === 'Identifier' && inside.includes(callee.name)) {
          context.report({ node, message: RECURSION });
        }
      },
    };
  },
};

export default {
  meta: { name: 'daemonix' },
  rules: {
    camelcase,
    'dot-notation': dotNotation,
    'no-recursion': noRecursion,
    'no-unknown': noUnknown,
    strict,
  },
};
