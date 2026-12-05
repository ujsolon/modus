import { defineConfig } from 'vite';

// Frontend dev server (HMR) proxies /api to the local Node backend (scripts/dev-server.mjs).
// For the simplest single-origin e2e path use: npm run build && npm start
export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:3000', changeOrigin: true },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
