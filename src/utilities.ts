// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function noop(...args: any[]): void {}

/**
 * Returns TRUE if the provided object is an async/await function.
 *
 * Returns FALSE otherwise.
 */
export function isAsync(fn: object): boolean {
  return fn && typeof fn === 'function' && fn[Symbol.toStringTag] === 'AsyncFunction';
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
