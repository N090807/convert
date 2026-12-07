import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  publicDir: 'public',
  worker: {
    format: 'es'
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/@breezystack/lamejs')) return 'lamejs';
          if (id.includes('node_modules/fflate')) return 'fflate';
          if (
            id.includes('/src/composer/') || id.includes('\\src\\composer\\') ||
            id.includes('/src/practice/') || id.includes('\\src\\practice\\') ||
            id.includes('/src/studio/') || id.includes('\\src\\studio\\')
          ) {
            return 'studios';
          }
        }
      }
    }
  }
});
