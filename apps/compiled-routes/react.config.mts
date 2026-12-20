import { joinbud } from '@joinbud/vite';
import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
export default defineConfig(({ mode }) => ({
  plugins: [
    joinbud({ transforms: true }),
    react(),
    ...(mode === 'react-compiler' ? [babel({ presets: [reactCompilerPreset()] })] : []),
  ],
  build: { outDir: `dist/${mode}`, sourcemap: true, minify: false },
}));
