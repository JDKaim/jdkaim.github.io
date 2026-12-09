import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  root: __dirname,
  // Relative asset paths: the site is served from /playoffs/ (hash routes, so no fallback page is needed).
  base: './',
  plugins: [preact()],
  build: { outDir: '../dist/web', emptyOutDir: true },
});
