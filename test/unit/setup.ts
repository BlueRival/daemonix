import type { Config, WorkersConfig } from '../../src/config';
import { Daemonix } from '../../src/index';
import {
  asyncApp,
  FakeLog,
  FakeSystem,
  type FakeOptions,
  type TestApp,
} from './fakes';

export interface Setup {
  readonly isPrimary: boolean;
  readonly app?: TestApp;
  readonly exitOnUncaughtException?: boolean;
  readonly workers?: WorkersConfig;
  readonly cores?: FakeOptions['cores'];
  readonly files?: FakeOptions['files'];
}

export interface Started {
  readonly daemonix: Daemonix;
  readonly system: FakeSystem;
  readonly log: FakeLog;
  readonly app: TestApp;
}

/** A Daemonix on stand-ins for Node.js, not yet run. */
export function create({
  isPrimary,
  app = asyncApp(),
  exitOnUncaughtException = true,
  workers = {},
  cores,
  files,
}: Setup): Started {
  const system = new FakeSystem({
    isPrimary,
    ...(cores === undefined ? {} : { cores }),
    ...(files === undefined ? {} : { files }),
  });
  const log = new FakeLog();
  const config: Config = { log: log.log, exitOnUncaughtException, workers };
  return { daemonix: new Daemonix(app, config, system), system, log, app };
}

/** A Daemonix on stand-ins for Node.js, after run() has reported back. */
export async function start(setup: Setup): Promise<Started> {
  const started = create(setup);
  await started.daemonix.run();
  return started;
}
