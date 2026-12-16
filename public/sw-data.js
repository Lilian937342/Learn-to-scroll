/* Service Worker bridging `/__data__/*` directly to Capacitor Filesystem's IndexedDB (`Directory.Data`). */

const CAPACITOR_DB_NAME = 'Disc';
const CAPACITOR_DB_VERSION = 1;
const CAPACITOR_STORE_NAME = 'FileStorage';
const DATA_PREFIX = '/__data__/';
const CARD_ENTRY_PREFIX = '/__data__/__card__/';
const CARD_CACHE_NAME = 'quadsort-card-entries-v1';

const MIME_BY_EXT = {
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
  cjs: 'text/javascript; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  wasm: 'application/wasm',
  sqlite: 'application/octet-stream',
  sqlite3: 'application/octet-stream',
  db: 'application/octet-stream',
};

const BINARY_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'ico',
  'avif',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'mp3',
  'ogg',
  'wav',
  'm4a',
  'mp4',
  'webm',
  'wasm',
  'sqlite',
  'sqlite3',
  'db',
  'pdf',
  'zip',
]);

let dbPromise = null;

function openCapacitorDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(CAPACITOR_DB_NAME, CAPACITOR_DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(CAPACITOR_STORE_NAME)) {
        const store = db.createObjectStore(CAPACITOR_STORE_NAME, { keyPath: 'path' });
        store.createIndex('by_folder', 'folder');
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });
  return dbPromise;
}

async function readCapacitorDataEntry(capacitorKey) {
  const db = await openCapacitorDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([CAPACITOR_STORE_NAME], 'readonly');
    const store = tx.objectStore(CAPACITOR_STORE_NAME);
    const req = store.get(capacitorKey);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

function resolveSafeCapacitorKey(pathname) {
  const rawRelative = pathname.slice(DATA_PREFIX.length);
  let decoded;
  try {
    decoded = decodeURIComponent(rawRelative);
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

  return `/DATA/${segments.join('/')}`;
}

function getExtension(filePath) {
  const dot = filePath.lastIndexOf('.');
  if (dot === -1) return '';
  return filePath.slice(dot + 1).toLowerCase();
}

function getMimeType(filePath) {
  return MIME_BY_EXT[getExtension(filePath)] || 'application/octet-stream';
}

function isLikelyBase64(value) {
  const compact = value.replace(/\s+/g, '');
  if (!compact || compact.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(compact);
}

function decodeBase64ToBytes(raw) {
  const cleaned = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
  const binary = atob(cleaned.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toResponseBody(filePath, content) {
  if (content instanceof Blob) {
    return content;
  }
  if (content instanceof ArrayBuffer) {
    return new Uint8Array(content);
  }
  if (ArrayBuffer.isView(content)) {
    return new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
  }
  if (typeof content !== 'string') {
    return new Uint8Array(0);
  }

  const ext = getExtension(filePath);
  if (BINARY_EXTENSIONS.has(ext) && isLikelyBase64(content)) {
    try {
      return decodeBase64ToBytes(content);
    } catch {
      // Fall back to UTF-8 text if base64 decoding fails
    }
  }

  return new TextEncoder().encode(content);
}

async function handleDataFetch(request, url) {
  // Ephemeral assembled card HTML entries served from Cache API so iframes are SW-controlled
  if (url.pathname.startsWith(CARD_ENTRY_PREFIX)) {
    const cache = await caches.open(CARD_CACHE_NAME);
    const cached = await cache.match(url.href);
    if (cached) {
      return cached;
    }
    return new Response('Card entry not found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const capacitorKey = resolveSafeCapacitorKey(url.pathname);
  if (!capacitorKey) {
    return new Response('Invalid data path', {
      status: 400,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  try {
    const entry = await readCapacitorDataEntry(capacitorKey);
    if (!entry || entry.type !== 'file') {
      return new Response('Not found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const body = toResponseBody(capacitorKey, entry.content);
    const headers = new Headers({
      'Content-Type': getMimeType(capacitorKey),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });

    if (body instanceof Uint8Array) {
      headers.set('Content-Length', String(body.byteLength));
    } else if (body instanceof Blob) {
      headers.set('Content-Length', String(body.size));
    }

    return new Response(body, { status: 200, headers });
  } catch (error) {
    return new Response(error instanceof Error ? error.message : 'IndexedDB read failed', {
      status: 500,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      // Clear stale ephemeral card HTML entries from previous SW activations
      caches.delete(CARD_CACHE_NAME).catch(() => false),
    ]),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  if (!url.pathname.startsWith(DATA_PREFIX)) {
    return;
  }

  event.respondWith(handleDataFetch(request, url));
});
