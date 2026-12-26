import { defineConfig } from 'vitest/config';
import path from 'node:path';

// These tests need no page, so they skip building one. The named files use browser storage or window.
const plain = 'src/{ai,domain,eval,storage}/**/!(hybridBoundary|localRun|runHistory|webgpuLocal).test.ts';

export default defineConfig({
  resolve: {
    alias: {
      '@firebase/ai': path.resolve(
        import.meta.dirname,
        'node_modules/@firebase/ai/dist/esm/index.esm.js',
      ),
    },
  },
  test: {
    projects: [
      { extends: true, test: { name: 'logic', environment: 'node', include: [plain] } },
      {
        extends: true,
        test: {
          name: 'page',
          environment: 'jsdom',
          setupFiles: ['./src/test/setup.ts'],
          include: ['src/**/*.test.{ts,tsx}'],
          exclude: [plain],
        },
      },
    ],
    server: {
      deps: {
        inline: ['firebase', '@firebase/ai'],
      },
    },
  },
});
