import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = 'http://localhost:4680';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // The server embeds exactly index.html, app.js and app.css, and its policy allows no others.
    assetsInlineLimit: 64 * 1024,
    modulePreload: false,
    rolldownOptions: {
      output: {
        entryFileNames: 'app.js',
        assetFileNames: 'app.[ext]',
        codeSplitting: false,
      },
    },
  },
  server: {
    // Requests with a cookie must come from the address of the server.
    proxy: { '/api': { target: server, headers: { origin: server } } },
  },
});
