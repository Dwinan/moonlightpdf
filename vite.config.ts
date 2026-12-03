import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  optimizeDeps: {
    exclude: ['@neslinesli93/qpdf-wasm'],
  },
});
