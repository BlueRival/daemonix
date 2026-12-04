// The entry point for import. Node.js gives an import of a CommonJS file the whole module
// as its default, so without this file `import Daemonix from 'daemonix'` would not be the
// class. This file hands on the one class that require() also gets.

import { CONSTANTS, Daemonix } from './index.js';

export { CONSTANTS, Daemonix };
export default Daemonix;
export type { DoneCallback, RunCallback, Types } from './index.js';
