import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import {
  buildDataBaseUrl,
  ensureDataServiceWorkerReady,
  normalizeDataRelativePath,
} from '@/services/dataServiceWorker';

export interface IframeRoot {
  directory: Directory;
  path: string;
}

/**
 * Resolves a relative asset reference strictly within `baseDir` (blocking path traversal
 * and external/unsafe URL schemes like `javascript:` or `http:`).
 */
function resolveConfinedPath(baseDir: string, relativeRef: string): string | null {
  const cleaned = relativeRef.split('?')[0].split('#')[0].trim();
  if (!cleaned || /^(https?:|data:|javascript:|mailto:|blob:|\/\/)/i.test(cleaned)) {
    return null;
  }

  const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const relParts = cleaned.replace(/\\/g, '/').split('/').filter(Boolean);
  const stack = [...baseParts];

  for (const part of relParts) {
    if (part === '.') continue;
    if (part === '..') {
      if (stack.length <= baseParts.length) return null;
      stack.pop();
    } else {
      stack.push(part);
    }
  }

  const resolved = stack.join('/');
  if (baseDir && resolved !== baseDir && !resolved.startsWith(`${baseDir}/`)) {
    return null;
  }
  return resolved || null;
}

function ensureTrailingSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function injectBaseTag(html: string, baseUrl: string): string {
  const baseTag = `<base href="${escapeHtmlAttr(ensureTrailingSlash(baseUrl))}">`;

  if (/<base\b[^>]*>/i.test(html)) {
    return html.replace(/<base\b[^>]*>/i, () => baseTag);
  }

  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, (match) => `${match}\n    ${baseTag}`);
  }

  return `${baseTag}\n${html}`;
}

async function readUtf8File(directory: Directory, path: string): Promise<string> {
  const result = await Filesystem.readFile({
    directory,
    path,
    encoding: Encoding.UTF8,
  });
  return result.data instanceof Blob ? await result.data.text() : result.data;
}

async function readEntryHtml(directory: Directory, basePath: string): Promise<string> {
  const candidates = ['app.html', 'index.html', "front.html"];

  try {
    const listing = await Filesystem.readdir({ directory, path: basePath });
    console.log("Listing", listing)
    const fileNames = new Set(listing.files.map((entry) => entry.name));
    const preferred = candidates.find((name) => fileNames.has(name));
    if (preferred) {
      return readUtf8File(directory, `${basePath}/${preferred}`);
    }
  } catch {
    console.log("Failed to read directory", basePath)

    // Fall back to direct read attempts when readdir isn't supported
  }

  for (const filename of candidates) {
    try {
      return await readUtf8File(directory, `${basePath}/${filename}`);
    } catch {
      // Try next entry filename
    }
  }

  throw new Error(`No app.html or index.html found in "${basePath}".`);
}

function extractLocalRefs(
  html: string,
  basePath: string,
  regex: RegExp,
  hrefGroupIndex: number,
): Array<{ fullMatch: string; path: string; extraAttrs?: string }> {
  const items: Array<{ fullMatch: string; path: string; extraAttrs?: string }> = [];
  for (const match of html.matchAll(regex)) {
    const ref = match[hrefGroupIndex];
    if (!ref) continue;
    const resolved = resolveConfinedPath(basePath, ref);
    if (!resolved) continue;
    items.push({
      fullMatch: match[0],
      path: resolved,
      extraAttrs: match[1] && match[3] ? `${match[1]} ${match[3]}` : match[1] ?? '',
    });
  }
  return items;
}

/**
 * Resolves the `<base href>` URL used by card iframes to load media assets (images, audio,
 * fonts, or script-fetched files) without scanning HTML/JS source code.
 * - Native mobile: Capacitor's local file bridge (`Capacitor.convertFileSrc`).
 * - Browser web: `/sw-data.js` Service Worker reading directly from Capacitor's IndexedDB (`Directory.Data`).
 */
export async function resolveIframeBaseUrl(root: IframeRoot): Promise<string> {
  const basePath = normalizeDataRelativePath(root.path);
  // const parentDir = basePath.split('/').slice(0, -1).join('/');
  const parentDir = root.path.match(/subjects\/([A-Za-z0-9_-]+)/gi);
  console.log(root.path, parentDir)
  if(!parentDir) {
    throw new Error(`Cannot resolve iframe base URL: invalid webapp path "${root.path}".`);
  }
  const mediaPath = parentDir ? `${parentDir}/media` : 'media';

  if (Capacitor.isNativePlatform()) {
    const uri = await Filesystem.getUri({
      directory: root.directory,
      path: mediaPath,
    });
    console.log("Media URI", Capacitor.convertFileSrc(uri.uri))
    return ensureTrailingSlash(Capacitor.convertFileSrc(uri.uri));
  }

  await ensureDataServiceWorkerReady();
  return buildDataBaseUrl(mediaPath, true);
}

/**
 * Loads a local card webapp (`app.html` or `index.html` plus local CSS and JS)
 * from Capacitor Filesystem in parallel (`Promise.all`), injects a `<base href="...">`
 * pointing to the subject's media folder, and returns an HTML `Blob` safe to mount
 * inside a sandboxed iframe.
 */
export async function generateBlob(root: IframeRoot): Promise<Blob> {
  const basePath = normalizeDataRelativePath(root.path);
  if (!basePath) {
    throw new Error('Cannot generate iframe blob: empty webapp path.');
  }

  const [baseUrl, rawHtml] = await Promise.all([
    resolveIframeBaseUrl(root),
    readEntryHtml(root.directory, basePath),
  ]);

  let html = injectBaseTag(rawHtml, baseUrl);

  // Match both attribute orderings for <link rel="stylesheet" href="...">
  const styleRefs = [
    ...extractLocalRefs(
      html,
      basePath,
      /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/gi,
      1,
    ),
    ...extractLocalRefs(
      html,
      basePath,
      /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
      1,
    ),
  ];

  const scriptRefs = extractLocalRefs(
    html,
    basePath,
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    2,
  );

  // Deduplicate CSS/JS reads and load them in parallel
  const uniqueTextPaths = Array.from(
    new Set([...styleRefs.map((s) => s.path), ...scriptRefs.map((s) => s.path)]),
  );

  const textEntries = await Promise.all(
    uniqueTextPaths.map(async (path) => {
      try {
        const content = await readUtf8File(root.directory, path);
        return [path, content] as const;
      } catch (error) {
        console.warn(`[iframeLoader] Failed to inline text asset "${path}":`, error);
        return [path, null] as const;
      }
    }),
  );

  const textByPath = new Map<string, string | null>(textEntries);

  for (const style of styleRefs) {
    const css = textByPath.get(style.path);
    if (typeof css === 'string') {
      html = html.replace(style.fullMatch, () => `<style>\n${css}\n</style>`);
    }
  }

  for (const script of scriptRefs) {
    const js = textByPath.get(script.path);
    if (typeof js === 'string') {
      const isModule = /\btype=["']module["']/i.test(script.extraAttrs ?? '');
      const openTag = isModule ? '<script type="module">' : '<script>';
      // Prevent embedded `</script>` strings inside JS from prematurely closing the tag
      const safeJs = js.replace(/<\/script>/gi, '<\\/script>');
      html = html.replace(script.fullMatch, () => `${openTag}\n${safeJs}\n</script>`);
    }
  }

  return new Blob([html], { type: 'text/html;charset=utf-8' });
}