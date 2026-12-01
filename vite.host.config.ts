import { defineConfig } from 'vite';

export default defineConfig({
  ssr: {
    noExternal: ['music-metadata'],
  },
  build: {
    ssr: true,
    target: 'node22',
    outDir: 'host-dist',
    emptyOutDir: true,
    lib: {
      entry: 'host/index.ts',
      formats: ['es'],
      fileName: () => 'host.mjs',
    },
    rolldownOptions: {
      external: ['node:sqlite'],
      output: {
        entryFileNames: 'host.mjs',
      },
    },
  },
});
