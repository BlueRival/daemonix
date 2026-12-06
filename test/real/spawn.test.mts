// The one place that starts a process, run with real processes: what a command leaves
// behind, and what is reported when it does not run to its end.

import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import type { Command } from './runs.mts';
import { runToEnd } from './spawn.mts';

const HERE = realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const NODE = process.execPath;

// No command of these tests comes near it, so it ends none of them.
const NO_HANG_MS = 60_000;

// Node.js running the given script in this folder.
function node(script: string): Command {
  return { command: NODE, args: ['-e', script], cwd: HERE };
}

describe('a command that is run to its end', () => {
  it('leaves its exit code, its output without the line end after it, and its error stream', () => {
    const script =
      "console.log('printed'); console.error('failed'); process.exitCode = 3;";
    assert.deepEqual(runToEnd(node(script), NO_HANG_MS), {
      ran: { exitCode: 3, output: 'printed', errors: 'failed\n' },
      faults: [],
    });
  });

  it('runs in its folder', () => {
    const outcome = runToEnd(node('console.log(process.cwd())'), NO_HANG_MS);
    assert.deepEqual(outcome, {
      ran: { exitCode: 0, output: HERE, errors: '' },
      faults: [],
    });
  });
});

describe('a command that does not run to its end', () => {
  it('is reported when the command does not exist', () => {
    const command = { command: 'no-such-command-here', args: [], cwd: HERE };
    assert.deepEqual(runToEnd(command, NO_HANG_MS), {
      ran: { output: '', errors: '' },
      faults: [
        'no-such-command-here could not be started, because the command or the folder to ' +
          'run it in does not exist: spawnSync no-such-command-here ENOENT',
      ],
    });
  });

  it('is reported when the folder to run it in does not exist', () => {
    const command = { ...node(''), cwd: join(HERE, 'no-such-folder-here') };
    assert.deepEqual(runToEnd(command, NO_HANG_MS), {
      ran: { output: '', errors: '' },
      faults: [
        `${NODE} could not be started, because the command or the folder to run it in ` +
          `does not exist: spawnSync ${NODE} ENOENT`,
      ],
    });
  });

  it('is ended and reported when it writes more than 1 MiB to one stream', () => {
    const script = `process.stdout.write('a'.repeat(${String(2 * 1024 * 1024)}))`;
    const outcome = runToEnd(node(script), NO_HANG_MS);
    assert.deepEqual(outcome.faults, [
      `${NODE} was ended, because it wrote more than 1048576 bytes to one stream: ` +
        `spawnSync ${NODE} ENOBUFS`,
    ]);
    assert.equal(outcome.ran.exitCode, undefined);
  });

  it('is ended and reported when it has not finished within the hang limit', () => {
    const outcome = runToEnd(node('setInterval(() => {}, 1000)'), 100);
    assert.deepEqual(outcome, {
      ran: { output: '', errors: '' },
      faults: [
        `${NODE} was ended, because it had not finished after 100 ms: ` +
          `spawnSync ${NODE} ETIMEDOUT`,
      ],
    });
  });
});
