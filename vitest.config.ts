import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 20_000,
    coverage: {
      include: ['src/**/*.ts', 'public/js/tools/*.js', 'public/js/markdown.js', 'public/js/highlight.js'],
      exclude: ['src/types.ts'],
      reporter: ['text'],
    },
  },
})
