import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import type { WorkersConfig } from '../../src/config';
import { INIT_FINISHED, memoryProfile } from '../../src/messages';
import type { MockWorker } from './mocks';
import { start, type Started } from './setup';

const MIB = 1024 * 1024;
const LIMIT_MIB = 1000;
const PING_MS = 2000;
const RESTART_TIMEOUT = 1000;

// Grows 10 MiB per ping, so each projection is 50 MiB above its newest reading. The fifth
// reading projects 890 MiB (89 percent), the sixth 900 (90), the seventh 910: the second
// projection in a row at 90 percent or more.
const GROWING_TO_RESTART = [800, 810, 820, 830, 840, 850, 860];

// Grows 100 MiB per ping: the first projection is 1000 MiB, 100 percent of the limit.
const GROWING_TO_KILL = [100, 200, 300, 400, 500];

// Steady at 92 percent from the first reading after app.init().
const TOO_SMALL = [920, 920, 920, 920, 920];

interface WithWorkers extends Started {
  readonly first: MockWorker;
  readonly second: MockWorker;
  /** The worker sends a profile of each heap size, one ping apart. */
  readonly sendHeap: (worker: MockWorker, usedMiB: readonly number[]) => void;
  /** The worker the primary process started last. */
  readonly newest: () => MockWorker;
}

async function startTwo(workers: WorkersConfig = {}): Promise<WithWorkers> {
  const started = await start({
    isPrimary: true,
    workers: { count: 2, ...workers },
  });
  const { system } = started;
  const [first, second] = system.cluster.forked;
  assert.ok(first !== undefined && second !== undefined);
  const sendHeap = (worker: MockWorker, usedMiB: readonly number[]): void => {
    for (const used of usedMiB) {
      system.clock.advance(PING_MS);
      system.cluster.send(
        worker,
        memoryProfile({
          // The whole heap is larger: only the old space counts.
          heapUsedBytes: (used + 30) * MIB,
          heapLimitBytes: (LIMIT_MIB + 96) * MIB,
          oldSpaceUsedBytes: used * MIB,
          oldSpaceLimitBytes: LIMIT_MIB * MIB,
          externalBytes: 0,
          residentBytes: 2 * used * MIB,
        }),
      );
    }
  };
  const newest = (): MockWorker => {
    const worker = system.cluster.forked.at(-1);
    assert.ok(worker !== undefined);
    return worker;
  };
  return { ...started, first, second, sendHeap, newest };
}

describe('the primary process: the memory of the workers', () => {
  it('logs nothing about a profile that shows nothing wrong', async () => {
    const { log, first, sendHeap } = await startTwo();
    const before = log.lines.length;

    sendHeap(first, [100, 100, 100, 100, 100, 100]);

    assert.equal(log.lines.length, before);
  });

  it('replaces a worker whose heap is projected at the restart percent twice in a row, the replacement first', async () => {
    const { system, log, first, sendHeap } = await startTwo();
    system.cluster.initFinishes = false;

    sendHeap(first, GROWING_TO_RESTART.slice(0, -1));
    assert.equal(system.cluster.forked.length, 2);
    sendHeap(first, GROWING_TO_RESTART.slice(-1));

    assert.equal(system.cluster.forked.length, 3);
    assert.deepEqual(first.signals, []);
    assert.deepEqual(log.lines.slice(-2), [
      {
        level: 'warning',
        message:
          'worker 100 old space is projected to reach 91% of its limit (910 of 1000 MiB) in 10 seconds, starting a worker to replace it',
      },
      { level: 'info', message: 'worker 102 started' },
    ]);
  });

  it('stops the worker with SIGTERM once its replacement has finished app.init(), and does not replace it again', async () => {
    const { system, log, first, sendHeap, newest } = await startTwo();
    system.cluster.initFinishes = false;
    sendHeap(first, GROWING_TO_RESTART);
    const replacement = newest();

    system.cluster.send(replacement, INIT_FINISHED);
    assert.deepEqual(first.signals, ['SIGTERM']);
    system.cluster.exit(first);

    assert.ok(!system.timers.delays.includes(RESTART_TIMEOUT));
    assert.deepEqual(log.lines.slice(-3), [
      {
        level: 'info',
        message:
          'worker 102 finished app.init(), stopping worker 100, which it replaces',
      },
      { level: 'info', message: 'signaled worker 100 with SIGTERM' },
      {
        level: 'info',
        message: 'worker 100 shutdown, replaced for its memory',
      },
    ]);
  });

  it('stops the worker once any new worker has finished app.init(), not only its replacement', async () => {
    const { system, log, first, second, sendHeap, newest } = await startTwo();
    system.cluster.initFinishes = false;
    sendHeap(first, GROWING_TO_RESTART);
    const replacement = newest();
    system.cluster.exit(second);
    system.timers.fire(RESTART_TIMEOUT);
    const restarted = newest();
    assert.notEqual(restarted, replacement);

    system.cluster.send(restarted, INIT_FINISHED);

    assert.deepEqual(first.signals, ['SIGTERM']);
    assert.deepEqual(replacement.signals, []);
    assert.deepEqual(log.lines.at(-2), {
      level: 'info',
      message: `worker ${String(restarted.process.pid)} finished app.init(), stopping worker 100, which it replaces`,
    });
  });

  it('starts one replacement per worker, however many more projections come', async () => {
    const { system, first, sendHeap } = await startTwo();
    system.cluster.initFinishes = false;

    sendHeap(first, [...GROWING_TO_RESTART, 870, 880]);

    assert.equal(system.cluster.forked.length, 3);
  });

  it('replaces one worker for its memory at a time', async () => {
    const { system, first, second, sendHeap, newest } = await startTwo();
    system.cluster.initFinishes = false;

    sendHeap(first, GROWING_TO_RESTART);
    sendHeap(second, GROWING_TO_RESTART);
    assert.equal(system.cluster.forked.length, 3);

    system.cluster.send(newest(), INIT_FINISHED);
    system.cluster.exit(first);
    sendHeap(second, [870]);

    assert.equal(system.cluster.forked.length, 4);
  });

  it('does not start another worker when the one being replaced exits before its replacement is ready', async () => {
    const { system, log, first, sendHeap, newest } = await startTwo();
    system.cluster.initFinishes = false;
    sendHeap(first, GROWING_TO_RESTART);

    system.cluster.exit(first);

    assert.ok(!system.timers.delays.includes(RESTART_TIMEOUT));
    assert.deepEqual(log.lines.at(-1), {
      level: 'warning',
      message:
        'worker 100 exited unexpectedly, the worker that replaces it is already starting',
    });
    system.cluster.send(newest(), INIT_FINISHED);
    assert.deepEqual(first.signals, []);
  });

  it('kills a worker whose heap is projected at the kill percent, and replaces it once it has exited', async () => {
    const { system, log, first, sendHeap } = await startTwo();

    sendHeap(first, GROWING_TO_KILL);
    assert.deepEqual(first.signals, ['SIGKILL']);
    assert.deepEqual(log.lines.slice(-2), [
      {
        level: 'error',
        message:
          'worker 100 old space is projected to reach 100% of its limit (1000 of 1000 MiB) in 10 seconds, killing it',
      },
      { level: 'info', message: 'signaled worker 100 with SIGKILL' },
    ]);
    system.cluster.exit(first);
    system.timers.fire(RESTART_TIMEOUT);

    assert.equal(system.cluster.forked.length, 3);
  });

  it('kills a worker that is being replaced, without starting another', async () => {
    const { system, first, sendHeap } = await startTwo();
    system.cluster.initFinishes = false;
    // The same growth goes on until the projection reaches 950 MiB, 95 percent.
    sendHeap(first, [...GROWING_TO_RESTART, 870, 880, 890, 900]);

    assert.deepEqual(first.signals, ['SIGKILL']);
    system.cluster.exit(first);

    assert.ok(!system.timers.delays.includes(RESTART_TIMEOUT));
  });

  it('logs an error and does not restart a worker whose heap is near its limit right after app.init()', async () => {
    const { system, log, first, sendHeap } = await startTwo();

    sendHeap(first, [...TOO_SMALL, 920, 920]);

    assert.equal(system.cluster.forked.length, 2);
    assert.deepEqual(log.at('error'), [
      'worker 100 old space is projected to reach 92% of its limit (920 of 1000 MiB) in 10 seconds, right after app.init(). A new worker would start the same way, so it is not restarted for its memory. Raise its limit, with --max-old-space-size.',
    ]);
  });

  it('watches a worker only once its app.init() has finished', async () => {
    const { system, first, sendHeap, newest } = await startTwo();
    system.cluster.initFinishes = false;
    system.cluster.exit(first);
    system.timers.fire(RESTART_TIMEOUT);
    const starting = newest();

    sendHeap(starting, GROWING_TO_KILL);

    assert.deepEqual(starting.signals, []);
  });

  it('uses the percents of the config', async () => {
    const { system, first, sendHeap } = await startTwo({
      memory: { restartAtPercent: 50, killAtPercent: 60 },
    });

    // 10 MiB per ping: the projections are 49, 50 and 51 percent.
    sendHeap(first, [400, 410, 420, 430, 440, 450]);
    assert.equal(system.cluster.forked.length, 2);
    sendHeap(first, [460]);

    assert.equal(system.cluster.forked.length, 3);
  });

  it('does nothing about memory with memory: false', async () => {
    const { log, first, sendHeap } = await startTwo({ memory: false });
    const before = log.lines.length;

    sendHeap(first, GROWING_TO_KILL);

    assert.deepEqual(first.signals, []);
    assert.equal(log.lines.length, before);
  });

  it('starts no replacement while it shuts down', async () => {
    const { daemonix, system, first, sendHeap } = await startTwo();
    void daemonix.stop();

    sendHeap(first, GROWING_TO_RESTART);

    assert.equal(system.cluster.forked.length, 2);
  });
});
