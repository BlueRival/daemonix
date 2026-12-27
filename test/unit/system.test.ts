import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import os from 'node:os';
import v8 from 'node:v8';
import { describe, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import {
  KILLER_SCRIPT,
  killAfterWith,
  nodeSystem,
  watchPrimary,
} from '../../src/system';

describe('nodeSystem', () => {
  it.each([
    ['the memory of the machine without a limit', 0, 16],
    ['the limit of the container', 4, 4],
    ['the memory of the machine when the limit is above it', 64, 16],
  ])('reads %s', (_name, limit, expected) => {
    const total = vi.spyOn(os, 'totalmem').mockReturnValue(16);
    const constrained = vi
      .spyOn(process, 'constrainedMemory')
      .mockReturnValue(limit);
    try {
      assert.equal(nodeSystem.systemMemory(), expected);
    } finally {
      total.mockRestore();
      constrained.mockRestore();
    }
  });

  it('calls back after the delay', async () => {
    const fired: string[] = [];
    await new Promise<void>(resolve => {
      nodeSystem.after(0, () => {
        fired.push('timer');
        resolve();
      });
      fired.push('code after the timer was set');
    });

    assert.deepEqual(fired, ['code after the timer was set', 'timer']);
  });

  it('does not call back a timer that was stopped', async () => {
    const fired: string[] = [];
    const cancel = nodeSystem.after(0, () => {
      fired.push('stopped timer');
    });
    cancel();

    // Timers of the same delay fire in the order they were set, so the first one would
    // have fired by now.
    await new Promise<void>(resolve => {
      nodeSystem.after(0, resolve);
    });

    assert.deepEqual(fired, []);
  });

  it('calls back every period until the timer is stopped', async () => {
    let calls = 0;
    await new Promise<void>(resolve => {
      const cancel = nodeSystem.every(1, () => {
        calls += 1;
        if (calls === 3) {
          cancel();
          resolve();
        }
      });
    });

    // Timers of the same delay fire in the order they were set, so a fourth call of the
    // stopped timer would have come before this one.
    await new Promise<void>(resolve => {
      nodeSystem.after(1, resolve);
    });

    assert.equal(calls, 3);
  });

  it('reads the memory of this process from V8 and the operating system', () => {
    const sample = nodeSystem.memory();

    assert.equal(sample.heapLimitBytes, v8.getHeapStatistics().heap_size_limit);
    assert.ok(sample.heapUsedBytes > 0);
    assert.ok(sample.heapUsedBytes < sample.heapLimitBytes);
    assert.ok(sample.residentBytes > sample.heapUsedBytes);
    assert.ok(sample.externalBytes >= 0);
    assert.ok(
      sample.oldSpaceUsedBytes > 0 &&
        sample.oldSpaceUsedBytes <= sample.heapUsedBytes,
    );
    // The tests run without an option that sets the old space limit.
    assert.equal(sample.oldSpaceLimitBytes, sample.heapLimitBytes);
  });

  it('reads a clock that never goes back', () => {
    const first = nodeSystem.now();
    const second = nodeSystem.now();

    assert.ok(first > 0 && second >= first);
  });

  it('writes to the error stream through the console of Node.js, as one text', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    nodeSystem.writeError('first line\nsecond line');

    assert.deepEqual(consoleError.mock.calls, [['first line\nsecond line']]);
    consoleError.mockRestore();
  });
});

// A cluster worker as Node.js keeps it: the flag starts unset, and Node.js reads it right
// after the 'disconnect' listeners have run.
class MockClusterWorker extends EventEmitter {
  exitedAfterDisconnect = false;

  /** Node.js decides whether to end the process at once, as it does after the event. */
  disconnect(): boolean {
    this.emit('disconnect');
    return !this.exitedAfterDisconnect;
  }
}

describe('watchPrimary', () => {
  it('calls back once the primary process is gone, and keeps Node.js from ending the worker', () => {
    const worker = new MockClusterWorker();
    let calls = 0;
    watchPrimary(worker, () => {
      calls += 1;
    });

    const endedAtOnce = worker.disconnect();

    assert.equal(calls, 1);
    assert.equal(endedAtOnce, false);
  });

  it('does not call back when the worker asked for the disconnect itself', () => {
    const worker = new MockClusterWorker();
    worker.exitedAfterDisconnect = true;
    let calls = 0;
    watchPrimary(worker, () => {
      calls += 1;
    });

    worker.disconnect();

    assert.equal(calls, 0);
  });

  it('watches nothing in a process that is not a cluster worker', () => {
    let calls = 0;
    watchPrimary(undefined, () => {
      calls += 1;
    });
    nodeSystem.onPrimaryGone(() => {
      calls += 1;
    });

    assert.equal(calls, 0);
  });
});

describe('nodeSystem.killAfter', () => {
  it('starts the shell process that would kill this process, and stops it', () => {
    // Stopped long before its time is up. The real runs prove the kill itself.
    assert.doesNotThrow(() => {
      const cancel = nodeSystem.killAfter(60_000, 'never written');
      cancel();
    });
  });
});

describe('killAfterWith a shell that cannot be started', () => {
  it('writes why to the error stream, and its stop does nothing more', async () => {
    const written = new Promise<string>(resolve => {
      vi.spyOn(console, 'error').mockImplementation((text: string) => {
        resolve(text);
      });
    });

    const cancel = killAfterWith('/no/such/sh')(60_000, 'never written');
    const text = await written;
    cancel();

    assert.equal(
      text,
      'daemonix: could not start /no/such/sh, so nothing outside Node.js ends this worker if app.dinit() blocks its event loop: spawn /no/such/sh ENOENT',
    );
    vi.restoreAllMocks();
  });
});

// Every shell of this machine that can be /bin/sh somewhere. Some shells write a notice to
// the error stream when a background job they reap was ended by a signal.
const SHELLS = [
  '/bin/sh',
  '/bin/bash',
  '/bin/dash',
  '/bin/ksh',
  '/bin/zsh',
  '/usr/bin/bash',
  '/usr/bin/dash',
  '/usr/bin/ksh',
  '/usr/bin/zsh',
].filter(shell => existsSync(shell));

interface Ended {
  readonly code: number | null;
  readonly errors: string;
}

// Runs the killer script, then closes its pipe at once, as a worker that stops does.
async function stopKiller(shell: string): Promise<Ended> {
  // The timer waits 999999 seconds, longer than any test runs, so the killer can only end
  // because its pipe closed. 999999 is no process either.
  const killer = spawn(
    shell,
    [
      '-c',
      KILLER_SCRIPT,
      'daemonix-killer',
      '999999',
      '999999',
      'never written',
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  );
  const chunks: string[] = [];
  killer.stderr.on('data', (chunk: Readonly<Buffer>) => {
    chunks.push(chunk.toString());
  });
  killer.stdin.end();
  // 'close' comes once the killer has ended and every process has closed its error stream.
  const code = await new Promise<number | null>(resolve => {
    killer.on('close', resolve);
  });
  return { code, errors: chunks.join('') };
}

describe.each(SHELLS)('the script of the killer process, run by %s', shell => {
  it('ends, writes nothing, and leaves the error stream closed, as soon as its pipe is closed', async () => {
    const ended = await stopKiller(shell);

    assert.equal(ended.code, 0);
    assert.equal(ended.errors, '');
  });
});
