import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // Also exclude local credentials when someone builds with --mode development.
  define: command === 'build' ? { 'import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN': '""' } : {},
  server: {
    port: 5173,
    strictPort: false,
  },
}));
