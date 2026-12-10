import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/** Build 2/2: content script as a single self-contained classic (IIFE) script. */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: false,
    target: 'chrome116',
    lib: {
      entry: resolve(import.meta.dirname, 'src/content/content-agent.ts'),
      formats: ['iife'],
      name: 'AiLocatorContentAgent',
      fileName: () => 'content-agent.js',
    },
  },
});
