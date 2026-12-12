import { defineConfig } from 'vite';
export default defineConfig({ build: { ssr: 'fallback.mjs', outDir: 'dist/fallback' } });
