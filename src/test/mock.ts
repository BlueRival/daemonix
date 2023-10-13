import { random, shallowMerge } from '../utilities';
import { Types as DaemonixTypes } from '../daemonix';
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
  dinitDelay: 10
};

class AppAbstract {
  private readonly testSettings: AppAbstractTestSettings = DEFAULT_APP_ABSTRACT_TEST_SETTINGS;
  public initCount: number = 0;
  public dinitCount: number = 0;

  constructor(testSettings: AppAbstractTestSettings) {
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

export class AppASync extends AppAbstract implements DaemonixTypes.App {
  async init(): Promise<void> {
    return this._init();
  }

  async dinit(): Promise<void> {
    return this._dinit();
  }
}

export class AppCallback extends AppAbstract implements DaemonixTypes.App {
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

export class AppMixedAC extends AppAbstract implements DaemonixTypes.App {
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

export class AppMixedCA extends AppAbstract implements DaemonixTypes.App {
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

export class ClusterWorker extends EventEmitter implements DaemonixTypes.ClusterWorker {
  public id: number;
  public process: ClusterWorkerProcess;
  public killCount = 0;
  private _cluster: Cluster;

  constructor(pid: number, cluster: Cluster) {
    super();
    this.id = pid;
    this.process = new ClusterWorkerProcess(pid);

    this.process.on('exit', (code, signal) => {
      this.killCount++;
      this.emit('exit', code, signal);
      this._cluster.emit('exit', this, code, signal);
    });

    this._cluster = cluster;
  }

  public kill(signal?: 'SIGKILL' | 'SIGTERM'): void {
    this.process.emit('exit', 0, signal);
  }
}

export class ClusterWorkerProcess extends EventEmitter implements DaemonixTypes.ClusterWorkerProcess {
  public pid: number;

  constructor(pid: number) {
    super();
    this.pid = pid;
  }
}

export class Process extends EventEmitter implements DaemonixTypes.GlobalProcess {
  public exitCount = 0;
  public lastExitCode = -1;
  public killedPidHistory: (number | string | undefined)[] = [];

  constructor(pid: number) {
    super();
    this.pid = pid;
  }

  exit(code?: number): void {
    this.exitCount++;
    this.lastExitCode = code || 0;
  }

  kill(pid: number, signal?: string | number): true {
    this.killedPidHistory.push(signal);
    return true;
  }

  public pid: number;
}

export class Cluster extends EventEmitter implements DaemonixTypes.GlobalCluster {
  public readonly isPrimary: boolean = false;
  public readonly isMaster: boolean = false;
  workers: { [key: string]: ClusterWorker } = {};
  workerProcessForkCount: number = 0;
  workerProcessExitCounter: number = 0;

  private _nextPid: number = 100;

  constructor(isPrimary: boolean) {
    super();
    this.isPrimary = this.isMaster = isPrimary;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  fork(): ClusterWorker {
    this.workerProcessForkCount++;

    const myPid = this._nextPid++;

    this.workers[myPid] = new ClusterWorker(myPid, this);
    this.workers[myPid].on('exit', () => {
      this.workerProcessExitCounter++;
      const worker = this.workers[myPid];
      delete this.workers[myPid];
      this.emit('exit', worker);
    });

    this.emit('fork', this.workers[myPid]);

    return this.workers[myPid];
  }
}

export class OS implements DaemonixTypes.GlobalOS {
  constructor(private cpuLength: number) {}

  public cpus(): DaemonixTypes.CpuInfo[] {
    return Array.from({ length: this.cpuLength }, () => ({
      model: 'Intel(R) Core(TM) i9-9880H CPU @ 2.30GHz',
      speed: 2300,
      times: {
        user: random(0, 1000000),
        nice: random(0, 2000),
        sys: random(0, 1000000),
        idle: random(0, 1000),
        irq: random(0, 10)
      }
    }));
  }
}

export class Timeout {
  public lastSetTimeout: number = -1;
  private readonly _realSetTimeout: DaemonixTypes.SetTimeout = setTimeout;

  public getTimeout(): DaemonixTypes.SetTimeout {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return function customSetTimeout(callback: (...args: any[]) => void, ms: number, ...args: any[]): NodeJS.Timeout {
      self.lastSetTimeout = ms;

      return self._realSetTimeout(callback, ms, ...args);
    };
  }
}
