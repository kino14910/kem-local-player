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
      external: ['better-sqlite3'],
      output: {
        entryFileNames: 'host.mjs',
      },
    },
  },
});
