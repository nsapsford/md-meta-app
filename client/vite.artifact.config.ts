import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The standalone Line Finder, published as a claude.ai artifact (scripts/finder-artifact.mjs).
// It loads only its own files: relative paths, card art copied in from .finder-art/, and no server.
export default defineConfig({
  plugins: [react()],
  base: './',
  worker: { format: 'es' },
  // .finder-art/public/cards/<passcode>.jpg, downloaded by the script, is served as cards/<passcode>.jpg.
  publicDir: '.finder-art/public',
  define: { 'import.meta.env.VITE_CARD_ART_BASE': JSON.stringify('cards/') },
  // `vite preview --config vite.artifact.config.ts` serves the build under a policy like the
  // artifact frame's: only its own files (plus data:/blob:), so a remote image or fetch shows up here.
  preview: {
    port: 5175,
    strictPort: true,
    headers: {
      'Content-Security-Policy': [
        "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
        "font-src 'self' data:", "img-src 'self' data: blob:", "connect-src 'self'", "worker-src 'self' blob:",
      ].join('; '),
    },
  },
  build: {
    outDir: 'dist-artifact',
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: { input: 'finder-artifact.html' },
  },
});
