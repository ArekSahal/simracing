import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Unique per build. GitHub Pages caches index.html for up to 10 minutes, so the
// app compares this against version.json (fetched uncached) and reloads itself
// when a newer build is live.
const BUILD_ID = (process.env.GITHUB_SHA ?? 'dev').slice(0, 7) + '-' + Date.now().toString(36);

export default defineConfig({
  // Relative paths so the build works under GitHub Pages' /simracing/ subpath.
  base: './',
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  plugins: [
    {
      name: 'version-file',
      apply: 'build',
      writeBundle(options) {
        const dir = options.dir ?? 'dist';
        writeFileSync(resolve(dir, 'version.json'), JSON.stringify({ id: BUILD_ID }));
      },
    },
  ],
  test: {
    include: ['src/**/*.test.ts'],
  },
});
