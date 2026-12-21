import { decorators } from '@joinbud/decorators/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { liveReference } from './scripts/live.ts';

export default defineConfig({
  // GitHub Pages serves a project site below /<repository>/; DOCS_BASE selects that path.
  base: process.env.DOCS_BASE ?? '/',
  // The playground's services are `@injectable` functions, as its code listing shows.
  plugins: [decorators(), react(), tailwindcss(), liveReference()],
  publicDir: '.source',
  build: { target: 'esnext' },
  // The logo lives in the repository-level assets folder.
  server: { fs: { allow: ['../..'] } },
});
