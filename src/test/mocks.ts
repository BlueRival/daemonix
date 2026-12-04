import { random, shallowMerge } from '../utilities';
import { Types } from '../daemonix';
import { EventEmitter } from 'events';

export type AppAbstractTestSettings = {
  initErr?: Error;
  initDelay?: number;
  dinitErr?: Error;
  dinitDelay?: number;
};

const DEFAULT_APP_ABSTRACT_TEST_SETTINGS: AppAbstractTestSettings = {
  initErr: undefined,
  initDelay: 10,
  dinitErr: undefined,
  dinitDelay: 10,
};

export class AppAbstract {
  private testSettings: AppAbstractTestSettings =
    DEFAULT_APP_ABSTRACT_TEST_SETTINGS;
  public initCount: number = 0;
  public dinitCount: number = 0;

  public overrideSettings(testSettings: AppAbstractTestSettings) {
    this.testSettings = shallowMerge(this.testSettings, testSettings);
  }

  protected async _init(): Promise<void> {
    this.initCount++;
    if (this.testSettings.initDelay) {
      const delay = this.testSettings.initDelay;
      await new Promise(resolve => {
        setTimeout(resolve, Math.max(delay, 0));
      });
    }

    if (this.testSettings.initErr) {
      throw this.testSettings.initErr;
    }
  }

  protected async _dinit(): Promise<void> {
    this.dinitCount++;
    if (this.testSettings.dinitDelay) {
      const delay = this.testSettings.dinitDelay;
      await new Promise(resolve => {
        setTimeout(resolve, Math.max(delay, 0));
      });
    }

    if (this.testSettings.dinitErr) {
      throw this.testSettings.dinitErr;
    }
  }
}

export class AppASync extends AppAbstract implements Types.App {
  async init(): Promise<void> {
    return this._init();
  }

  async dinit(): Promise<void> {
    return this._dinit();
  }
}

export class AppCallback extends AppAbstract implements Types.App {
  init(done: (err: Error | null) => void): void {
    this._init()
      .then(() => {
        done(null);
      })
      .catch(done);
  }

  dinit(done: (err: Error | null) => void): void {
    this._dinit()
      .then(() => {
        done(null);
      })
      .catch(done);
  }
}

export class AppMixedAC extends AppAbstract implements Types.App {
  async init(): Promise<void> {
    return this._init();
  }

  dinit(done: (err: Error | null) => void): void {
    this._dinit()
      .then(() => {
        done(null);
      })
      .catch(done);
  }
}

export class AppMixedCA extends AppAbstract implements Types.App {
  init(done: (err: Error | null) => void): void {
    this._init()
      .then(() => {
        done(null);
      })
      .catch(done);
  }

  async dinit(): Promise<void> {
    return this._dinit();
  }
}

export class ClusterWorkerProcess
  extends EventEmitter
  implements Types.ClusterWorkerProcess
{
  public pid: number;

  constructor(pid: number) {
    super();
    this.pid = pid;
  }
}

export class ClusterWorker extends EventEmitter implements Types.ClusterWorker {
  public id: number;
  public process: ClusterWorkerProcess;
  public killCount = 0;

  constructor(pid: number) {
    super();
    this.id = pid;
    this.process = new ClusterWorkerProcess(pid);

    this.process.on('exit', (code, signal) => {
      this.killCount++;
      setTimeout(() => this.emit('exit', code, signal), 1);
    });
  }

  public kill(signal?: 'SIGKILL' | 'SIGTERM', code: number = 0): void {
    setTimeout(() => this.process.emit('exit', code, signal), 1);
  }
}

export class Process extends EventEmitter implements Types.GlobalProcess {
  public exitCount = 0;
  public lastExitCode = -1;
  public killedPidHistory: {
    pid: number;
    signal: number | string | undefined;
  }[] = [];
  public argv: string[] = [];

  constructor(pid: number, args: string[] = []) {
    super();
    this.pid = pid;
    this.argv = args;
  }

  exit(code?: number): void {
    this.exitCount++;
    this.lastExitCode = code || 0;
  }

  kill(pid: number, signal?: string | number): true {
    this.killedPidHistory.push({ pid, signal });
    return true;
  }

  public pid: number;
}

export class Cluster extends EventEmitter implements Types.GlobalCluster {
  public readonly isPrimary: boolean = false;
  public readonly isMaster: boolean = false;
  workers: { [key: string]: ClusterWorker } = {};
  public workerProcessForkCount: number = 0;
  public workerProcessExitCounter: number = 0;

  private _nextPid: number = 100;

  constructor(isPrimary: boolean) {
    super();
    this.isPrimary = this.isMaster = isPrimary;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  fork(): ClusterWorker {
    this.workerProcessForkCount++;

    const myPid = this._nextPid++;

    this.workers[myPid] = new ClusterWorker(myPid);
    this.workers[myPid].on('exit', (code, signal) => {
      this.workerProcessExitCounter++;
      const worker = this.workers[myPid];
      delete this.workers[myPid];
      setTimeout(() => this.emit('exit', worker, code, signal), 1);
    });

    setTimeout(() => this.emit('fork', this.workers[myPid]), 1);

    return this.workers[myPid];
  }
}

export class OS implements Types.GlobalOS {
  constructor(private cpuLength: number) {}

  public cpus(): Types.CpuInfo[] {
    return Array.from({ length: this.cpuLength }, () => ({
      model: 'Intel(R) Core(TM) i9-9880H CPU @ 2.30GHz',
      speed: 2300,
      times: {
        user: random(0, 1000000),
        nice: random(0, 2000),
        sys: random(0, 1000000),
        idle: random(0, 1000),
        irq: random(0, 10),
      },
    }));
  }
}

export class Timeout {
  public lastSetTimeout: number = -1;
  private readonly _realSetTimeout: Types.SetTimeout = setTimeout;

  public getTimeout(): Types.SetTimeout {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return function customSetTimeout(
      callback: (...args: any[]) => void,
      ms: number,
      ...args: any[]
    ): NodeJS.Timeout {
      self.lastSetTimeout = ms;

      return self._realSetTimeout(callback, ms, ...args);
    };
  }
}

interface SpawnedProcessParams {
  command: string;
  args?: ReadonlyArray<string>;
  options?: {
    detached?: boolean;
    stdio?: Types.StdioOptions | Types.StdioOptions[];
  };
}

export class Spawned implements Types.SpawnProcess {
  public unref(): void {}
}

export class Spawner implements Types.SpawnContainer {
  public spawnedProcesses: SpawnedProcessParams[] = [];

  public spawn(
    command: string,
    args?: ReadonlyArray<string>,
    options?: {
      detached?: boolean;
      stdio?: Types.StdioOptions | Types.StdioOptions[];
    },
  ): Types.SpawnProcess {
    this.spawnedProcesses.push({
      command,
      args,
      options,
    });

    return new Spawned();
  }
}

export interface LoggerRecord {
  level: string;
  message: string;
  meta?: string | object | null | [] | boolean;
}

export class Logger {
  private entries: LoggerRecord[] = [];

  public getLogger(): Types.LogCallback {
    return (level: string, message: string, meta?: any): void => {
      // console.log(`[${level}] [${message}]`, meta);
      this.entries.push({ level, message, meta });
    };
  }

  public get(): LoggerRecord[] {
    return this.entries;
  }

  public clear(): void {
    this.entries = [];
  }
}
