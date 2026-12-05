import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';

const DEV_SYNC_HEADER = 'QuadsortDevData';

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

const syncedFiles = new Set<string>();
const inFlightDirSyncs = new Map<string, Promise<void>>();
let devServerAvailable: boolean | null = null;

function isWebDevEnvironment(): boolean {
  return (
    typeof window !== 'undefined' &&
    !Capacitor.isNativePlatform() &&
    import.meta.env.DEV
  );
}

export function normalizeDataRelativePath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    .join('/');
}

function encodeUrlPath(relativePath: string): string {
  const clean = normalizeDataRelativePath(relativePath);
  if (!clean) return '';
  return clean
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * Builds the browser-dev URL (`<origin>/__data__/<relativePath>`) for a file or directory
 * inside Capacitor `Directory.Data`.
 */
export function buildDevDataUrl(relativePath: string, trailingSlash = false): string {
  const encoded = encodeUrlPath(relativePath);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const suffix = trailingSlash ? '/' : '';
  return encoded ? `${origin}/__data__/${encoded}${suffix}` : `${origin}/__data__/`;
}

function decodeBase64ToBytes(raw: string): Uint8Array {
  const cleaned = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
  const binary = atob(cleaned.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isLikelyBase64(value: string): boolean {
  const compact = value.replace(/\s+/g, '');
  if (!compact || compact.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(compact);
}

function toUploadBody(filePath: string, data: Blob | Uint8Array | string): BodyInit {
  if (data instanceof Blob) {
    return data;
  }
  if (data instanceof Uint8Array) {
    return new Blob([data as BlobPart]);
  }

  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  if (BINARY_EXTENSIONS.has(ext) && isLikelyBase64(data)) {
    try {
      return new Blob([decodeBase64ToBytes(data) as BlobPart]);
    } catch {
      // Fall through to UTF-8 text if base64 decoding fails
    }
  }

  return new TextEncoder().encode(data);
}

/**
 * Mirrors a single file to the local Express dev `/__data__/` endpoint.
 * No-op on native platforms and production builds.
 */
export async function syncDevDataFile(
  relativePath: string,
  data: Blob | Uint8Array | string,
): Promise<void> {
  if (!isWebDevEnvironment() || devServerAvailable === false) return;

  const cleanPath = normalizeDataRelativePath(relativePath);
  if (!cleanPath) return;

  try {
    const response = await fetch(buildDevDataUrl(cleanPath), {
      method: 'PUT',
      headers: {
        'X-Requested-With': DEV_SYNC_HEADER,
      },
      body: toUploadBody(cleanPath, data),
    });

    if (response.ok) {
      devServerAvailable = true;
      syncedFiles.add(cleanPath);
    } else if (response.status === 404 || response.status === 405) {
      devServerAvailable = false;
    }
  } catch {
    devServerAvailable = false;
  }
}

/**
 * Removes a mirrored file or directory from `/__data__/` during browser dev.
 */
export async function deleteDevDataPath(relativePath: string): Promise<void> {
  if (!isWebDevEnvironment() || devServerAvailable === false) return;

  const cleanPath = normalizeDataRelativePath(relativePath);
  if (!cleanPath) return;

  for (const cached of Array.from(syncedFiles)) {
    if (cached === cleanPath || cached.startsWith(`${cleanPath}/`)) {
      syncedFiles.delete(cached);
    }
  }

  try {
    await fetch(buildDevDataUrl(cleanPath), {
      method: 'DELETE',
      headers: {
        'X-Requested-With': DEV_SYNC_HEADER,
      },
    });
  } catch {
    // Ignore cleanup errors when dev server is unreachable
  }
}

async function mirrorDirectoryRecursive(
  directory: Directory,
  dirPath: string,
  force: boolean,
): Promise<void> {
  let listing;
  try {
    listing = await Filesystem.readdir({ directory, path: dirPath });
  } catch {
    // Folder does not exist yet in Directory.Data (e.g., deck has no media/ folder)
    return;
  }

  await Promise.all(
    listing.files.map(async (entry) => {
      const childPath = dirPath ? `${dirPath}/${entry.name}` : entry.name;
      if (entry.type === 'directory') {
        await mirrorDirectoryRecursive(directory, childPath, force);
        return;
      }

      if (!force && syncedFiles.has(childPath)) {
        return;
      }

      try {
        const file = await Filesystem.readFile({ directory, path: childPath });
        await syncDevDataFile(childPath, file.data);
      } catch (err) {
        console.warn(`[devDataBridge] Failed to mirror "${childPath}":`, err);
      }
    }),
  );
}

/**
 * Recursively mirrors a Capacitor `Directory.Data` folder into the local dev server's
 * `/__data__/` route so `<base href=".../__data__/...">` can load any image, font, audio,
 * or script-requested asset without scanning HTML/JS source files.
 */
export async function syncDevDataDirectory(
  directory: Directory,
  dirPath: string,
  options: { force?: boolean } = {},
): Promise<void> {
  if (!isWebDevEnvironment() || directory !== Directory.Data || devServerAvailable === false) {
    return;
  }

  const cleanDir = normalizeDataRelativePath(dirPath);
  if (!cleanDir) return;

  const cacheKey = `${cleanDir}:${options.force ? 'force' : 'cached'}`;
  const existing = inFlightDirSyncs.get(cacheKey);
  if (existing) return existing;

  const promise = mirrorDirectoryRecursive(directory, cleanDir, Boolean(options.force)).finally(
    () => {
      inFlightDirSyncs.delete(cacheKey);
    },
  );
  inFlightDirSyncs.set(cacheKey, promise);
  return promise;
}
