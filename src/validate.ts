// The checks of values that come from outside Daemonix: the config, the app, a callback, a
// message. There is one check for each kind of value Daemonix takes, and no more.

/** A value nothing has checked yet. Only a check may turn it into a typed value. */
export type Unchecked = ErrorOptions['cause'];

/** An object from outside: the names in it are known, the values are not checked. */
export type Fields = Readonly<Record<string, Unchecked>>;

/** The lowest and the highest number allowed. */
export interface Range {
  readonly min: number;
  readonly max: number;
}

/** An object that is not an array. */
export function isObject(value: Unchecked): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A number without a fraction. NaN and Infinity are not whole. */
export function isWholeNumber(value: Unchecked): value is number {
  return Number.isInteger(value);
}

export function isInRange(value: number, { min, max }: Range): boolean {
  return value >= min && value <= max;
}

export function isFunction(value: Unchecked): boolean {
  return typeof value === 'function';
}

/** The names in the object that are not in `known`, the names it inherits included. */
export function otherNames(
  fields: Fields,
  known: readonly string[],
): readonly string[] {
  const names: string[] = [];
  for (const name in fields) {
    if (!known.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

// What a value is, for the text of a problem.
function kindOf(value: Unchecked): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value === 'number' && !Number.isFinite(value)
    ? String(value)
    : typeof value;
}

/** Everything that is wrong with one value from outside, so that one error can name it all. */
export class Problems {
  readonly #lines: string[] = [];

  /** @param where The path of the setting, such as `workers.count`, or '' for the whole value. */
  add(where: string, what: string): void {
    this.#lines.push(where === '' ? `  ${what}` : `  ${where}: ${what}`);
  }

  /** Throws one error that starts with `what` and lists every problem, when there is one. */
  throwAny(what: string): void {
    if (this.#lines.length > 0) {
      throw new Error(`${what}:\n${this.#lines.join('\n')}`);
    }
  }
}

/** What a setting was given: undefined when it was left out. */
export interface Given {
  readonly value: Unchecked;
}

/** The limits of a whole number, and what it is when it is not given. */
export interface WholeNumber extends Range {
  readonly fallback: number;
}

/**
 * The settings in one object of the config. Each method reads one setting: it gives the
 * value, or the fallback when the setting is not given. A value that is not valid is added
 * to the problems, and the fallback stands in for it until they are thrown.
 */
export class Settings {
  readonly #where: string;
  readonly #problems: Problems;
  readonly #fields: Fields;
  readonly #read: string[] = [];

  constructor(value: Unchecked, where: string, problems: Problems) {
    this.#where = where;
    this.#problems = problems;
    if (value === undefined || isObject(value)) {
      this.#fields = value ?? {};
    } else {
      this.#fields = {};
      this.refuse(`Invalid input: expected object, received ${kindOf(value)}`);
    }
  }

  /** Adds a problem with the object itself. */
  refuse(what: string): void {
    this.#problems.add(this.#where, what);
  }

  /** The path of a setting in this object. */
  path(name: string): string {
    return this.#where === '' ? name : `${this.#where}.${name}`;
  }

  /** The value of a setting, not checked. */
  read(name: string): Given {
    this.#read.push(name);
    return { value: this.#fields[name] };
  }

  boolean(name: string, fallback: boolean): boolean {
    const { value = fallback } = this.read(name);
    if (typeof value === 'boolean') {
      return value;
    }
    this.#problems.add(
      this.path(name),
      `Invalid input: expected boolean, received ${kindOf(value)}`,
    );
    return fallback;
  }

  wholeNumber(name: string, limits: WholeNumber): number {
    const { value = limits.fallback } = this.read(name);
    if (isWholeNumber(value)) {
      return this.inRange(name, value, limits);
    }
    const expected =
      typeof value === 'number' && Number.isFinite(value) ? 'int' : 'number';
    this.#problems.add(
      this.path(name),
      `Invalid input: expected ${expected}, received ${kindOf(value)}`,
    );
    return limits.fallback;
  }

  /** The number, when it is in the range. */
  inRange(name: string, value: number, range: Range): number {
    if (value < range.min) {
      this.#problems.add(
        this.path(name),
        `Too small: expected number to be >=${String(range.min)}`,
      );
    } else if (value > range.max) {
      this.#problems.add(
        this.path(name),
        `Too big: expected number to be <=${String(range.max)}`,
      );
    }
    return value;
  }

  /** The names in the object that no method has read: settings Daemonix does not know. */
  unknown(): readonly string[] {
    return otherNames(this.#fields, this.#read);
  }
}
