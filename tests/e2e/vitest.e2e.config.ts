export default {
  test: {
    environment: 'node',
    include: ['tests/e2e/**/*.e2e.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    teardownTimeout: 15_000,
    pool: 'forks',
    fileParallelism: false,
    passWithNoTests: false,
  },
}
