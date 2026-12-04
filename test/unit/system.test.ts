import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { describe, it } from 'vitest';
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

  it('starts a process of its own with the given command line', async () => {
    const server = createServer();
    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    assert.ok(address !== null && typeof address === 'object');
    const received = new Promise<string>(resolve => {
      server.once('connection', socket => {
        socket.setEncoding('utf8').once('data', resolve);
      });
    });
    const script =
      "require('net').connect(Number(process.argv[1])).end(process.argv[2])";

    nodeSystem.startDetached(process.execPath, [
      '-e',
      script,
      String(address.port),
      'hello from the new process',
    ]);

    assert.equal(await received, 'hello from the new process');
    server.close();
  });
});
