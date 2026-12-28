import type { Config, WorkersConfig } from '../../src/config';
import { Daemonix } from '../../src/index';
import {
  asyncApp,
  MockLog,
  MockSystem,
  type MockOptions,
  type TestApp,
} from './mocks';

export interface Setup {
  readonly isPrimary: boolean;
  readonly app?: TestApp;
  readonly exitOnUncaughtException?: boolean;
  readonly workers?: WorkersConfig;
  readonly cores?: MockOptions['cores'];
  readonly systemBytes?: MockOptions['systemBytes'];
  readonly files?: MockOptions['files'];
}

export interface Started {
  readonly daemonix: Daemonix;
  readonly system: MockSystem;
  readonly log: MockLog;
  readonly app: TestApp;
}

/** A Daemonix on mocks of Node.js, not yet run. */
export function create({
  isPrimary,
  app = asyncApp(),
  exitOnUncaughtException = true,
  workers = {},
  cores,
  systemBytes,
  files,
}: Setup): Started {
  const system = new MockSystem({
    isPrimary,
    ...(cores === undefined ? {} : { cores }),
    ...(systemBytes === undefined ? {} : { systemBytes }),
    ...(files === undefined ? {} : { files }),
  });
  const log = new MockLog();
  const config: Config = { log: log.log, exitOnUncaughtException, workers };
  return { daemonix: new Daemonix(app, config, system), system, log, app };
}

/** A Daemonix on mocks of Node.js, after run() has reported back. */
export async function start(setup: Setup): Promise<Started> {
  const started = create(setup);
  await started.daemonix.run();
  return started;
}
