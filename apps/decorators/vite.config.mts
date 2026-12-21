import { joinbud } from '@joinbud/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [joinbud({ decorators: true })],
  build: {
    outDir: 'dist/vite',
    sourcemap: true,
    minify: false,
    ssr: 'src/main.ts',
    rollupOptions: { output: { entryFileNames: 'main.js' } },
  },
  ssr: { noExternal: true },
});
