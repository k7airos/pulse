import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/{unit,security,api}/**/*.test.ts'],
    setupFiles: ['./tests/setup/nitro-globals.ts'],
    testTimeout: 15_000,
    fileParallelism: false,
  },
  resolve: {
    alias: {
      '~': resolve(import.meta.dirname, './app'),
      '@': resolve(import.meta.dirname, './app'),
      '~~': resolve(import.meta.dirname, '.'),
      '@@': resolve(import.meta.dirname, '.'),
      '#server': resolve(import.meta.dirname, './server'),
    },
  },
})
