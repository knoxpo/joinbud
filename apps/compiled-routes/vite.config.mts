import { joinbud } from '@joinbud/vite';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [joinbud({ routes: true })],
  build: { ssr: 'main.mts', outDir: 'dist' },
});
