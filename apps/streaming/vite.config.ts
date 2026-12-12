import { defineConfig } from 'vite';
export default defineConfig({
  build: { rollupOptions: { input: './src/client.tsx', output: { entryFileNames: 'client.js' } } },
});
