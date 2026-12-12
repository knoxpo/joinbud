import { joinbud } from '@joinbud/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [
    joinbud({ routes: true, transforms: true, compiler: { binary: process.env.JOINBUD_COMPILER } }),
    react(),
  ],
  build: { manifest: true },
});
