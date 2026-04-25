import type { Storage } from '../interface/index.js';

export function runStorageConformance(_factory: () => Promise<Storage>): void {
  throw new Error('runStorageConformance: not yet implemented (M1)');
}
