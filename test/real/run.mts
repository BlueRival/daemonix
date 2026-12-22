// Runs a built daemonix package for real and checks what it does.
//
//   node test/real/run.mts <package folder>                 on this machine
//   node test/real/run.mts <package folder> node:22-slim    in containers of that image, with CPU and memory limits
//   node test/real/run.mts <package folder> services        as a service of each service manager, in
//                                                            containers whose process 1 it is
//   node test/real/run.mts <package folder> rc.d            as a service of rc.d, on FreeBSD, as root
//   node test/real/run.mts <package folder> launchd         as a daemon of launchd, on macOS, through sudo
//   node test/real/run.mts <package folder> node:22-slim kubernetes
//                                                            in pods of that image, in the cluster kubectl reaches
//   node test/real/run.mts <package folder> docker.io/library/node:22-slim podman
//                                                            in containers of Podman, rootless and rootful (sudo)
//
// <package folder> is the folder of a built daemonix package inside this repository: `.`
// after `npm run build`, or the folder that a packed daemonix was installed into.
//
// On this machine it checks:
//
// - that require and import both load the package;
// - the number of workers that 'auto' starts, and the heap limit each worker gets;
// - that stop() and waitForShutdown() report before the exit;
// - that the primary process keeps running while a worker cannot be started;
// - that a log function that fails stops no process;
// - what Daemonix logs when it is given no log function;
// - that an app that breaks the contract ends its worker with exit code 1;
// - that an app whose init() never reports ends its worker with exit code 1;
// - that an uncaught exception in the primary process ends it with exit code 1;
// - that Daemonix costs no more time, memory and CPU than its budgets, whose numbers go into
//   the summary of the GitHub Actions run when GITHUB_STEP_SUMMARY names its file;
// - that the example of the project's page on bluerival.com, in site/, runs as the page shows
//   it, answers with its two workers, and stops with exit code 0.
//
// In containers it checks the number of workers and the heap limit under each CPU and
// memory limit, and that a primary process that is PID 1 stops its workers after an
// uncaught exception before it exits, and what happens when docker stop ends the app: within
// the grace period every worker finishes app.dinit() and the primary process exits with
// code 0; past it Docker kills the container. In pods it checks the same in Kubernetes,
// which sets the limits through the resources of the pod, and stops the app when the pod is
// deleted. The node of the cluster must have this
// repository at /repository. In containers of Podman, rootless and rootful, it checks the
// number of workers and the heap limit under each CPU and memory limit.
//
// As a service it checks, under each service manager of service-runs.mts, that the service
// starts with its workers, stops with every worker finishing app.dinit(), restarts, and is
// started again after a crash of the primary process; and under systemd, that a unit with
// CPUQuota= or MemoryMax= decides the number of workers and the heap limit.
//
// Exits with 1 when any run differs from what is expected. checks.mts holds what is
// expected of each run, runs.mts and stop-runs.mts the command of each run, and spawn.mts
// runs a command.

import { appendFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { scratchIn } from '../../.github/scripts/scratch.mts';
import {
  containerRuns,
  hostRuns,
  kubernetesRuns,
  DUMB_INIT,
  pidOneRuns,
  PODMAN_ROOTFUL,
  PODMAN_ROOTLESS,
  TINI,
  type Run,
  type Setup,
} from './runs.mts';
import {
  launchdRuns,
  rcdRuns,
  serviceLimitsRuns,
  serviceRuns,
} from './service-runs.mts';
import { type Attempt, attemptsOf } from './attempts.mts';
import { HANG_LIMIT_MS, runAllToEnd, runToEnd } from './spawn.mts';
import { dockerStopRuns, podStopRuns } from './stop-runs.mts';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// Generous: no folder and no image has a longer name.
const MAX_ARGUMENT_LENGTH = 1000;

const argumentSchema = z.string().min(1).max(MAX_ARGUMENT_LENGTH);

// The package folder; then a word of SERVICE_MODES, or the image when the runs are in
// containers, and 'kubernetes' when the containers are pods, or 'podman' when Podman runs
// them.
const commandLineSchema = z
  .union([
    z.tuple([argumentSchema]),
    z.tuple([argumentSchema, z.literal('services')]),
    z.tuple([argumentSchema, z.literal('rc.d')]),
    z.tuple([argumentSchema, z.literal('launchd')]),
    z.tuple([argumentSchema, argumentSchema]),
    z.tuple([
      argumentSchema,
      argumentSchema,
      z.union([z.literal('kubernetes'), z.literal('podman')]),
    ]),
  ])
  .readonly();

// The runs in containers of the image, by what runs the containers.
const CONTAINER_MODES = {
  docker: (setup: Setup, image: string): readonly Run[] => [
    ...containerRuns(setup, image),
    ...pidOneRuns(setup, image),
    ...dockerStopRuns(setup, image),
    ...pidOneRuns(setup, image, TINI),
    ...dockerStopRuns(setup, image, TINI),
    ...pidOneRuns(setup, image, DUMB_INIT),
    ...dockerStopRuns(setup, image, DUMB_INIT),
  ],
  kubernetes: (setup: Setup, image: string): readonly Run[] => [
    ...kubernetesRuns(setup, image),
    ...podStopRuns(setup, image),
  ],
  podman: (setup: Setup, image: string): readonly Run[] => [
    ...containerRuns(setup, image, PODMAN_ROOTLESS),
    ...containerRuns(setup, image, PODMAN_ROOTFUL),
  ],
} as const;

// The runs in containers of the image: of Docker, pods of Kubernetes, or Podman.
function containerChecks(
  setup: Setup,
  image: string,
  runtime: keyof typeof CONTAINER_MODES,
): boolean {
  return checkAll(CONTAINER_MODES[runtime](setup, image));
}

// Runs one case and reports it. Returns true when it did what is wanted.
function check(run: Run): boolean {
  const attempts = attemptsOf(run, () => runToEnd(run, HANG_LIMIT_MS));
  for (const { faults } of attempts.slice(0, -1)) {
    console.log(`slow  ${run.label}, made again: ${faults.join('; ')}`);
  }
  return attempts.slice(-1).every(last => report(run, last));
}

// Reports what one case did. Returns true when it did what is wanted.
function report(run: Run, { ran, faults: found }: Attempt): boolean {
  const pass = found.length === 0;
  const output = ran.output === '' ? 'no output' : ran.output;
  console.log(`${pass ? 'pass' : 'FAIL'}  ${run.label}: ${output}`);
  if (!pass) {
    console.log(`      ${found.join('; ')}\n${ran.errors}`);
  }
  addToSummary(run, ran.output);
  return pass;
}

// GitHub Actions shows the file GITHUB_STEP_SUMMARY names on the page of the job.
function addToSummary(run: Run, output: string): void {
  const file = process.env['GITHUB_STEP_SUMMARY'];
  if (run.summary === undefined || file === undefined || file === '') {
    return;
  }
  appendFileSync(file, `### ${run.label}\n\n${run.summary(output)}\n`);
}

// Every run is done, also after one that failed.
function checkAll(runs: readonly Run[]): boolean {
  return runs.map(check).every(pass => pass);
}

// Every run is done, as many at a time as this machine has CPUs, and each is reported as it
// ends. For runs that do not share anything: each service run has a container of its own.
async function checkSideBySide(
  runs: readonly Run[],
  width: number,
): Promise<boolean> {
  const passed: boolean[] = [];
  await runAllToEnd(runs, {
    hangLimitMs: HANG_LIMIT_MS,
    width,
    onEnd: (index, outcome) => {
      const run = runs[index];
      if (run !== undefined) {
        const { ran, faults } = outcome;
        const found = [...faults, ...run.faults(ran)];
        passed.push(report(run, { ran, faults: found }));
      }
    },
  });
  return passed.length === runs.length && passed.every(pass => pass);
}

// The runs on this machine. The app of one of them keeps notes in a file, which gets a
// folder of its own for the time of the runs.
function checkOnThisMachine(setup: Setup): boolean {
  const scratch = scratchIn(tmpdir());
  const folder = scratch.make();
  try {
    return checkAll(hostRuns(setup, join(folder, 'notes')));
  } finally {
    scratch.remove(folder);
  }
}

// The line of the Node.js that runs this script: the service runs fetch the same line from
// nodejs.org.
function nodeMajor(): number {
  return Number(process.versions.node.split('.')[0]);
}

// The service runs of each word that can follow the package folder in place of an image.
const SERVICE_MODES = new Map<string, (setup: Setup) => readonly Run[]>([
  [
    'services',
    setup => [
      ...serviceRuns(setup, nodeMajor()),
      ...serviceLimitsRuns(setup, nodeMajor()),
    ],
  ],
  ['rc.d', rcdRuns],
  ['launchd', launchdRuns],
]);

async function main(argv: readonly string[]): Promise<number> {
  const commandLine = commandLineSchema.safeParse(argv);
  if (!commandLine.success) {
    console.error(
      'usage: node test/real/run.mts <package folder> [services | rc.d | launchd | image [kubernetes | podman]]',
    );
    return 1;
  }
  const [packageFolder, image, runtime] = commandLine.data;
  const cores = availableParallelism();
  const setup = { root, cores, node: process.execPath, packageFolder };
  console.log(`${String(cores)} CPUs on this machine`);
  const serviceRunsOf = SERVICE_MODES.get(image ?? '');
  const pass =
    image === undefined
      ? checkOnThisMachine(setup)
      : serviceRunsOf === undefined
        ? containerChecks(setup, image, runtime ?? 'docker')
        : image === 'services'
          ? await checkSideBySide(serviceRunsOf(setup), cores)
          : checkAll(serviceRunsOf(setup));
  return pass ? 0 : 1;
}

process.exitCode = await main(process.argv.slice(2));
