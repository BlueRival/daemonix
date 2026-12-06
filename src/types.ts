// The types a user of Daemonix works with.

import type { PROCESS_TYPES } from './constants';

export type { App, AppMethod } from './app';
export type { Config, LogCallback, WorkersConfig } from './config';
export type { MemoryProfile } from './messages';
export type { System } from './system';

export type ProcessTypes = typeof PROCESS_TYPES;

/** PROCESS_TYPES.PRIMARY or PROCESS_TYPES.WORKER. */
export type ProcessTypeValues = ProcessTypes[keyof ProcessTypes];
