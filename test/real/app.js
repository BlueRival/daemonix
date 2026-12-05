'use strict';

// A real run of Daemonix with workers.count 'auto'.
//
//   node test/real/app.js <folder of the built daemonix package>
//
// Once every worker has started and has sent the limit of its heap, it prints one line of
// JSON,
//
//   {"workers": <number started>, "source": "<what decided it>",
//    "memoryMiB": <memory this process can see>, "heapMiB": [<each different heap limit>]}
//
// and shuts down the way a service manager would, with SIGTERM.

const cluster = require('cluster');
const os = require('os');
const path = require('path');
const v8 = require('v8');

const { Daemonix } = require(path.resolve(process.argv[2]));

const MIB = 1024 * 1024;

class App {
  init(done) {
    process.send({
      heapMiB: Math.round(v8.getHeapStatistics().heap_size_limit / MIB),
    });
    done();
  }

  dinit(done) {
    done();
  }
}

// The memory limit of the container, or the memory of the machine when there is no limit.
function memoryMiB() {
  const limit = process.constrainedMemory();
  return Math.round(
    Math.min(os.totalmem(), limit > 0 ? limit : Infinity) / MIB,
  );
}

const seen = { target: null, source: null, started: 0, heaps: [] };

function reportWhenComplete() {
  if (seen.started === seen.target && seen.heaps.length === seen.target) {
    console.log(
      JSON.stringify({
        workers: seen.started,
        source: seen.source,
        memoryMiB: memoryMiB(),
        heapMiB: [...new Set(seen.heaps)],
      }),
    );
    process.kill(process.pid, 'SIGTERM');
  }
}

function log(level, message, meta) {
  if (level !== 'info') {
    console.error(level, message, meta || '');
  }
  const auto = /^auto worker count: (\d+) \((.+)\)$/.exec(message);
  if (auto) {
    seen.target = Number(auto[1]);
    seen.source = auto[2];
  }
  if (/^worker \d+ started$/.test(message)) {
    seen.started += 1;
    reportWhenComplete();
  }
}

if (cluster.isPrimary) {
  cluster.on('message', (worker, message) => {
    // Daemonix sends its own message over this channel too. An app acts only on its own.
    if (typeof message?.heapMiB !== 'number') {
      return;
    }
    seen.heaps.push(message.heapMiB);
    reportWhenComplete();
  });
}

new Daemonix(new App(), { log, workers: { count: 'auto' } })
  .run()
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
