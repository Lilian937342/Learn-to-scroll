import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

export type MiniAppStorageSource = 'bundled' | 'filesystem';

export interface MiniAppDescriptor {
  slug: string;
  entryFile?: string;
  storage: MiniAppStorageSource;
  filesLabel: string;
}

const SAFE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,48}$/;
const SAFE_RELATIVE_FILE_PATTERN = /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/;

function assertSafeSlug(slug: string): string {
  if (!SAFE_SLUG_PATTERN.test(slug)) {
    throw new Error(`Invalid mini-app slug: ${slug}`);
  }
  return slug;
}

function assertSafeRelativeFile(filePath: string): string {
  if (
    !SAFE_RELATIVE_FILE_PATTERN.test(filePath) ||
    filePath.includes('..') ||
    filePath.startsWith('/')
  ) {
    throw new Error(`Invalid mini-app file path: ${filePath}`);
  }
  return filePath;
}

/**
 * Resolves a local multi-file mini-app into a WebView-loadable URL so that sibling
 * HTML, CSS, JS, and media files resolve cleanly via relative paths inside the iframe.
 *
 * - `bundled`: served from `/public/mini-apps/<slug>/` (copied into `dist/` for Capacitor).
 * - `filesystem`: stored on device inside `Directory.Data/mini-apps/<slug>/` and mapped
 *   through `Capacitor.convertFileSrc(...)` on iOS/Android.
 */
export async function resolveMiniAppEntryUrl(descriptor: MiniAppDescriptor): Promise<string> {
  const slug = assertSafeSlug(descriptor.slug);
  const entry = assertSafeRelativeFile(descriptor.entryFile ?? 'index.html');

  if (descriptor.storage === 'filesystem' && Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.getUri({
      directory: Directory.Data,
      path: `mini-apps/${slug}/${entry}`,
    });
    return Capacitor.convertFileSrc(uri);
  }

  return `/mini-apps/${slug}/${entry}`;
}

/**
 * Helper for saving a multi-file mini-app (HTML/CSS/JS/JSON) into Capacitor's local
 * device storage (`Directory.Data/mini-apps/<slug>/...`) so it can be opened locally
 * inside a card iframe without network access.
 */
export async function saveLocalMiniAppBundle(
  slug: string,
  files: Record<string, string>,
): Promise<void> {
  const safeSlug = assertSafeSlug(slug);

  for (const [relativePath, content] of Object.entries(files)) {
    const safeFile = assertSafeRelativeFile(relativePath);
    await Filesystem.writeFile({
      directory: Directory.Data,
      path: `mini-apps/${safeSlug}/${safeFile}`,
      data: content,
      encoding: Encoding.UTF8,
      recursive: true,
    });
  }
}
