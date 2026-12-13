import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { liveReference } from './scripts/live.ts';

export default defineConfig({
  plugins: [react(), liveReference()],
  publicDir: '.source',
  build: { target: 'esnext' },
});
