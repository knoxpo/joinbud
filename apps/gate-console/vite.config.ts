import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = 'http://localhost:4680';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // The server embeds exactly the files that its build.rs names, and its policy allows no fonts
    // inside the style sheet.
    assetsInlineLimit: 0,
    modulePreload: false,
    rolldownOptions: {
      output: {
        entryFileNames: 'app.js',
        assetFileNames: ({ names: [name = ''] }) =>
          name.endsWith('.css') ? 'app.css' : '[name].[ext]',
        codeSplitting: false,
      },
    },
  },
  server: {
    // Requests with a cookie must come from the address of the server.
    proxy: { '/api': { target: server, headers: { origin: server } } },
  },
});
