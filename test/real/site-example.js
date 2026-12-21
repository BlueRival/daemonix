'use strict';

// A real run of the example on the project's page on bluerival.com, as the page shows it.
//
//   node test/real/site-example.js <folder of the built daemonix package> <empty folder>
//
// site/pages/overview/examples holds one example with one javascript code block: a web server
// with two workers on port 8080, which runs until it is stopped. This script writes that code
// as it stands into example.mjs in the empty folder, next to node_modules/daemonix, a link to
// the package, and runs it as a user does: from a file, which the workers run too, with
// `import Daemonix from 'daemonix'` loading the package by its name. Once the server answers, it counts the workers, sends
// SIGTERM to the primary process, and prints one line of JSON,
//
//   {"answer": "Hello", "workers": 2}
//
// then exits with the exit code of the example. A page whose code does not run, or does not
// do what its text says, fails this run.

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const EXAMPLES = path.join(__dirname, '../../site/pages/overview/examples');
const BLOCK = /^```javascript[^\n]*\n(?<code>.*?)^```[ \t]*$/gmsu;
const PORT = 8080;
// Ends a run that hangs, and only that: a server that never answers, or never stops.
const HANG_GUARD_MS = 60000;
// The pause between two tries to reach a server that is still starting.
const RETRY_MS = 100;

function fail(message) {
  fs.writeSync(2, `${message}\n`);
  process.exit(1);
}

// The code of every javascript block of every example, in the order of the files' names.
function blocks() {
  return fs
    .readdirSync(EXAMPLES)
    .filter(file => file.endsWith('.md'))
    .toSorted((one, other) => one.localeCompare(other))
    .flatMap(file =>
      [
        ...fs.readFileSync(path.join(EXAMPLES, file), 'utf8').matchAll(BLOCK),
      ].map(block => block.groups.code),
    );
}

// What the server answers, or null while it does not answer yet.
function ask() {
  return new Promise(resolve => {
    const request = http.get(
      { host: '127.0.0.1', port: PORT, path: '/' },
      response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', piece => {
          body += piece;
        });
        response.on('end', () => resolve(body));
      },
    );
    request.on('error', () => resolve(null));
  });
}

function pause(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// The processes the primary process started: its workers. ps is named by its full path, which
// is the same on Linux, macOS and FreeBSD, so no command is looked up through PATH.
function workersOf(pid) {
  const parents = execFileSync('/bin/ps', ['-A', '-o', 'ppid='], {
    encoding: 'utf8',
  });
  return parents.split('\n').filter(line => line.trim() === String(pid)).length;
}

async function main() {
  const [packageFolder, folder] = process.argv.slice(2);
  const found = blocks();
  if (found.length !== 1) {
    fail(
      `Expected one javascript code block in ${EXAMPLES}, found ${String(found.length)}. ` +
        'Teach test/real/site-example.js what each one does.',
    );
  }
  fs.mkdirSync(path.join(folder, 'node_modules'));
  fs.symlinkSync(
    path.resolve(packageFolder),
    path.join(folder, 'node_modules', 'daemonix'),
    'dir',
  );
  fs.writeFileSync(path.join(folder, 'example.mjs'), found[0]);
  const example = spawn(process.execPath, ['example.mjs'], {
    cwd: folder,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const exited = new Promise(resolve => {
    example.on('exit', code => resolve(code));
  });
  const guard = setTimeout(() => {
    example.kill('SIGKILL');
    fail(
      `The example did not answer and stop within ${String(HANG_GUARD_MS)} ms`,
    );
  }, HANG_GUARD_MS);

  let answer = await ask();
  while (answer === null && example.exitCode === null) {
    await pause(RETRY_MS);
    answer = await ask();
  }
  const workers = example.exitCode === null ? workersOf(example.pid) : 0;
  example.kill('SIGTERM');
  const code = await exited;
  clearTimeout(guard);
  fs.writeSync(1, `${JSON.stringify({ answer, workers })}\n`);
  process.exitCode = code ?? 1;
}

main().catch(error => fail(error.stack));
