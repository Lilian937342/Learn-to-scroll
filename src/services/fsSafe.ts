import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

const ensuredDirs = new Set<string>();
const inFlightDirCreations = new Map<string, Promise<void>>();

export function normalizeFsPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

function dirCacheKey(directory: Directory, normalizedPath: string): string {
  return `${directory}:${normalizedPath}`;
}

function invalidateDirCache(directory: Directory, normalizedPath: string): void {
  const prefix = dirCacheKey(directory, normalizedPath);
  for (const key of Array.from(ensuredDirs)) {
    if (key === prefix || key.startsWith(`${prefix}/`)) {
      ensuredDirs.delete(key);
    }
  }
}

export function isAlreadyExistsError(err: unknown): boolean {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : String(err ?? '');
  return /already\s+exist|directory\s+exist|file\s+exist|eexist/i.test(message);
}

function isMissingParentError(err: unknown): boolean {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : String(err ?? '');
  return /does\s+not\s+exist|not\s+found|enoent|parent\s+directory/i.test(message);
}

async function ensureSingleDir(
  normalizedPath: string,
  directory: Directory,
): Promise<void> {
  if (!normalizedPath) return;

  const key = dirCacheKey(directory, normalizedPath);
  if (ensuredDirs.has(key)) return;

  const pending = inFlightDirCreations.get(key);
  if (pending) {
    await pending;
    return;
  }

  const creation = (async () => {
    try {
      await Filesystem.mkdir({
        directory,
        path: normalizedPath,
        recursive: false,
      });
      ensuredDirs.add(key);
    } catch (err) {
      if (isAlreadyExistsError(err)) {
        ensuredDirs.add(key);
        return;
      }

      // Fallback stat check for platforms that surface localized or generic error messages
      try {
        const info = await Filesystem.stat({
          directory,
          path: normalizedPath,
        });
        if (info.type === 'directory') {
          ensuredDirs.add(key);
          return;
        }
      } catch {
        // Re-throw the original mkdir failure below
      }

      throw err;
    } finally {
      inFlightDirCreations.delete(key);
    }
  })();

  inFlightDirCreations.set(key, creation);
  await creation;
}

/**
 * Concurrency-safe recursive directory creation.
 *
 * Capacitor's Web Filesystem plugin throws "Current directory does already exist."
 * when parallel `writeFile({ recursive: true })` or `mkdir({ recursive: true })`
 * calls race to create shared ancestor folders. Creating each segment top-down
 * through a shared in-flight lock eliminates that race completely.
 */
export async function ensureDir(
  dirPath: string,
  directory: Directory = Directory.Data,
): Promise<void> {
  const normalized = normalizeFsPath(dirPath);
  if (!normalized) return;

  const segments = normalized.split('/');
  let current = '';
  for (const segment of segments) {
    current = current ? `${current}/${segment}` : segment;
    await ensureSingleDir(current, directory);
  }
}

export interface WriteFileSafeOptions {
  path: string;
  data: string | Blob;
  directory?: Directory;
  encoding?: Encoding;
}

/**
 * Concurrency-safe file writer that guarantees parent directories exist before
 * calling `Filesystem.writeFile` with `recursive: false`.
 */
export async function writeFileSafe(options: WriteFileSafeOptions): Promise<void> {
  const directory = options.directory ?? Directory.Data;
  const normalized = normalizeFsPath(options.path);
  if (!normalized) {
    throw new Error('Cannot write file to an empty path.');
  }

  const lastSlash = normalized.lastIndexOf('/');
  const parentDir = lastSlash > 0 ? normalized.slice(0, lastSlash) : '';

  if (parentDir) {
    await ensureDir(parentDir, directory);
  }

  const writeOnce = async () => {
    if (options.encoding !== undefined) {
      await Filesystem.writeFile({
        directory,
        path: normalized,
        data: options.data,
        encoding: options.encoding,
        recursive: false,
      });
    } else {
      await Filesystem.writeFile({
        directory,
        path: normalized,
        data: options.data,
        recursive: false,
      });
    }
  };

  try {
    await writeOnce();
  } catch (err) {
    // If the directory cache was stale (e.g. external deletion), rebuild ancestors and retry once
    if (parentDir && isMissingParentError(err)) {
      invalidateDirCache(directory, parentDir);
      await ensureDir(parentDir, directory);
      await writeOnce();
      return;
    }

    // If a directory accidentally occupies the exact file path, remove it and retry once
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (/is\s+a\s+directory/i.test(msg)) {
      await removeDirSafe(normalized, directory);
      await writeOnce();
      return;
    }

    throw err;
  }
}

export async function pathExists(
  targetPath: string,
  directory: Directory = Directory.Data,
): Promise<boolean> {
  const normalized = normalizeFsPath(targetPath);
  if (!normalized) return false;
  try {
    await Filesystem.stat({ directory, path: normalized });
    return true;
  } catch {
    return false;
  }
}

/**
 * Removes a directory recursively if it exists, ignoring missing-folder errors
 * and clearing any cached ancestor state.
 */
export async function removeDirSafe(
  dirPath: string,
  directory: Directory = Directory.Data,
): Promise<void> {
  const normalized = normalizeFsPath(dirPath);
  if (!normalized) return;

  invalidateDirCache(directory, normalized);
  await Filesystem.rmdir({
    directory,
    path: normalized,
    recursive: true,
  }).catch(() => {});
}

/**
 * Clears all children inside a directory while optionally preserving specific
 * top-level child names (such as `media`).
 */
export async function clearDirSafe(
  dirPath: string,
  options: { directory?: Directory; keep?: string[] } = {},
): Promise<void> {
  const directory = options.directory ?? Directory.Data;
  const normalized = normalizeFsPath(dirPath);
  if (!normalized) return;

  const keepSet = new Set(options.keep ?? []);

  let listing;
  try {
    listing = await Filesystem.readdir({ directory, path: normalized });
  } catch {
    return;
  }

  for (const entry of listing.files) {
    if (keepSet.has(entry.name)) continue;
    const childPath = `${normalized}/${entry.name}`;
    if (entry.type === 'directory') {
      await removeDirSafe(childPath, directory);
    } else {
      await Filesystem.deleteFile({
        directory,
        path: childPath,
      }).catch(() => {});
    }
  }
}
