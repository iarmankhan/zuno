import { describe } from 'vitest';
import { runStorageConformance } from '../conformance/index.js';
import { createMemoryStorage } from './memory.js';

// Conformance-only test key. NOT a real secret; meaningless outside the
// test process. 32 bytes of `aa` as hex.
const TEST_ENCRYPTION_KEY = 'aa'.repeat(32);

describe('In-memory Storage', () => {
  runStorageConformance({
    backend: 'memory',
    create: async () => {
      const storage = createMemoryStorage({ secretEncryptionKey: TEST_ENCRYPTION_KEY });
      return {
        storage,
        teardown: async () => {
          await storage.close();
        },
      };
    },
  });
});
