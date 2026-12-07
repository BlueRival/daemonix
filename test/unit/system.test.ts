import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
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
  it('calls back after the delay', async () => {
    await new Promise<void>(resolve => {
      nodeSystem.after(0, resolve);
    });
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
    const cancel = nodeSystem.killAfter(60_000, 'never written');

    // Stopped long before its time is up. The real runs prove the kill itself.
    cancel();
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

describe('the script of the killer process', () => {
  it('ends, and leaves the error stream closed, as soon as its pipe is closed', async () => {
    // Process id 0 would be the group of the killer; the kill never comes in this test.
    const killer = spawn(
      '/bin/sh',
      ['-c', KILLER_SCRIPT, 'daemonix-killer', '60', '999999', 'never written'],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    const errors: string[] = [];
    killer.stderr.on('data', (chunk: Readonly<Buffer>) => {
      errors.push(chunk.toString());
    });
    const closed = new Promise<number | null>(resolve => {
      killer.on('close', code => {
        resolve(code);
      });
    });
    const started = performance.now();

    killer.stdin.end();

    assert.equal(await closed, 0);
    assert.ok(performance.now() - started < 1000);
    assert.deepEqual(errors, []);
  });
});
