import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Integration tests share one database, so parallel files would race on
    // the same rows. Cheap to serialise at this size.
    fileParallelism: false,
    setupFiles: ['./tests/setup.js'],
    include: ['tests/**/*.test.js'],
    testTimeout: 20_000,
  },
});
