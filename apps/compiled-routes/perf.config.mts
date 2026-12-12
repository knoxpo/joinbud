import { joinbud } from '@joinbud/vite';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [joinbud({ transforms: true })],
  build: {
    outDir: 'dist/perf',
    rollupOptions: { input: 'perf.html', output: { entryFileNames: 'client.js' } },
  },
});
