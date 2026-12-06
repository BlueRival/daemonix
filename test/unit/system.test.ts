import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';
import { nodeSystem } from '../../src/system';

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

  it('writes to the error stream through the console of Node.js, as one text', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    nodeSystem.writeError('first line\nsecond line');

    assert.deepEqual(consoleError.mock.calls, [['first line\nsecond line']]);
    consoleError.mockRestore();
  });
});
