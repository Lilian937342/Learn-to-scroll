import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import {
  buildDataBaseUrl,
  ensureDataServiceWorkerReady,
  normalizeDataRelativePath,
} from '@/services/dataServiceWorker';

export const DEFAULT_MAX_ANCESTOR_DEPTH = 2;

export interface IframeRoot {
  directory: Directory;
  path: string;
  /** Optional subject root boundary (e.g. `subjects/my-deck`) that `../` traversal may never escape. */
  subjectRoot?: string;
  /** Maximum number of `../` ancestor directory levels allowed above the card folder (default: 2). */
  maxAncestorDepth?: number;
}

export interface LoadedCardBlobs {
  mode: 'single' | 'flip';
  front: Blob;
  back: Blob | null;
}

interface DiscoveredEntries {
  mode: 'single' | 'flip';
  frontHtml: string;
  backHtml: string | null;
  resolvedDir: string;
}

export interface ConfinedPathOptions {
  maxAncestorDepth?: number;
  boundaryRoot?: string;
}

function inferSubjectRoot(basePath: string, explicitRoot?: string): string {
  if (explicitRoot && explicitRoot.trim()) {
    return normalizeDataRelativePath(explicitRoot);
  }
  const parts = normalizeDataRelativePath(basePath).split('/').filter(Boolean);
  if (parts[0] === 'subjects' && parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts.length > 1 ? parts.slice(0, -1).join('/') : parts.join('/');
}

/**
 * Resolves a relative asset reference from `baseDir`, permitting controlled `../` traversal
 * up to `maxAncestorDepth` ancestor directories while strictly blocking escapes above either
 * the ancestor limit or `boundaryRoot`, as well as absolute or external URL schemes.
 */
export function resolveConfinedPath(
  baseDir: string,
  relativeRef: string,
  options: ConfinedPathOptions = {},
): string | null {
  const cleaned = relativeRef.split('?')[0].split('#')[0].trim();
  if (
    !cleaned ||
    cleaned.startsWith('/') ||
    /^(https?:|data:|javascript:|mailto:|blob:|file:|\/\/)/i.test(cleaned)
  ) {
    return null;
  }

  const normalizedBase = normalizeDataRelativePath(baseDir);
  const baseParts = normalizedBase ? normalizedBase.split('/').filter(Boolean) : [];
  const boundaryParts = options.boundaryRoot
    ? normalizeDataRelativePath(options.boundaryRoot).split('/').filter(Boolean)
    : [];

  const maxAncestors = Math.max(
    0,
    Math.floor(options.maxAncestorDepth ?? DEFAULT_MAX_ANCESTOR_DEPTH),
  );

  // Never allow ascending more than `maxAncestors` levels above `baseDir`,
  // and never allow ascending above `boundaryRoot` (the subject root folder).
  const minDepth = Math.max(boundaryParts.length, Math.max(0, baseParts.length - maxAncestors));

  const relParts = cleaned.replace(/\\/g, '/').split('/').filter(Boolean);
  const stack = [...baseParts];

  for (const part of relParts) {
    if (part === '.') continue;
    if (part === '..') {
      if (stack.length <= minDepth) {
        return null;
      }
      stack.pop();
    } else {
      stack.push(part);
    }
  }

  if (stack.length < minDepth) {
    return null;
  }

  if (boundaryParts.length > 0) {
    for (let i = 0; i < boundaryParts.length; i += 1) {
      if (stack[i] !== boundaryParts[i]) {
        return null;
      }
    }
  }

  return stack.join('/') || null;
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

/**
 * Small helper injected into two-sided (`front.html` / `back.html`) iframes so clicking
 * non-interactive areas inside the iframe notifies the host card to flip smoothly while
 * preserving buttons, links, inputs, audio/video controls, and text selection.
 */
function buildFlipTapScript(side: 'front' | 'back'): string {
  return `<script>
(function(){
  var qsCardId = null;
  var startX = 0, startY = 0, startT = 0;
  var INTERACTIVE = 'button,a,input,textarea,select,label,summary,audio,video,[role="button"],[contenteditable="true"],[data-no-flip]';
  window.addEventListener('message', function(ev) {
    var msg = ev.data;
    if (msg && typeof msg === 'object' && msg.action === 'state' && msg.payload && msg.payload.cardId) {
      qsCardId = msg.payload.cardId;
    }
  });
  document.addEventListener('pointerdown', function(ev) {
    startX = ev.clientX;
    startY = ev.clientY;
    startT = Date.now();
  }, { passive: true });
  document.addEventListener('click', function(ev) {
    if (!qsCardId) return;
    var dx = Math.abs(ev.clientX - startX);
    var dy = Math.abs(ev.clientY - startY);
    if (dx > 10 || dy > 10 || (startT && Date.now() - startT > 500)) return;
    var sel = window.getSelection ? window.getSelection().toString() : '';
    if (sel && sel.trim().length > 0) return;
    var el = ev.target && ev.target.nodeType === 1 ? ev.target : (ev.target && ev.target.parentElement);
    if (el && el.closest && el.closest(INTERACTIVE)) return;
    window.parent.postMessage({ card: qsCardId, action: 'flip', payload: { side: '${side}' } }, '*');
  });
})();
<\\/script>`.replace('<\\/script>', '</script>');
}

function injectFlipScript(html: string, side: 'front' | 'back'): string {
  const snippet = buildFlipTapScript(side);
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, (match) => `${snippet}\n${match}`);
  }
  return `${html}\n${snippet}`;
}

async function readUtf8File(directory: Directory, path: string): Promise<string> {
  const result = await Filesystem.readFile({
    directory,
    path,
    encoding: Encoding.UTF8,
  });
  return result.data instanceof Blob ? await result.data.text() : result.data;
}

async function tryReadUtf8File(directory: Directory, path: string): Promise<string | null> {
  try {
    return await readUtf8File(directory, path);
  } catch {
    return null;
  }
}

async function readCardEntryHtmlsInDir(
  directory: Directory,
  basePath: string,
): Promise<DiscoveredEntries | null> {
  let fileNames: Set<string> | null = null;
  try {
    const listing = await Filesystem.readdir({ directory, path: basePath });
    fileNames = new Set(listing.files.map((entry) => entry.name));
  } catch {
    // Fall back to direct read probes when readdir is unavailable
  }

  const frontCandidates = ['front.html', 'app.html', 'index.html'];

  if (fileNames) {
    const hasBack = fileNames.has('back.html');
    const frontFile = frontCandidates.find((name) => fileNames!.has(name));
    if (!frontFile) return null;

    if (hasBack) {
      const [frontHtml, backHtml] = await Promise.all([
        readUtf8File(directory, `${basePath}/${frontFile}`),
        readUtf8File(directory, `${basePath}/back.html`),
      ]);
      return { mode: 'flip', frontHtml, backHtml, resolvedDir: basePath };
    }

    const frontHtml = await readUtf8File(directory, `${basePath}/${frontFile}`);
    return { mode: 'single', frontHtml, backHtml: null, resolvedDir: basePath };
  }

  // Fallback direct probes in parallel
  const [frontProbe, appProbe, indexProbe, backProbe] = await Promise.all([
    tryReadUtf8File(directory, `${basePath}/front.html`),
    tryReadUtf8File(directory, `${basePath}/app.html`),
    tryReadUtf8File(directory, `${basePath}/index.html`),
    tryReadUtf8File(directory, `${basePath}/back.html`),
  ]);

  const frontHtml = frontProbe ?? appProbe ?? indexProbe;
  if (frontHtml === null) return null;

  if (backProbe !== null) {
    return { mode: 'flip', frontHtml, backHtml: backProbe, resolvedDir: basePath };
  }

  return { mode: 'single', frontHtml, backHtml: null, resolvedDir: basePath };
}

async function readCardEntryHtmls(
  directory: Directory,
  basePath: string,
  subjectRoot: string,
): Promise<DiscoveredEntries> {
  const direct = await readCardEntryHtmlsInDir(directory, basePath);
  if (direct) return direct;

  // Fallback for decks storing card apps under `<subjectRoot>/models/<modelName>`
  // when the algorithm returned `<modelName>` instead of `models/<modelName>`.
  if (subjectRoot && basePath.startsWith(`${subjectRoot}/`)) {
    const relativeSubpath = basePath.slice(subjectRoot.length + 1);
    if (relativeSubpath && !relativeSubpath.startsWith('models/')) {
      const modelsCandidate = `${subjectRoot}/models/${relativeSubpath}`;
      const fromModels = await readCardEntryHtmlsInDir(directory, modelsCandidate);
      if (fromModels) return fromModels;
    }
  }

  throw new Error(`No front.html, app.html, or index.html found in "${basePath}".`);
}

interface ExtractedRef {
  fullMatch: string;
  path: string;
  extraAttrs?: string;
}

function extractLocalRefs(
  html: string,
  basePath: string,
  regex: RegExp,
  hrefGroupIndex: number,
  pathOptions: ConfinedPathOptions,
): ExtractedRef[] {
  const items: ExtractedRef[] = [];
  for (const match of html.matchAll(regex)) {
    const ref = match[hrefGroupIndex];
    if (!ref) continue;
    const resolved = resolveConfinedPath(basePath, ref, pathOptions);
    if (!resolved) continue;
    items.push({
      fullMatch: match[0],
      path: resolved,
      extraAttrs: match[1] && match[3] ? `${match[1]} ${match[3]}` : match[1] ?? '',
    });
  }
  return items;
}

function collectRefs(
  html: string,
  basePath: string,
  pathOptions: ConfinedPathOptions,
): {
  styleRefs: ExtractedRef[];
  scriptRefs: ExtractedRef[];
} {
  const styleRefs = [
    ...extractLocalRefs(
      html,
      basePath,
      /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/gi,
      1,
      pathOptions,
    ),
    ...extractLocalRefs(
      html,
      basePath,
      /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
      1,
      pathOptions,
    ),
  ];

  const scriptRefs = extractLocalRefs(
    html,
    basePath,
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    2,
    pathOptions,
  );

  return { styleRefs, scriptRefs };
}

const BASE_STYLES = `
html {
  overflow: hidden;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}
`;

function applyInlinedAssets(
  rawHtml: string,
  baseUrl: string,
  styleRefs: ExtractedRef[],
  scriptRefs: ExtractedRef[],
  textByPath: Map<string, string | null>,
  options: { flipSide?: 'front' | 'back'; lockScroll?: boolean } = {},
): Blob {
  let html = injectBaseTag(rawHtml, baseUrl);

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
      const safeJs = js.replace(/<\/script>/gi, '<\\/script>');
      html = html.replace(script.fullMatch, () => `${openTag}\n${safeJs}\n</script>`);
    }
  }

  if (options.flipSide) {
    html = injectFlipScript(html, options.flipSide);
  }
  if (options.lockScroll !== false) {
    if (/<\/html>/i.test(html)) {
      html = html.replace(/<\/html>/i, (match) => `<style>${BASE_STYLES}</style>${match}`);
    } else {
      html = `${html}<style>${BASE_STYLES}</style>`;
    }
  }
  return new Blob([html], { type: 'text/html;charset=utf-8' });
}

/**
 * Resolves the `<base href>` URL used by card iframes to load media assets (images, audio,
 * fonts, or script-fetched files) without scanning HTML/JS source code.
 * - Native mobile: Capacitor's local file bridge (`Capacitor.convertFileSrc`).
 * - Browser web: `/sw-data.js` Service Worker reading directly from Capacitor's IndexedDB (`Directory.Data`).
 */
export async function resolveIframeBaseUrl(root: IframeRoot): Promise<string> {
  const basePath = normalizeDataRelativePath(root.path);
  const subjectRoot = inferSubjectRoot(basePath, root.subjectRoot);
  const mediaPath = subjectRoot ? `${subjectRoot}/media` : 'media';

  if (Capacitor.isNativePlatform()) {
    const uri = await Filesystem.getUri({
      directory: root.directory,
      path: mediaPath,
    });
    return ensureTrailingSlash(Capacitor.convertFileSrc(uri.uri));
  }

  await ensureDataServiceWorkerReady();
  return buildDataBaseUrl(mediaPath, true);
}

/**
 * Loads either a single-sided card (`app.html` / `index.html` / `front.html`) or a two-sided
 * flippable card (`front.html` + `back.html`), reading shared local CSS and JS in parallel
 * once (supporting bounded `../` relative paths up to `maxAncestorDepth` within the subject
 * root) and injecting `<base href="...">` pointing to the subject's media folder.
 */
export async function generateCardBlobs(root: IframeRoot): Promise<LoadedCardBlobs> {
  const basePath = normalizeDataRelativePath(root.path);
  if (!basePath) {
    throw new Error('Cannot generate iframe blob: empty webapp path.');
  }

  const subjectRoot = inferSubjectRoot(basePath, root.subjectRoot);
  const pathOptions: ConfinedPathOptions = {
    maxAncestorDepth: root.maxAncestorDepth ?? DEFAULT_MAX_ANCESTOR_DEPTH,
    boundaryRoot: subjectRoot,
  };

  const [baseUrl, entries] = await Promise.all([
    resolveIframeBaseUrl(root),
    readCardEntryHtmls(root.directory, basePath, subjectRoot),
  ]);

  const effectiveDir = entries.resolvedDir;
  const frontRefs = collectRefs(entries.frontHtml, effectiveDir, pathOptions);
  const backRefs = entries.backHtml
    ? collectRefs(entries.backHtml, effectiveDir, pathOptions)
    : null;

  const uniqueTextPaths = Array.from(
    new Set([
      ...frontRefs.styleRefs.map((s) => s.path),
      ...frontRefs.scriptRefs.map((s) => s.path),
      ...(backRefs ? backRefs.styleRefs.map((s) => s.path) : []),
      ...(backRefs ? backRefs.scriptRefs.map((s) => s.path) : []),
    ]),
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

  const isFlip = entries.mode === 'flip' && entries.backHtml !== null && backRefs !== null;
  const front = applyInlinedAssets(
    entries.frontHtml,
    baseUrl,
    frontRefs.styleRefs,
    frontRefs.scriptRefs,
    textByPath,
    { flipSide: isFlip ? 'front' : undefined, lockScroll: true },
  );

  const back =
    isFlip && entries.backHtml && backRefs
      ? applyInlinedAssets(
          entries.backHtml,
          baseUrl,
          backRefs.styleRefs,
          backRefs.scriptRefs,
          textByPath,
          { flipSide: 'back', lockScroll: true },
        )
      : null;

  return {
    mode: isFlip ? 'flip' : 'single',
    front,
    back,
  };
}

const WEBAPP_ENTRY_CANDIDATES = ['index.html', 'app.html', 'front.html'] as const;

async function readWebappEntryHtml(
  directory: Directory,
  basePath: string,
): Promise<string | null> {
  try {
    const listing = await Filesystem.readdir({ directory, path: basePath });
    const names = new Set(listing.files.map((entry) => entry.name));
    const entryName = WEBAPP_ENTRY_CANDIDATES.find((candidate) => names.has(candidate));
    if (!entryName) return null;
    return await readUtf8File(directory, `${basePath}/${entryName}`);
  } catch {
    for (const candidate of WEBAPP_ENTRY_CANDIDATES) {
      const content = await tryReadUtf8File(directory, `${basePath}/${candidate}`);
      if (content !== null) return content;
    }
    return null;
  }
}

/**
 * Checks whether a deck root contains a `/settings` webapp (`index.html`, `app.html`, or `front.html`).
 */
export async function hasDeckSettingsApp(
  subjectRoot: string,
  directory: Directory = Directory.Data,
): Promise<boolean> {
  const cleanRoot = normalizeDataRelativePath(subjectRoot);
  if (!cleanRoot) return false;

  const settingsDir = `${cleanRoot}/settings`;
  try {
    const listing = await Filesystem.readdir({ directory, path: settingsDir });
    const names = new Set(listing.files.map((entry) => entry.name));
    return WEBAPP_ENTRY_CANDIDATES.some((candidate) => names.has(candidate));
  } catch {
    for (const candidate of WEBAPP_ENTRY_CANDIDATES) {
      const found = await tryReadUtf8File(directory, `${settingsDir}/${candidate}`);
      if (found !== null) return true;
    }
    return false;
  }
}

/**
 * Generates an inlined HTML `Blob` for a standalone deck webapp (such as `/settings`),
 * preserving natural document scrolling and exposing `<base href>` to the subject's media folder.
 */
export async function generateWebappBlob(root: IframeRoot): Promise<Blob> {
  const basePath = normalizeDataRelativePath(root.path);
  if (!basePath) {
    throw new Error('Cannot generate webapp iframe blob: empty path.');
  }

  const subjectRoot = inferSubjectRoot(basePath, root.subjectRoot);
  const pathOptions: ConfinedPathOptions = {
    maxAncestorDepth: root.maxAncestorDepth ?? DEFAULT_MAX_ANCESTOR_DEPTH,
    boundaryRoot: subjectRoot,
  };

  const [baseUrl, rawHtml] = await Promise.all([
    resolveIframeBaseUrl(root),
    readWebappEntryHtml(root.directory, basePath),
  ]);

  if (rawHtml === null) {
    throw new Error(`No index.html, app.html, or front.html found in "${basePath}".`);
  }

  const refs = collectRefs(rawHtml, basePath, pathOptions);
  const uniqueTextPaths = Array.from(
    new Set([...refs.styleRefs.map((s) => s.path), ...refs.scriptRefs.map((s) => s.path)]),
  );

  const textEntries = await Promise.all(
    uniqueTextPaths.map(async (path) => {
      try {
        const content = await readUtf8File(root.directory, path);
        return [path, content] as const;
      } catch (error) {
        console.warn(`[iframeLoader] Failed to inline webapp asset "${path}":`, error);
        return [path, null] as const;
      }
    }),
  );

  const textByPath = new Map<string, string | null>(textEntries);
  return applyInlinedAssets(rawHtml, baseUrl, refs.styleRefs, refs.scriptRefs, textByPath, {
    lockScroll: false,
  });
}

/**
 * Backwards-compatible helper returning the primary/front HTML `Blob`.
 */
export async function generateBlob(root: IframeRoot): Promise<Blob> {
  const result = await generateCardBlobs(root);
  return result.front;
}