import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import {Capacitor} from "@capacitor/core";

export interface IframeRoot {
  directory: Directory;
  path: string;
}

const MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  woff: 'font/woff',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
};

function normalizeDirPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('/');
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
      // Never allow escaping above baseDir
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

function guessMimeType(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

async function readUtf8File(directory: Directory, path: string): Promise<string> {
  const result = await Filesystem.readFile({
    directory,
    path,
    encoding: Encoding.UTF8,
  });
  return result.data instanceof Blob ? await result.data.text() : result.data;
}

async function readBinaryDataUrl(directory: Directory, path: string): Promise<string> {
  const result = await Filesystem.readFile({ directory, path });
  const mime = guessMimeType(path);

  if (result.data instanceof Blob) {
    const buffer = await result.data.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return `data:${mime};base64,${btoa(binary)}`;
  }

  const cleaned = result.data.includes(',')
    ? result.data.slice(result.data.indexOf(',') + 1)
    : result.data;
  return `data:${mime};base64,${cleaned}`;
}

async function readEntryHtml(directory: Directory, basePath: string): Promise<string> {
  const candidates = ['app.html', 'index.html'];

  try {
    const listing = await Filesystem.readdir({ directory, path: basePath });
    const fileNames = new Set(listing.files.map((entry) => entry.name));
    const preferred = candidates.find((name) => fileNames.has(name));
    if (preferred) {
      return readUtf8File(directory, `${basePath}/${preferred}`);
    }
  } catch {
    // Fall back to direct read attempts when readdir isn't supported or folder check differs.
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
 * Loads a local multi-file webapp (`app.html` or `index.html` plus local CSS, JS, and images)
 * from Capacitor Filesystem in parallel (`Promise.all`) and bundles it into an HTML `Blob`
 * safe to mount in a sandboxed iframe without hitting Capacitor's `frame-ancestors 'none'` CSP.
 */
export async function generateBlob(root: IframeRoot): Promise<Blob> {
  const basePath = normalizeDirPath(root.path);
  console.log("IFRAM BASE", basePath)
  const baseUrlPath = basePath.split("/").slice(0, -1).join("/") + "/media"
  const uri = await Filesystem.getUri({
    directory: root.directory,
    path: baseUrlPath
  })
  let baseUrl = Capacitor.convertFileSrc(uri.uri)
  if(!Capacitor.isNativePlatform()) {
    baseUrl = "http://192.168.0.45:3005/__data__/" + baseUrlPath
  }
  console.log("IFRAM BASE URL", baseUrl)

  if (!basePath) {
    throw new Error('Cannot generate iframe blob: empty webapp path.');
  }

  let html = await readEntryHtml(root.directory, basePath);
  html = html.replace(/<base\b[^>]*>/i, `<base href="${baseUrl}">`);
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

  const imgMatches = Array.from(
    html.matchAll(/(<img\b[^>]*\bsrc=["'])([^"']+)(["'][^>]*>)/gi),
  )
    .map((match) => ({
      fullMatch: match[0],
      prefix: match[1],
      suffix: match[3],
      path: resolveConfinedPath(basePath, match[2]),
    }))
    .filter(
      (item): item is { fullMatch: string; prefix: string; suffix: string; path: string } =>
        item.path !== null,
    );

  // Deduplicate file reads and execute them in parallel with Promise.all
  const uniqueTextPaths = Array.from(
    new Set([...styleRefs.map((s) => s.path), ...scriptRefs.map((s) => s.path)]),
  );
  const uniqueImgPaths = Array.from(new Set(imgMatches.map((i) => i.path)));

  const [textEntries, /*imgEntries*/] = await Promise.all([
    Promise.all(
      uniqueTextPaths.map(async (path) => {
        try {
          const content = await readUtf8File(root.directory, path);
          return [path, content] as const;
        } catch (error) {
          console.warn(`[iframeLoader] Failed to inline text asset "${path}":`, error);
          return [path, null] as const;
        }
      }),
    ),
    // Promise.all(
    //   uniqueImgPaths.map(async (path) => {
    //     try {
    //       const dataUrl = await readBinaryDataUrl(root.directory, path);
    //       return [path, dataUrl] as const;
    //     } catch (error) {
    //       console.warn(`[iframeLoader] Failed to inline image asset "${path}":`, error);
    //       return [path, null] as const;
    //     }
    //   }),
    // ),
  ]);

  const textByPath = new Map<string, string | null>(textEntries);
  // const imgByPath = new Map<string, string | null>(imgEntries);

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

  // for (const img of imgMatches) {
  //   const dataUrl = imgByPath.get(img.path);
  //   if (typeof dataUrl === 'string') {
  //     // html = html.replace(img.fullMatch, () => `${img.prefix}${dataUrl}${img.suffix}`);
  //   }
  // }
  html = html.replace("<head>", `<head>
    <style>
       :root {
        --background: blue;
       }
    
    
</style>


`);
  return new Blob([html], { type: 'text/html;charset=utf-8' });
}