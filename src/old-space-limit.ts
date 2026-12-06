// The limit of the old space of the V8 heap, from the options a process was started with.
//
// V8 reports heap_size_limit: the old space limit plus room it keeps for the young space.
// That room differs by Node.js version (48 MiB on 22, 192 MiB on 24, 96 MiB on 26) and V8
// reports it nowhere. A process runs out of memory when its old space is full, so with a
// small --max-old-space-size the young room can be most of heap_size_limit. The options are
// the one place the old space limit itself can be read.

/** What decides the old space limit of a process. */
export interface HeapOptions {
  /** The NODE_OPTIONS environment variable. */
  readonly nodeOptions: string | undefined;
  /** process.execArgv: the Node.js options on the command line. */
  readonly execArgv: readonly string[];
  /** process.constrainedMemory(): the memory limit of the container, or 0 without one. */
  readonly constrainedBytes: number;
  /** os.totalmem(): the memory of the machine. */
  readonly totalBytes: number;
}

const MIB = 1024 * 1024;
const MAX_PERCENT = 100;

const SIZE = 'max-old-space-size';
const PERCENTAGE = 'max-old-space-size-percentage';

// The value of the last `--name=value` or `--name value` in the arguments. V8 also takes
// the name with underscores. Node.js reads NODE_OPTIONS before the command line, so a value
// on the command line comes last and wins.
function lastValue(args: readonly string[], name: string): string | undefined {
  const spellings = [name, name.replaceAll('-', '_')].map(
    spelled => `--${spelled}`,
  );
  let value: string | undefined;
  for (const [index, arg] of args.entries()) {
    const [flag = '', ...rest] = arg.split('=');
    if (spellings.includes(flag)) {
      value = rest.length > 0 ? rest.join('=') : args[index + 1];
    }
  }
  return value;
}

// As Node.js does it: a percent of the memory limit of the container, or of the memory of
// the machine when there is no limit, in whole MiB rounded down. An older Node.js reports no
// limit as the largest 64 bit number, which is above every safe integer. Builds of Node.js
// with pointer compression also cap the memory at 4 GiB here; the official builds have none.
function fromPercentage(
  text: string,
  options: HeapOptions,
): number | undefined {
  const percent = Number(text);
  if (!(percent > 0 && percent <= MAX_PERCENT)) {
    return undefined;
  }
  const { constrainedBytes, totalBytes } = options;
  const limited =
    constrainedBytes > 0 && constrainedBytes <= Number.MAX_SAFE_INTEGER;
  const memoryBytes = limited ? constrainedBytes : totalBytes;
  return Math.floor((Math.floor(memoryBytes / MIB) * percent) / MAX_PERCENT);
}

function fromSize(text: string | undefined): number | undefined {
  const size = Number(text);
  return Number.isInteger(size) && size > 0 ? size : undefined;
}

/**
 * The old space limit in MiB that the options set, or undefined when they set none. The
 * percentage option wins over the size option, as the docs of Node.js say.
 */
export function oldSpaceLimitMiB(options: HeapOptions): number | undefined {
  const args = [
    ...(options.nodeOptions?.split(/\s+/u) ?? []),
    ...options.execArgv,
  ];
  const percentage = lastValue(args, PERCENTAGE);
  if (percentage !== undefined) {
    return fromPercentage(percentage, options);
  }
  return fromSize(lastValue(args, SIZE));
}
