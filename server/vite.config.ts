import { defineConfig } from 'vite';

export default defineConfig({
  ssr: { noExternal: true },
  // The runtime already serves the client build from dist/. Keep server-dist code-only.
  build: {
    ssr: 'server/index.ts', outDir: 'server-dist', target: 'node24',
    minify: 'esbuild', emptyOutDir: true, copyPublicDir: false,
  }
});
