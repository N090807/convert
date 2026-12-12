import { defineConfig } from 'vite';

/**
 * Dev-only CSP relaxation so Vite HMR (<style data-vite-dev-id> and ws://)
 * works seamlessly during `npm run dev` while index.html & dist/index.html
 * remain strictly locked down (no 'unsafe-inline', no ws:/wss:) in production.
 */
function devHmrCspPlugin() {
  return {
    name: 'sky-dev-hmr-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]+)(")/i,
        (_, p1, content, p3) => {
          const relaxed = content
            .replace("style-src 'self'", "style-src 'self' 'unsafe-inline'")
            .replace("connect-src 'self' data: blob:", "connect-src 'self' data: blob: ws: wss:");
          return `${p1}${relaxed}${p3}`;
        }
      );
    }
  };
}

export default defineConfig({
  base: './',
  publicDir: 'public',
  plugins: [devHmrCspPlugin()],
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
