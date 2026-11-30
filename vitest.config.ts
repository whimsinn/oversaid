import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    conditions: ['browser', 'module', 'import', 'default'],
    alias: {
      '@firebase/ai': path.resolve(
        import.meta.dirname,
        'node_modules/@firebase/ai/dist/esm/index.esm.js',
      ),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    server: {
      deps: {
        inline: ['firebase', '@firebase/ai'],
      },
    },
  },
});
