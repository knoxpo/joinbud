import { nativeDesktop } from '@joinbud/native-vite';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'app',
  plugins: [nativeDesktop({ entry: 'src/rejected-marker.tsx' })],
});
