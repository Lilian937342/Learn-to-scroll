import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

const IDB_NAME = 'quadsort-deck-files';
const IDB_STORE = 'bundles';
const SAFE_SUBJECT_ID = /^[a-z0-9][a-z0-9_-]{1,64}$/;

const textDecoder = new TextDecoder('utf-8');
const textEncoder = new TextEncoder();

let cachedSharedBridgeSource: string | null = null;

export interface ResolvedWebappHandle {
  url: string;
  revoke: () => void;
}

function assertSafeSubjectId(subjectId: string): string {
  if (!SAFE_SUBJECT_ID.test(subjectId)) {
    throw new Error(`Invalid subject ID: ${subjectId}`);
  }
  return subjectId;
}

export function normalizeDeckEntryPath(rawPath: string): string | null {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.endsWith('/')) return null;
  if (cleaned.includes('\0')) return null;

  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      throw new Error(`Unsafe archive path rejected: ${rawPath}`);
    }
  }

  // Skip macOS archive metadata artifacts
  if (segments[0] === '__MACOSX' || segments[segments.length - 1] === '.DS_Store') {
    return null;
  }

  return segments.join('/');
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function isTextFile(path: string): boolean {
  return /\.(html?|css|m?js|json|svg|txt|xml)$/i.test(path);
}

function guessMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html; charset=utf-8';
  if (lower.endsWith('.css')) return 'text/css; charset=utf-8';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

function openFilesIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function putBundleInIdb(
  subjectId: string,
  files: Record<string, Uint8Array>,
): Promise<void> {
  const idb = await openFilesIdb();
  if (!idb) return;

  await new Promise<void>((resolve, reject) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(files, subjectId);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        reject(new Error('Failed to persist deck files in IndexedDB.'));
      };
    } catch (error) {
      idb.close();
      reject(error);
    }
  });
}

async function getBundleFromIdb(subjectId: string): Promise<Record<string, Uint8Array> | null> {
  const idb = await openFilesIdb();
  if (!idb) return null;

  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(subjectId);
      req.onsuccess = () => {
        const result = req.result as Record<string, Uint8Array> | undefined;
        idb.close();
        resolve(result ?? null);
      };
      req.onerror = () => {
        idb.close();
        resolve(null);
      };
    } catch {
      idb.close();
      resolve(null);
    }
  });
}

async function deleteBundleFromIdb(subjectId: string): Promise<void> {
  const idb = await openFilesIdb();
  if (!idb) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(subjectId);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      idb.close();
      resolve();
    }
  });
}

async function getSharedBridgeSource(): Promise<string> {
  if (cachedSharedBridgeSource !== null) {
    return cachedSharedBridgeSource;
  }
  try {
    const res = await fetch('/mini-apps/shared/bridge.js');
    if (res.ok) {
      cachedSharedBridgeSource = await res.text();
      return cachedSharedBridgeSource;
    }
  } catch {
    // Fallback empty string if fetch unavailable.
  }
  return '';
}

function resolveRelativePath(baseDir: string, relativeRef: string): string | null {
  const cleaned = relativeRef.split('?')[0].split('#')[0].trim();
  if (!cleaned || /^(https?:|data:|javascript:|mailto:|blob:)/i.test(cleaned)) {
    return null;
  }

  const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const relParts = cleaned.split('/').filter(Boolean);
  const stack = [...baseParts];

  for (const part of relParts) {
    if (part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(part);
    }
  }

  return stack.join('/');
}

/**
 * Persists all extracted files of an imported deck locally:
 * - On native Capacitor iOS/Android: writes into `Directory.Data/decks/<subjectId>/...`
 * - On Web (and as a fast cache): stores binary map in IndexedDB (`quadsort-deck-files`)
 */
export async function saveDeckFiles(
  subjectId: string,
  files: Record<string, Uint8Array>,
): Promise<string> {
  const safeId = assertSafeSubjectId(subjectId);
  const rootPath = `decks/${safeId}`;

  // Always save to IndexedDB for instant web/fallback access.
  await putBundleInIdb(safeId, files);

  if (Capacitor.isNativePlatform()) {
    // Also copy shared bridge script into the deck root so native iframes can import ../bridge.js
    const sharedBridge = await getSharedBridgeSource();
    if (sharedBridge && !files['bridge.js']) {
      await Filesystem.writeFile({
        directory: Directory.Data,
        path: `${rootPath}/bridge.js`,
        data: sharedBridge,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    }

    for (const [relativePath, bytes] of Object.entries(files)) {
      const safePath = normalizeDeckEntryPath(relativePath);
      if (!safePath) continue;

      if (isTextFile(safePath)) {
        await Filesystem.writeFile({
          directory: Directory.Data,
          path: `${rootPath}/${safePath}`,
          data: textDecoder.decode(bytes),
          encoding: Encoding.UTF8,
          recursive: true,
        });
      } else {
        await Filesystem.writeFile({
          directory: Directory.Data,
          path: `${rootPath}/${safePath}`,
          data: uint8ToBase64(bytes),
          recursive: true,
        });
      }
    }
  }

  return rootPath;
}

export async function readDeckAlgorithmSource(
  subjectId: string,
  algorithmPath: string,
): Promise<string> {
  const safeId = assertSafeSubjectId(subjectId);
  const relativeName = algorithmPath.replace(/^decks\/[^/]+\//, '') || 'algorithm.js';

  if (Capacitor.isNativePlatform()) {
    try {
      const res = await Filesystem.readFile({
        directory: Directory.Data,
        path: `decks/${safeId}/${relativeName}`,
        encoding: Encoding.UTF8,
      });
      if (typeof res.data === 'string' && res.data.length > 0) {
        return res.data;
      }
    } catch {
      // Fall through to IndexedDB backup.
    }
  }

  const bundle = await getBundleFromIdb(safeId);
  const bytes = bundle?.[relativeName] ?? bundle?.['algorithm.js'];
  if (!bytes) {
    throw new Error(`Could not locate ${relativeName} for deck ${safeId}.`);
  }
  return textDecoder.decode(bytes);
}

/**
 * Resolves a deck subfolder's multi-file webapp (`<subfolder>/index.html` + sibling CSS/JS/assets)
 * into a local iframe URL.
 *
 * - Native Capacitor: maps `Directory.Data/decks/<subjectId>/<subfolder>/index.html` with
 *   `Capacitor.convertFileSrc(uri)` so sibling files load natively over the local scheme.
 * - Web Preview: assembles a local Blob HTML document with sibling CSS/JS/assets resolved from
 *   the deck's IndexedDB bundle so multi-file decks run identically in browser preview.
 */
export async function resolveDeckWebappUrl(
  subjectId: string,
  subfolder: string,
): Promise<ResolvedWebappHandle> {
  const safeId = assertSafeSubjectId(subjectId);
  const safeSubfolder = normalizeDeckEntryPath(`${subfolder}/index.html`);
  if (!safeSubfolder) {
    throw new Error(`Invalid webapp subfolder: ${subfolder}`);
  }
  const cleanDir = safeSubfolder.replace(/\/index\.html$/, '');

  if (Capacitor.isNativePlatform()) {
    try {
      const { uri } = await Filesystem.getUri({
        directory: Directory.Data,
        path: `decks/${safeId}/${cleanDir}/index.html`,
      });
      return {
        url: Capacitor.convertFileSrc(uri),
        revoke: () => {},
      };
    } catch {
      // Fall back to IndexedDB assembly if native file isn't present.
    }
  }

  const bundle = await getBundleFromIdb(safeId);
  const htmlBytes = bundle?.[`${cleanDir}/index.html`];
  if (!bundle || !htmlBytes) {
    throw new Error(`Webapp entry "${cleanDir}/index.html" not found in local deck bundle.`);
  }

  let html = textDecoder.decode(htmlBytes);
  const createdUrls: string[] = [];
  const sharedBridge = await getSharedBridgeSource();

  // Inline sibling local stylesheets (<link rel="stylesheet" href="./styles.css">)
  html = html.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (match, href: string) => {
      const target = resolveRelativePath(cleanDir, href);
      if (target && bundle[target]) {
        const cssText = textDecoder.decode(bundle[target]);
        return `<style>\n${cssText}\n</style>`;
      }
      return match;
    },
  );

  // Also handle href appearing before rel="stylesheet"
  html = html.replace(
    /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/gi,
    (match, href: string) => {
      const target = resolveRelativePath(cleanDir, href);
      if (target && bundle[target]) {
        const cssText = textDecoder.decode(bundle[target]);
        return `<style>\n${cssText}\n</style>`;
      }
      return match;
    },
  );

  // Resolve local <script src="..."> references (including shared bridge.js and sibling app.js)
  let bridgeInjected = false;
  html = html.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (match, before: string, src: string, after: string) => {
      if (/(?:^|\/)bridge\.js$/i.test(src.split('?')[0])) {
        bridgeInjected = true;
        return `<script>\n${sharedBridge}\n</script>`;
      }
      const target = resolveRelativePath(cleanDir, src);
      if (target && bundle[target]) {
        const isModule = /\btype=["']module["']/i.test(`${before} ${after}`);
        const scriptBytes = bundle[target];
        const scriptText = textDecoder.decode(scriptBytes);
        if (isModule) {
          const blobUrl = URL.createObjectURL(
            new Blob([textEncoder.encode(scriptText)], { type: 'text/javascript; charset=utf-8' }),
          );
          createdUrls.push(blobUrl);
          return `<script type="module" src="${blobUrl}"></script>`;
        }
        return `<script>\n${scriptText}\n</script>`;
      }
      return match;
    },
  );

  // Resolve local <img src="./..."> assets to temporary Blob URLs
  html = html.replace(
    /(<img\b[^>]*\bsrc=["'])([^"']+)(["'][^>]*>)/gi,
    (match, prefix: string, src: string, suffix: string) => {
      const target = resolveRelativePath(cleanDir, src);
      if (target && bundle[target]) {
        const assetUrl = URL.createObjectURL(
          new Blob([new Uint8Array(bundle[target])], { type: guessMimeType(target) }),
        );
        createdUrls.push(assetUrl);
        return `${prefix}${assetUrl}${suffix}`;
      }
      return match;
    },
  );

  // Ensure QuadsortBridge is always available for deck webapps even if they didn't include a <script src="../bridge.js"> tag
  if (!bridgeInjected && sharedBridge) {
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head([^>]*)>/i, `<head$1>\n<script>\n${sharedBridge}\n</script>`);
    } else {
      html = `<script>\n${sharedBridge}\n</script>\n${html}`;
    }
  }

  const pageUrl = URL.createObjectURL(new Blob([html], { type: 'text/html; charset=utf-8' }));
  createdUrls.push(pageUrl);

  return {
    url: pageUrl,
    revoke: () => {
      for (const u of createdUrls) {
        URL.revokeObjectURL(u);
      }
    },
  };
}

export async function deleteDeckFiles(subjectId: string): Promise<void> {
  const safeId = assertSafeSubjectId(subjectId);
  await deleteBundleFromIdb(safeId);

  if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.rmdir({
        directory: Directory.Data,
        path: `decks/${safeId}`,
        recursive: true,
      });
    } catch {
      // Directory might already be removed.
    }
  }
}
