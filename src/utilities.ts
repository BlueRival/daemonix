// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function noop(...args: any[]): any {}

/**
 * Returns TRUE if the provided object is an async/await function.
 *
 * Returns FALSE otherwise.
 */
export function isAsync(fn: unknown): boolean {
  // Check if the argument is a function
  if (!fn || typeof fn !== 'function') {
    return false;
  }

  // Check if the function has a Symbol.toStringTag property set to 'AsyncFunction'
  // This is often a reliable way to identify native async functions.
  if (fn[Symbol.toStringTag] === 'AsyncFunction') {
    return true;
  }

  // Check if the constructor's name is 'AsyncFunction'
  // This is also a common way to identify native async functions.
  if (fn.constructor && fn.constructor.name === 'AsyncFunction') {
    return true;
  }

  // Check if the function's string representation contains "__awaiter"
  // This string is commonly inserted by TypeScript and Babel into transpiled async functions.
  if (fn.toString().includes('__awaiter')) {
    return true;
  }

  // Check if the function's string representation contains a "/* async */" comment
  // This could be used as a developer-defined marker to indicate the function is async.
  if (fn.toString().includes('/* async */')) {
    return true;
  }

  // Check for a naming convention that starts with "async"
  // This is a developer-defined heuristic and relies on naming discipline.
  return fn.name.startsWith('async');
}

/**
 * Returns TRUE of the provided object has the provided property.
 *
 * Returns TRUE otherwise.
 */
export function hasOwn(obj: object, prop: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, prop);
}

/**
 * Shallow merge objects, with the last objects taking priority over the first.
 * The returned value is a new object with all the sources merged in.
 */
export function shallowMerge(...sources: object[]): object {
  const output = {};

  function merge(target: object, source: object): void {
    for (const field in source) {
      if (hasOwn(source, field)) {
        target[field] = source[field];
      }
    }
  }

  sources.forEach(source => merge(output, source));

  return output;
}

export function random(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1) + min);
}

export async function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
