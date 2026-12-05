import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProd = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;
const DEV_DATA_ROOT = path.resolve(__dirname, '.dev-data');
const DIST_ROOT = path.resolve(__dirname, 'dist');
const DEV_SYNC_HEADER = 'QuadsortDevData';

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  json: 'application/json; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  html: 'text/html; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  wasm: 'application/wasm',
  sqlite: 'application/octet-stream',
  sqlite3: 'application/octet-stream',
  db: 'application/octet-stream',
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

/**
 * Decodes and resolves a `/__data__/<relativePath>` URL strictly within `DEV_DATA_ROOT`.
 * Rejects null bytes, malformed URI sequences, absolute paths, and `..` traversal.
 */
function resolveSafeDataPath(rawUrlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawUrlPath);
  } catch {
    return null;
  }

  if (decoded.includes('\0')) return null;

  const segments = decoded
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment.length > 0);

  if (segments.length === 0) return null;
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    return null;
  }

  const candidate = path.resolve(DEV_DATA_ROOT, ...segments);
  const boundary = `${DEV_DATA_ROOT}${path.sep}`;
  if (!candidate.startsWith(boundary)) {
    return null;
  }
  return candidate;
}

/**
 * Verifies dev-only write requests come from the same origin and include our custom header.
 */
function verifyDevMutationRequest(req: Request): boolean {
  if (req.get('X-Requested-With') !== DEV_SYNC_HEADER) {
    return false;
  }

  const origin = req.get('Origin');
  if (!origin) {
    return true;
  }

  const expectedHost = (req.get('X-Forwarded-Host') ?? req.get('Host') ?? '').split(',')[0]?.trim();
  if (!expectedHost) return false;

  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === expectedHost;
  } catch {
    return false;
  }
}

async function createDevDataRouter(): Promise<express.Router> {
  await fs.mkdir(DEV_DATA_ROOT, { recursive: true });
  const router = express.Router();

  const extractSubPath = (req: Request): string => {
    // req.path begins with '/' inside a mounted router
    return req.path.replace(/^\/+/, '');
  };

  // Read-only asset serving for opaque-origin sandboxed card iframes (`<base href=".../__data__/...">`)
  router.get(/.*/, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const targetPath = resolveSafeDataPath(extractSubPath(req));
      if (!targetPath) {
        res.status(400).send('Invalid data path');
        return;
      }

      const stat = await fs.stat(targetPath).catch(() => null);
      if (!stat || !stat.isFile()) {
        res.status(404).send('Not found');
        return;
      }

      res.setHeader('Content-Type', getMimeType(targetPath));
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // Sandboxed blob iframes have an opaque `null` origin and send no credentials
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

      const data = await fs.readFile(targetPath);
      res.status(200).send(data);
    } catch (error) {
      next(error);
    }
  });

  // Dev-only write mirror so browser Capacitor Directory.Data (IndexedDB) syncs into `/__data__/`
  router.put(
    /.*/,
    express.raw({ type: '*/*', limit: '25mb' }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!verifyDevMutationRequest(req)) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }

        const targetPath = resolveSafeDataPath(extractSubPath(req));
        if (!targetPath) {
          res.status(400).json({ error: 'Invalid data path' });
          return;
        }

        const payload = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        await fs.mkdir(path.dirname(targetPath), { recursive: true });
        await fs.writeFile(targetPath, payload);
        res.status(204).end();
      } catch (error) {
        next(error);
      }
    },
  );

  // Dev-only cleanup for deleted files or directories in Directory.Data
  router.delete(/.*/, async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!verifyDevMutationRequest(req)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      const targetPath = resolveSafeDataPath(extractSubPath(req));
      if (!targetPath) {
        res.status(400).json({ error: 'Invalid data path' });
        return;
      }

      await fs.rm(targetPath, { recursive: true, force: true });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return router;
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');

  if (!isProd) {
    const devDataRouter = await createDevDataRouter();
    app.use('/__data__', devDataRouter);

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_ROOT));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(DIST_ROOT, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[quadsort] Server listening on http://0.0.0.0:${PORT} (${isProd ? 'prod' : 'dev'})`);
  });
}

void startServer();
