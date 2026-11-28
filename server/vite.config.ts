import { defineConfig } from 'vite';

export default defineConfig({
  ssr: { noExternal: true },
  build: { ssr: 'server/index.ts', outDir: 'server-dist', target: 'node24', emptyOutDir: true }
});
