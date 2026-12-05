// What ends a process at once, without a graceful shutdown: an uncaught exception, and a
// broken contract.

import type { ContractError } from './contract';
import type { Unchecked } from './parse';
import type { Context } from './role';
import { describeThrown } from './thrown';

const EXIT_UNCAUGHT_EXCEPTION = 1;
const EXIT_CONTRACT_BROKEN = 1;

const NO_EXIT_WARNING =
  'DAEMONIX RUNNING WITH exitOnUncaughtException set to FALSE. THIS SHOULD ONLY BE USED FOR DEBUG AND TESTING. DO NOT RUN THIS IN PRODUCTION.';

/** Logs the warning against running with exitOnUncaughtException off, when it is off. */
export function warnWhenNotExiting({ config }: Context): void {
  if (!config.exitOnUncaughtException) {
    config.log('error', NO_EXIT_WARNING);
  }
}

/**
 * The state of a process is not known after an uncaught exception, so the process ends at
 * once, in the primary and in a worker alike: nothing is stopped gracefully first. The exit
 * code tells whatever started the process that it failed.
 *
 * @param where For an exception that Daemonix caught itself, in code it was given at a point
 *   where nothing can take the exception: where that was, as in
 *   `in the callback given to run()`.
 */
export function onUncaughtException(
  context: Context,
  thrown: Unchecked,
  where?: string,
): void {
  const { config, system } = context;
  const { message, stack } = describeThrown(thrown);
  const what =
    where === undefined ? 'UNCAUGHT EXCEPTION' : `UNCAUGHT EXCEPTION ${where}`;
  warnWhenNotExiting(context);
  config.log('error', `${what}: ${message}`, stack);
  if (config.exitOnUncaughtException) {
    system.process.exit(EXIT_UNCAUGHT_EXCEPTION);
  }
}

/**
 * The code Daemonix was given broke the contract. Daemonix does not guess what the code
 * meant: it logs what the code did, with the stack trace of the error, and the process ends
 * with an error code. exitOnUncaughtException does not change this.
 */
export function onBrokenContract(
  { config, system }: Context,
  error: ContractError,
): void {
  config.log('error', error.message, error.stack);
  system.process.exit(EXIT_CONTRACT_BROKEN);
}
