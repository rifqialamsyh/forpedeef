import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'chrome140',
    // Keep every asset a real file so the content security policy can stay strict.
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 3000,
  },
});
