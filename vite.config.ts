import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // Also exclude local credentials when someone builds with --mode development.
  define: command === 'build' ? { 'import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN': '""' } : {},
  // React rarely changes, so its own file stays in the browser cache when a release changes the app.
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }] },
      },
    },
  },
}));
