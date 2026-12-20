import { fileURLToPath } from 'node:url';
import { defineConfig, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react({ }),
  ],
  optimizeDeps: {
    include: ['@react-pdf/renderer'],
  },
  server: {
    fs: {
      allow: [searchForWorkspaceRoot(process.cwd()), fileURLToPath(new URL('../backend/src/services/explicitScripture.mjs', import.meta.url))],
    },
    proxy: {
      '/api': 'http://localhost:8088',
    },
  },
});
