import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    setupFiles: ['tests/setup-env.ts'],
    fileParallelism: false, // tests share one real PostgreSQL database
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
})
