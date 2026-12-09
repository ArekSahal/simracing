import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative paths so the build works under GitHub Pages' /simracing/ subpath.
  base: './',
  test: {
    include: ['src/**/*.test.ts'],
  },
});
