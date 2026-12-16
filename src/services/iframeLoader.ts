import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import {
  buildDataBaseUrl,
  ensureDataServiceWorkerReady,
  normalizeDataRelativePath,
} from '@/services/dataServiceWorker';
import {
  getSharedStylesheetCss,
  SHARED_STYLE_ELEMENT_ID,
} from '@/services/themeStylesheet';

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

function splitRefSuffix(rawRef: string): string {
  const trimmed = rawRef.trim();
  const qIdx = trimmed.indexOf('?');
  const hIdx = trimmed.indexOf('#');
  if (qIdx === -1 && hIdx === -1) return '';
  if (qIdx === -1) return trimmed.slice(hIdx);
  if (hIdx === -1) return trimmed.slice(qIdx);
  return trimmed.slice(Math.min(qIdx, hIdx));
}

function sanitizeInlineScript(js: string): string {
  return js.replace(/<\/(script)(?=[\s/>])/gi, '<\\/$1');
}

function sanitizeInlineStyle(css: string): string {
  return css.replace(/<\/(style)(?=[\s/>])/gi, '<\\/$1');
}

function serializeHtmlDocument(doc: Document): string {
  let doctype = '<!DOCTYPE html>';
  if (doc.doctype) {
    const { name, publicId, systemId } = doc.doctype;
    const pub = publicId ? ` PUBLIC "${publicId}"` : '';
    const sys = systemId ? `${publicId ? '' : ' SYSTEM'} "${systemId}"` : '';
    doctype = `<!DOCTYPE ${name}${pub}${sys}>`;
  }
  return `${doctype}\n${doc.documentElement.outerHTML}`;
}

function setDocumentBaseHref(doc: Document, baseUrl: string): HTMLElement {
  const href = ensureTrailingSlash(baseUrl);
  const existingBase = doc.head.querySelector('base');
  if (existingBase) {
    existingBase.setAttribute('href', href);
    return existingBase as HTMLElement;
  }

  const baseEl = doc.createElement('base');
  baseEl.setAttribute('href', href);
  doc.head.insertBefore(baseEl, doc.head.firstChild);
  return baseEl;
}

function injectSharedThemeStylesheet(
  doc: Document,
  anchorNode: Node,
  context: 'card' | 'settings',
): void {
  doc.documentElement.setAttribute('data-qs-context', context);

  const existing = doc.getElementById(SHARED_STYLE_ELEMENT_ID);
  const css = sanitizeInlineStyle(getSharedStylesheetCss());
  if (existing) {
    existing.textContent = `\n${css}\n`;
    return;
  }

  const styleEl = doc.createElement('style');
  styleEl.id = SHARED_STYLE_ELEMENT_ID;
  styleEl.textContent = `\n${css}\n`;
  if (anchorNode.nextSibling) {
    doc.head.insertBefore(styleEl, anchorNode.nextSibling);
  } else {
    doc.head.appendChild(styleEl);
  }
}

function buildSharedThemeSyncScriptCode(): string {
  return `(function(){
  var STYLE_ID = '${SHARED_STYLE_ELEMENT_ID}';
  window.addEventListener('message', function(ev) {
    var msg = ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.action !== 'stylesheet' && msg.event !== 'stylesheet') return;
    var css = msg.payload && typeof msg.payload.css === 'string' ? msg.payload.css : null;
    if (css === null) return;
    var el = document.getElementById(STYLE_ID);
    if (!el) {
      el = document.createElement('style');
      el.id = STYLE_ID;
      var base = document.head.querySelector('base');
      if (base && base.nextSibling) {
        document.head.insertBefore(el, base.nextSibling);
      } else {
        document.head.insertBefore(el, document.head.firstChild);
      }
    }
    el.textContent = css;
  });
})();`;
}

/**
 * Small helper injected into two-sided (`front.html` / `back.html`) iframes so clicking
 * non-interactive areas inside the iframe notifies the host card to flip smoothly while
 * preserving buttons, links, inputs, audio/video controls, and text selection.
 */
function buildFlipTapScriptCode(side: 'front' | 'back'): string {
  return `(function(){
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
})();`;
}

/**
 * Lightweight fallback injected into card iframes so touch drags started via `dragStart`
 * continue smoothly on mobile browsers/WebViews that keep implicit touch pointer capture
 * inside the iframe. Desktop mouse drags are tracked directly on the host window.
 */
function buildTouchDragRelayScriptCode(): string {
  return `(function(){
  var qsCardId = null;
  var lastDown = null;
  var activeTrack = null;
  window.addEventListener('message', function(ev) {
    var msg = ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.action === 'state' && msg.payload && msg.payload.cardId) {
      qsCardId = msg.payload.cardId;
      return;
    }
    if (msg.action === 'dragTrack' && msg.payload) {
      if (!msg.payload.active) {
        activeTrack = null;
        return;
      }
      var targetId = typeof msg.payload.pointerId === 'number' ? msg.payload.pointerId : (lastDown ? lastDown.id : null);
      if (lastDown && lastDown.ended && (targetId === null || lastDown.id === targetId)) {
        window.parent.postMessage({ card: msg.payload.cardId || qsCardId, action: 'dragEnd', payload: { cancelled: false, pointerId: targetId } }, '*');
        return;
      }
      activeTrack = {
        cardId: msg.payload.cardId || qsCardId,
        pointerId: targetId,
        startSx: lastDown && (targetId === null || lastDown.id === targetId) ? lastDown.sx : null,
        startSy: lastDown && (targetId === null || lastDown.id === targetId) ? lastDown.sy : null
      };
    }
  });
  document.addEventListener('pointerdown', function(ev) {
    lastDown = { id: ev.pointerId, sx: ev.screenX, sy: ev.screenY, ended: false };
  }, { passive: true, capture: true });
  window.addEventListener('pointermove', function(ev) {
    if (!activeTrack) return;
    if (activeTrack.pointerId !== null && ev.pointerId !== activeTrack.pointerId) return;
    if (activeTrack.startSx === null) {
      activeTrack.startSx = ev.screenX;
      activeTrack.startSy = ev.screenY;
    }
    window.parent.postMessage({
      card: activeTrack.cardId || qsCardId,
      action: 'dragMove',
      payload: {
        dx: ev.screenX - activeTrack.startSx,
        dy: ev.screenY - activeTrack.startSy,
        pointerId: ev.pointerId
      }
    }, '*');
  }, { passive: true, capture: true });
  function finishRelay(ev, cancelled) {
    if (lastDown && lastDown.id === ev.pointerId) {
      lastDown.ended = true;
    }
    if (!activeTrack) return;
    if (activeTrack.pointerId !== null && ev.pointerId !== activeTrack.pointerId) return;
    var cardId = activeTrack.cardId || qsCardId;
    activeTrack = null;
    window.parent.postMessage({
      card: cardId,
      action: 'dragEnd',
      payload: { cancelled: cancelled, pointerId: ev.pointerId }
    }, '*');
  }
  window.addEventListener('pointerup', function(ev) { finishRelay(ev, false); }, { capture: true });
  window.addEventListener('pointercancel', function(ev) { finishRelay(ev, true); }, { capture: true });
})();`;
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

async function fileExistsInDir(directory: Directory, path: string): Promise<boolean> {
  try {
    const info = await Filesystem.stat({ directory, path });
    return info.type === 'file';
  } catch {
    return false;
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

interface ParsedAssetRefs {
  doc: Document;
  styleNodes: Array<{ el: HTMLLinkElement; path: string }>;
  scriptNodes: Array<{ el: HTMLScriptElement; path: string; suffix: string }>;
}

function parseHtmlAndCollectRefs(
  rawHtml: string,
  basePath: string,
  pathOptions: ConfinedPathOptions,
): ParsedAssetRefs {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');

  const styleNodes: Array<{ el: HTMLLinkElement; path: string }> = [];
  for (const link of Array.from(doc.querySelectorAll('link[href]'))) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
    if (!rel.includes('stylesheet')) continue;
    const href = link.getAttribute('href');
    if (!href) continue;
    const resolved = resolveConfinedPath(basePath, href, pathOptions);
    if (!resolved) continue;
    styleNodes.push({ el: link as HTMLLinkElement, path: resolved });
  }

  const scriptNodes: Array<{ el: HTMLScriptElement; path: string; suffix: string }> = [];
  for (const script of Array.from(doc.querySelectorAll('script[src]'))) {
    const src = script.getAttribute('src');
    if (!src) continue;
    const resolved = resolveConfinedPath(basePath, src, pathOptions);
    if (!resolved) continue;
    scriptNodes.push({
      el: script as HTMLScriptElement,
      path: resolved,
      suffix: splitRefSuffix(src),
    });
  }

  return { doc, styleNodes, scriptNodes };
}

const BASE_STYLES = `
html {
  overflow: hidden;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}
`;

function assembleDocumentBlob(
  parsed: ParsedAssetRefs,
  baseUrl: string,
  textByPath: Map<string, string | null>,
  existingScriptsByPath: Map<string, boolean>,
  options: {
    flipSide?: 'front' | 'back';
    lockScroll?: boolean;
    useSwScriptUrls?: boolean;
    context?: 'card' | 'settings';
  } = {},
): Blob {
  const { doc, styleNodes, scriptNodes } = parsed;

  const baseEl = setDocumentBaseHref(doc, baseUrl);
  injectSharedThemeStylesheet(doc, baseEl, options.context ?? (options.lockScroll === false ? 'settings' : 'card'));

  for (const { el, path } of styleNodes) {
    const css = textByPath.get(path);
    if (typeof css === 'string') {
      const styleEl = doc.createElement('style');
      const media = el.getAttribute('media');
      if (media) {
        styleEl.setAttribute('media', media);
      }
      styleEl.textContent = `\n${sanitizeInlineStyle(css)}\n`;
      el.replaceWith(styleEl);
    }
  }

  for (const { el, path, suffix } of scriptNodes) {
    if (options.useSwScriptUrls) {
      if (existingScriptsByPath.get(path)) {
        el.setAttribute('src', `${buildDataBaseUrl(path, false)}${suffix}`);
      }
      continue;
    }

    const js = textByPath.get(path);
    if (typeof js === 'string') {
      const inlineScript = doc.createElement('script');
      const typeAttr = el.getAttribute('type');
      if (typeAttr) {
        inlineScript.setAttribute('type', typeAttr);
      }
      if (el.hasAttribute('nomodule')) {
        inlineScript.setAttribute('nomodule', '');
      }
      inlineScript.textContent = `\n${sanitizeInlineScript(js)}\n`;
      el.replaceWith(inlineScript);
    }
  }

  const themeSyncScript = doc.createElement('script');
  themeSyncScript.textContent = `\n${buildSharedThemeSyncScriptCode()}\n`;
  doc.body.appendChild(themeSyncScript);

  if (options.flipSide) {
    const flipScript = doc.createElement('script');
    flipScript.textContent = `\n${buildFlipTapScriptCode(options.flipSide)}\n`;
    doc.body.appendChild(flipScript);
  }

  if (options.lockScroll !== false) {
    const dragRelayScript = doc.createElement('script');
    dragRelayScript.textContent = `\n${buildTouchDragRelayScriptCode()}\n`;
    doc.body.appendChild(dragRelayScript);

    const lockStyle = doc.createElement('style');
    lockStyle.textContent = BASE_STYLES;
    doc.body.appendChild(lockStyle);
  }

  return new Blob([serializeHtmlDocument(doc)], { type: 'text/html;charset=utf-8' });
}

interface ResolvedBaseInfo {
  baseUrl: string;
  useSwScriptUrls: boolean;
}

async function resolveIframeBaseInfo(root: IframeRoot): Promise<ResolvedBaseInfo> {
  const basePath = normalizeDataRelativePath(root.path);
  const subjectRoot = inferSubjectRoot(basePath, root.subjectRoot);
  const mediaPath = subjectRoot ? `${subjectRoot}/media` : 'media';

  if (Capacitor.isNativePlatform()) {
    const uri = await Filesystem.getUri({
      directory: root.directory,
      path: mediaPath,
    });
    return {
      baseUrl: ensureTrailingSlash(Capacitor.convertFileSrc(uri.uri)),
      useSwScriptUrls: false,
    };
  }

  const swActive = await ensureDataServiceWorkerReady();
  return {
    baseUrl: buildDataBaseUrl(mediaPath, true),
    useSwScriptUrls: swActive && typeof caches !== 'undefined',
  };
}

/**
 * Resolves the `<base href>` URL used by card iframes to load media assets (images, audio,
 * fonts, or script-fetched files) without scanning HTML/JS source code.
 * - Native mobile: Capacitor's local file bridge (`Capacitor.convertFileSrc`).
 * - Browser web: `/sw-data.js` Service Worker reading directly from Capacitor's IndexedDB (`Directory.Data`).
 */
export async function resolveIframeBaseUrl(root: IframeRoot): Promise<string> {
  const info = await resolveIframeBaseInfo(root);
  return info.baseUrl;
}

async function loadDocumentAssets(
  directory: Directory,
  parsedDocs: ParsedAssetRefs[],
  useSwScriptUrls: boolean,
): Promise<{
  textByPath: Map<string, string | null>;
  existingScriptsByPath: Map<string, boolean>;
}> {
  const uniqueStylePaths = new Set<string>();
  const uniqueScriptPaths = new Set<string>();

  for (const parsed of parsedDocs) {
    for (const s of parsed.styleNodes) uniqueStylePaths.add(s.path);
    for (const s of parsed.scriptNodes) uniqueScriptPaths.add(s.path);
  }

  const pathsToRead = useSwScriptUrls
    ? Array.from(uniqueStylePaths)
    : Array.from(new Set([...uniqueStylePaths, ...uniqueScriptPaths]));

  const [textEntries, scriptExistenceEntries] = await Promise.all([
    Promise.all(
      pathsToRead.map(async (path) => {
        try {
          const content = await readUtf8File(directory, path);
          return [path, content] as const;
        } catch (error) {
          console.warn(`[iframeLoader] Failed to inline text asset "${path}":`, error);
          return [path, null] as const;
        }
      }),
    ),
    useSwScriptUrls
      ? Promise.all(
          Array.from(uniqueScriptPaths).map(async (path) => {
            const exists = await fileExistsInDir(directory, path);
            return [path, exists] as const;
          }),
        )
      : Promise.resolve([] as Array<readonly [string, boolean]>),
  ]);

  return {
    textByPath: new Map<string, string | null>(textEntries),
    existingScriptsByPath: new Map<string, boolean>(scriptExistenceEntries),
  };
}

/**
 * Loads either a single-sided card (`app.html` / `index.html` / `front.html`) or a two-sided
 * flippable card (`front.html` + `back.html`), resolving local CSS and JS (supporting bounded
 * `../` relative paths up to `maxAncestorDepth` within the subject root) and injecting
 * `<base href="...">` pointing to the subject's media folder.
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

  const [baseInfo, entries] = await Promise.all([
    resolveIframeBaseInfo(root),
    readCardEntryHtmls(root.directory, basePath, subjectRoot),
  ]);

  const effectiveDir = entries.resolvedDir;
  const frontParsed = parseHtmlAndCollectRefs(entries.frontHtml, effectiveDir, pathOptions);
  const backParsed = entries.backHtml
    ? parseHtmlAndCollectRefs(entries.backHtml, effectiveDir, pathOptions)
    : null;

  const { textByPath, existingScriptsByPath } = await loadDocumentAssets(
    root.directory,
    backParsed ? [frontParsed, backParsed] : [frontParsed],
    baseInfo.useSwScriptUrls,
  );

  const isFlip = entries.mode === 'flip' && backParsed !== null;
  const front = assembleDocumentBlob(
    frontParsed,
    baseInfo.baseUrl,
    textByPath,
    existingScriptsByPath,
    {
      flipSide: isFlip ? 'front' : undefined,
      lockScroll: true,
      useSwScriptUrls: baseInfo.useSwScriptUrls,
    },
  );

  const back =
    isFlip && backParsed
      ? assembleDocumentBlob(
          backParsed,
          baseInfo.baseUrl,
          textByPath,
          existingScriptsByPath,
          {
            flipSide: 'back',
            lockScroll: true,
            useSwScriptUrls: baseInfo.useSwScriptUrls,
          },
        )
      : null;

  return {
    mode: isFlip ? 'flip' : 'single',
    front,
    back,
  };
}

const WEBAPP_ENTRY_CANDIDATES = ['index.html', 'app.html', 'front.html'] as const;
const SETTINGS_DIR_CANDIDATES = ['settings', 'dashboard'] as const;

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

async function dirHasWebappEntry(directory: Directory, dirPath: string): Promise<boolean> {
  try {
    const listing = await Filesystem.readdir({ directory, path: dirPath });
    const names = new Set(listing.files.map((entry) => entry.name));
    return WEBAPP_ENTRY_CANDIDATES.some((candidate) => names.has(candidate));
  } catch {
    for (const candidate of WEBAPP_ENTRY_CANDIDATES) {
      const found = await tryReadUtf8File(directory, `${dirPath}/${candidate}`);
      if (found !== null) return true;
    }
    return false;
  }
}

/**
 * Resolves the deck's settings/dashboard webapp folder (`<root>/settings` or `<root>/dashboard`),
 * returning the full relative directory path if an entry HTML exists, or `null`.
 */
export async function resolveDeckSettingsDir(
  subjectRoot: string,
  directory: Directory = Directory.Data,
): Promise<string | null> {
  const cleanRoot = normalizeDataRelativePath(subjectRoot);
  if (!cleanRoot) return null;

  for (const folder of SETTINGS_DIR_CANDIDATES) {
    const candidateDir = `${cleanRoot}/${folder}`;
    if (await dirHasWebappEntry(directory, candidateDir)) {
      return candidateDir;
    }
  }
  return null;
}

/**
 * Checks whether a deck root contains a `/settings` or `/dashboard` webapp (`index.html`, `app.html`, or `front.html`).
 */
export async function hasDeckSettingsApp(
  subjectRoot: string,
  directory: Directory = Directory.Data,
): Promise<boolean> {
  return (await resolveDeckSettingsDir(subjectRoot, directory)) !== null;
}

/**
 * Generates an assembled HTML `Blob` for a standalone deck webapp (such as `/settings`),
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

  const [baseInfo, rawHtml] = await Promise.all([
    resolveIframeBaseInfo(root),
    readWebappEntryHtml(root.directory, basePath),
  ]);

  if (rawHtml === null) {
    throw new Error(`No index.html, app.html, or front.html found in "${basePath}".`);
  }

  const parsed = parseHtmlAndCollectRefs(rawHtml, basePath, pathOptions);
  const { textByPath, existingScriptsByPath } = await loadDocumentAssets(
    root.directory,
    [parsed],
    baseInfo.useSwScriptUrls,
  );

  return assembleDocumentBlob(parsed, baseInfo.baseUrl, textByPath, existingScriptsByPath, {
    lockScroll: false,
    useSwScriptUrls: baseInfo.useSwScriptUrls,
  });
}

/**
 * Backwards-compatible helper returning the primary/front HTML `Blob`.
 */
export async function generateBlob(root: IframeRoot): Promise<Blob> {
  const result = await generateCardBlobs(root);
  return result.front;
}