import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages serves a project site below /<repository>/; DOCS_BASE selects that path.
  base: process.env.DOCS_BASE ?? '/',
  plugins: [react(), tailwindcss()],
  publicDir: '.source',
  build: { target: 'esnext' },
  // The logo lives in the repository-level assets folder.
  server: { fs: { allow: ['../..'] } },
});
