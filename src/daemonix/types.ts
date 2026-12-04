export type LogCallback = (
  level: string,
  message: string,
  meta?: string | object | null | [] | boolean,
) => void;

export type AppInitMethodAsync = () => Promise<void>;
export type AppInitMethodCallback = (cb: (err: Error | null) => void) => void;
type AppInitMethod = AppInitMethodAsync | AppInitMethodCallback;
export type AppDinitMethodAsync = () => Promise<void>;
export type AppDinitMethodCallback = (cb: (err: Error | null) => void) => void;
type AppDinitMethod = AppDinitMethodAsync | AppDinitMethodCallback;

export interface App {
  init: AppInitMethod;
  dinit: AppDinitMethod;
}

export interface SpawnProcess {
  unref: () => void;
}

export type StdioOptions =
  'pipe' | 'inherit' | 'ignore' | 'overlapped' | 0 | 1 | 2;

export type SpawnFunction = (
  command: string,
  args?: ReadonlyArray<string>,
  options?: {
    detached?: boolean;
    stdio?: StdioOptions | StdioOptions[];
  },
) => SpawnProcess;

export interface SpawnContainer {
  spawn: SpawnFunction;
}

export interface GlobalProcess {
  pid: number;

  argv: string[];

  emit(event: 'uncaughtException', error: Error): boolean;

  emit(event: 'SIGINT' | 'SIGTERM', signal?: NodeJS.Signals): boolean;

  on(
    event: 'uncaughtException',
    listener: NodeJS.UncaughtExceptionListener,
  ): this;

  on(event: 'SIGINT' | 'SIGTERM', listener: NodeJS.SignalsListener): this;

  kill(pid: number, signal?: string | number): true;

  exit(code?: number): void;
}

export interface CpuInfo {
  model: string;
  speed: number;
  times: {
    user: number;
    nice: number;
    sys: number;
    idle: number;
    irq: number;
  };
}

export type SetTimeout = (
  callback: (...args: any[]) => void,
  ms: number,
  ...args: any[]
) => NodeJS.Timeout;

export interface GlobalOS {
  cpus: () => CpuInfo[];
}

export interface ClusterWorkerProcess {
  pid?: number;

  on(event: 'exit', listener: (code: number, signal: string) => void): this;
}

export interface ClusterWorker {
  id: number;
  kill: (signal?: 'SIGKILL' | 'SIGTERM') => void;
  process: ClusterWorkerProcess;
}

export interface GlobalCluster {
  isMaster: boolean;
  isPrimary?: boolean;
  workers?: NodeJS.Dict<ClusterWorker>;

  on(event: string, listener: (...args: any[]) => void): this;

  on(event: 'fork', listener: (worker: ClusterWorker) => void): this;

  on(
    event: 'exit',
    listener: (worker: ClusterWorker, code: number, signal: string) => void,
  ): this;

  fork(): ClusterWorker;
}

export interface WorkersConfig {
  restartOnException?: boolean;
  count?: number | 'auto';
  restartTimeout?: number;
  shutdownTimeout?: number;
}

export interface Config {
  log?: LogCallback;
  workers?: WorkersConfig;
}

export type ProcessTypeValues = 0 | 1;

export interface ProcessTypes {
  PRIMARY: ProcessTypeValues;
  WORKER: ProcessTypeValues;
}
