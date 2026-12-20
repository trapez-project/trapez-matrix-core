import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Node, with no option to opt out. A test that needs a browser is a test
    // for something that does not belong in this library.
    environment: 'node',
    globals: true,
    include: ['src/**/*.{test,spec}.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**'],
      exclude: ['src/test/**', 'src/index.ts'],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
})
