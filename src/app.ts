// The app Daemonix runs: what it must look like, and how its methods are called.

import { z } from 'zod';
import { parseWith, type Unchecked } from './parse';

// A Node.js style callback: no argument or null for success, an error for failure.
const doneSchema = z.function({
  input: [z.union([z.instanceof(Error), z.null()]).optional()],
  output: z.void(),
});

// A method either returns a promise, or calls the callback it is given.
const methodSchema = z.function({
  input: [doneSchema],
  output: z.union([z.promise(z.void()), z.void()]),
});

const appMethodsSchema = z.object({ init: methodSchema, dinit: methodSchema });

/** The app Daemonix runs. init() starts it in a worker process, dinit() stops it. */
export type App = z.infer<typeof appMethodsSchema>;

/** A method of the app: init or dinit. */
export type AppMethod = z.infer<typeof methodSchema>;

// The caller's own instance is kept as it is, so its methods keep their state. The schema
// only checks that both methods are there.
const appSchema = z.custom<App>(
  value => appMethodsSchema.safeParse(value).success,
  'expected an object with the methods init and dinit',
);

/** The app, checked. Throws when it is not an instance with init and dinit. */
export function parseApp(input: Unchecked): App {
  return parseWith(appSchema, input, 'daemonix requires an App instance');
}

/**
 * Calls a method of the app and waits until it is finished: until the promise it returns
 * settles, or until it calls the callback. Fails with the error the method reports.
 */
export async function callApp(method: AppMethod): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const returned = method(error => {
      if (error instanceof Error) {
        reject(error);
      } else {
        resolve();
      }
    });
    if (returned instanceof Promise) {
      returned.then(resolve, reject);
    }
  });
}
