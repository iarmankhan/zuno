import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Real Daytona API calls are slow on cold-provision; give the conformance
    // suite headroom but still fail the test if a single op hangs.
    testTimeout: 240_000,
    hookTimeout: 300_000,
  },
});
