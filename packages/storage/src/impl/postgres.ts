import type { Storage } from '../interface/index.js';

export interface PostgresStorageConfig {
  readonly connectionString: string;
  readonly schema?: string;
  readonly poolSize?: number;
}

export function createPostgresStorage(_config: PostgresStorageConfig): Storage {
  throw new Error('createPostgresStorage: not yet implemented (M1)');
}
