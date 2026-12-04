'use strict';

// A real run of Daemonix with workers.count 'auto'. Once every worker has started, it
// prints one line of JSON, {"workers": <number started>, "source": "<what decided it>"},
// and shuts down the way a service manager would, with SIGTERM.

const daemonix = require('../..');

class App {
  init(done) {
    done();
  }

  dinit(done) {
    done();
  }
}

const seen = { target: null, source: null, started: 0 };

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
    if (seen.started === seen.target) {
      console.log(
        JSON.stringify({ workers: seen.started, source: seen.source }),
      );
      process.kill(process.pid, 'SIGTERM');
    }
  }
}

daemonix({ app: App, log, workers: { count: 'auto' } });
