// The one place that starts a process, run with real processes: what a command leaves
// behind, and what is reported when it does not run to its end.

import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import type { Command } from './runs.mts';
import { runAllToEnd, runToEnd } from './spawn.mts';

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

// A command that ignores SIGTERM, as `sh` does when it is PID 1 of a container, and as the
// docker client does when it hands the signal on to such a container.
const IGNORES_SIGTERM =
  "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)";

describe('a command that ignores SIGTERM', () => {
  it('is still ended and reported at the hang limit', () => {
    const outcome = runToEnd(node(IGNORES_SIGTERM), 500);
    assert.deepEqual(outcome, {
      ran: { output: '', errors: '' },
      faults: [
        `${NODE} was ended, because it had not finished after 500 ms: ` +
          `spawnSync ${NODE} ETIMEDOUT`,
      ],
    });
  });

  it('is still ended and reported at the hang limit when run side by side', async () => {
    const [outcome] = await runAllToEnd([node(IGNORES_SIGTERM)], {
      hangLimitMs: 500,
      width: 1,
    });
    assert.deepEqual(outcome, {
      ran: { output: '', errors: '' },
      faults: [`${NODE} was ended, because it had not finished after 500 ms`],
    });
  });
});

describe('commands that are run side by side', () => {
  it('return their outcomes in the order of the commands, and report each as it ends', async () => {
    const ended: string[] = [];
    const outcomes = await runAllToEnd(
      [
        node("console.log('one')"),
        node("console.log('two')"),
        node("console.log('three')"),
      ],
      {
        hangLimitMs: NO_HANG_MS,
        width: 2,
        onEnd: (index, outcome) => {
          ended.push(`${String(index)} ${outcome.ran.output}`);
        },
      },
    );
    assert.deepEqual(
      outcomes.map(outcome => outcome.ran.output),
      ['one', 'two', 'three'],
    );
    assert.deepEqual(
      ended.toSorted((a, b) => a.localeCompare(b)),
      ['0 one', '1 two', '2 three'],
    );
  });

  it('run at the same time: each of two commands waits until the other has started', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'daemonix-spawn-'));
    try {
      // Each writes its own file, then waits until the file of the other exists. One at a
      // time, the first would wait forever and the hang limit would end it.
      const waitFor = (own: string, other: string) =>
        node(
          `const fs = require('node:fs');
           fs.writeFileSync(${JSON.stringify(join(folder, own))}, '');
           const timer = setInterval(() => {
             if (fs.existsSync(${JSON.stringify(join(folder, other))})) {
               clearInterval(timer);
               console.log('${own} saw ${other}');
             }
           }, 10);`,
        );
      const outcomes = await runAllToEnd(
        [waitFor('a', 'b'), waitFor('b', 'a')],
        { hangLimitMs: NO_HANG_MS, width: 2 },
      );
      assert.deepEqual(outcomes, [
        { ran: { exitCode: 0, output: 'a saw b', errors: '' }, faults: [] },
        { ran: { exitCode: 0, output: 'b saw a', errors: '' }, faults: [] },
      ]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('report a command that does not exist, one that writes too much, and one that hangs', async () => {
    const missing = { command: 'no-such-command-here', args: [], cwd: HERE };
    const tooMuch = node(
      `process.stdout.write('a'.repeat(${String(2 * 1024 * 1024)}))`,
    );
    const hangs = node('setInterval(() => {}, 1000)');
    // Only the command that hangs may reach its limit: the other two end on their own,
    // however slow the machine, so they get a limit they never reach.
    const [first, second] = await runAllToEnd([missing, tooMuch], {
      hangLimitMs: 60_000,
      width: 2,
    });
    const [third] = await runAllToEnd([hangs], { hangLimitMs: 100, width: 1 });
    assert.deepEqual(first, {
      ran: { output: '', errors: '' },
      faults: [
        'no-such-command-here could not be started, because the command or the folder to ' +
          'run it in does not exist: spawn no-such-command-here ENOENT',
      ],
    });
    assert.deepEqual(second?.faults, [
      `${NODE} was ended, because it wrote more than 1048576 bytes to one stream: ` +
        'stdout maxBuffer length exceeded',
    ]);
    assert.deepEqual(third, {
      ran: { output: '', errors: '' },
      faults: [`${NODE} was ended, because it had not finished after 100 ms`],
    });
  });
});
