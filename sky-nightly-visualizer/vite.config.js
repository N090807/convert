import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIME_TYPES = {
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.json': 'application/json; charset=utf-8'
};

const COPYABLE_EXTS = new Set(['.mp3', '.ogg', '.wav', '.json']);

function skyDefaultInstrumentsPlugin() {
  const instrumentsDir = path.resolve(
    fileURLToPath(new URL('../instruments', import.meta.url))
  );
  const rootPrefix = instrumentsDir + path.sep;
  let outDir = 'dist';

  return {
    name: 'sky-default-instruments',
    configResolved(config) {
      outDir = config.build.outDir || 'dist';
    },
    configureServer(server) {
      if (!fs.existsSync(instrumentsDir)) return;
      server.middlewares.use('/instruments', (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          next();
          return;
        }
        const rawUrl = (req.url || '/').split('?')[0];
        let relPath = '';
        try {
          relPath = decodeURIComponent(rawUrl).replace(/^\/+/, '');
        } catch (_) {
          res.statusCode = 400;
          res.end('Bad Request');
          return;
        }

        const resolved = path.resolve(instrumentsDir, relPath);
        if (!resolved.startsWith(rootPrefix)) {
          next();
          return;
        }

        let stat;
        try {
          stat = fs.statSync(resolved);
        } catch (_) {
          next();
          return;
        }
        if (!stat.isFile()) {
          next();
          return;
        }

        const ext = path.extname(resolved).toLowerCase();
        res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Cache-Control', 'public, max-age=3600');
        if (req.method === 'HEAD') {
          res.statusCode = 200;
          res.end();
          return;
        }
        fs.createReadStream(resolved).pipe(res);
      });
    },
    closeBundle() {
      if (!fs.existsSync(instrumentsDir)) return;
      const targetRoot = path.resolve(process.cwd(), outDir, 'instruments');
      fs.mkdirSync(targetRoot, { recursive: true });

      for (const entry of fs.readdirSync(instrumentsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const srcSub = path.join(instrumentsDir, entry.name);
        const dstSub = path.join(targetRoot, entry.name);
        fs.mkdirSync(dstSub, { recursive: true });

        for (const file of fs.readdirSync(srcSub, { withFileTypes: true })) {
          if (!file.isFile()) continue;
          const ext = path.extname(file.name).toLowerCase();
          if (!COPYABLE_EXTS.has(ext)) continue;
          fs.copyFileSync(path.join(srcSub, file.name), path.join(dstSub, file.name));
        }
      }
    }
  };
}

export default defineConfig({
  base: './',
  publicDir: 'public',
  plugins: [skyDefaultInstrumentsPlugin()],
  worker: {
    format: 'es'
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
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
