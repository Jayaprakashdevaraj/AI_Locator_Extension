import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Build 1/2: side panel (HTML + React) and the module service worker.
 * The content script is built separately as a classic IIFE (vite.content.config.ts),
 * because injected content scripts cannot be ES modules with shared chunks.
 */
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'chrome116',
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: {
        sidepanel: resolve(import.meta.dirname, 'sidepanel.html'),
        'service-worker': resolve(import.meta.dirname, 'src/background/service-worker.ts'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'service-worker' ? 'service-worker.js' : 'assets/[name]-[hash].js',
      },
    },
  },
});
