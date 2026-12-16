/**
 * Quadsort Deck SDK — Interactive Dev Workbench Server (`dev-server.ts`)
 *
 * Starts the deck project's own Vite dev server (preserving full framework HMR:
 * React Fast Refresh, Vue SFC HMR, Svelte HMR, Tailwind CSS live compilation, etc.)
 * wrapped in a 3-tab Quadsort Workbench UI with live iframe rendering, host bridge
 * mocking, editable shared stylesheet, and a side-by-side bridge event console.
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { buildSharedStylesheetCss, DEFAULT_SHARED_THEME_PRESET, SHARED_STYLE_ELEMENT_ID, } from './theme.js';
import { parseDeckMetadataJson } from './metadata.js';
import { discoverAlgorithmEntry, discoverDatabaseFile, discoverMediaDir, discoverModelGroups, discoverModelsDirOptional, discoverSettingsDir, discoverSettingsEntry, IGNORED_DIRS, IGNORED_FILES, isDirectory, isFile, loadProjectViteConfig, loadQuadsortConfig, mergeViteOptions, resolveAndLoadVite, toPosix, } from './project.js';
import { renderWorkbenchHtml } from './dev-ui.js';
import { openDevSqliteSession, } from './dev-sqlite.js';
const EXTERNAL_URL_RE = /^(https?:|data:|javascript:|mailto:|blob:|file:|\/\/)/i;
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.ico': 'image/x-icon',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.oga': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.flac': 'audio/flac',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.txt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.pdf': 'application/pdf',
};
function getMimeType(filePath) {
    return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}
function sanitizeInlineStyle(css) {
    return css.replace(/<\/(style)(?=[\s/>])/gi, '<\\/$1');
}
function buildSharedThemeSyncScriptCode() {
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
function buildFlipTapScriptCode(side) {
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
function buildTouchDragRelayScriptCode() {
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
const CARD_SCROLL_LOCK_CSS = `
html {
  overflow: hidden;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}
`;
function rewriteRelativeScriptAndStyleRefsToRoot(html, htmlFilePath, rootDir) {
    const htmlDir = path.dirname(htmlFilePath);
    const toRootUrl = (rawRef) => {
        const trimmed = rawRef.trim();
        if (!trimmed || trimmed.startsWith('/') || EXTERNAL_URL_RE.test(trimmed)) {
            return rawRef;
        }
        const qIdx = trimmed.indexOf('?');
        const hIdx = trimmed.indexOf('#');
        const cutIdx = qIdx === -1 ? hIdx : hIdx === -1 ? qIdx : Math.min(qIdx, hIdx);
        const cleaned = cutIdx === -1 ? trimmed : trimmed.slice(0, cutIdx);
        const suffix = cutIdx === -1 ? '' : trimmed.slice(cutIdx);
        const resolvedAbs = path.resolve(htmlDir, cleaned);
        const relFromRoot = toPosix(path.relative(rootDir, resolvedAbs));
        if (!relFromRoot || relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
            return rawRef;
        }
        return `/${relFromRoot}${suffix}`;
    };
    let nextHtml = html.replace(/(<script\b[^>]*\bsrc\s*=\s*)(?:"([^"]+)"|'([^']+)')/gi, (_m, prefix, dq, sq) => {
        const quote = dq !== undefined ? '"' : "'";
        const ref = dq ?? sq ?? '';
        return `${prefix}${quote}${toRootUrl(ref)}${quote}`;
    });
    nextHtml = nextHtml.replace(/<link\b[^>]*>/gi, (tagText) => {
        if (!/\brel\s*=\s*(?:"[^"]*\bstylesheet\b[^"]*"|'[^']*\bstylesheet\b[^']*'|stylesheet\b)/i.test(tagText)) {
            return tagText;
        }
        return tagText.replace(/(\bhref\s*=\s*)(?:"([^"]+)"|'([^']+)')/i, (_m, prefix, dq, sq) => {
            const quote = dq !== undefined ? '"' : "'";
            const ref = dq ?? sq ?? '';
            return `${prefix}${quote}${toRootUrl(ref)}${quote}`;
        });
    });
    return nextHtml;
}
function injectQuadsortIframeRuntime(html, options) {
    const { context, side, isFlip, sharedCss } = options;
    // 1. Tag <html> with data-qs-context="card" | "settings"
    let out = html;
    if (/<html\b[^>]*>/i.test(out)) {
        out = out.replace(/<html\b([^>]*)>/i, (full, attrs) => {
            if (/\bdata-qs-context\s*=/i.test(attrs)) {
                return full.replace(/\bdata-qs-context\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `data-qs-context="${context}"`);
            }
            return `<html data-qs-context="${context}"${attrs}>`;
        });
    }
    else {
        out = `<html data-qs-context="${context}">${out}</html>`;
    }
    // 2. Inject <base href="/__quadsort_media__/"> + <style id="quadsort-shared-theme"> at top of <head>
    const headInjection = `\n<base href="/__quadsort_media__/">\n` +
        `<style id="${SHARED_STYLE_ELEMENT_ID}">\n${sanitizeInlineStyle(sharedCss)}\n</style>\n`;
    if (/<head\b[^>]*>/i.test(out)) {
        out = out.replace(/<head\b[^>]*>/i, (match) => `${match}${headInjection}`);
    }
    else {
        out = out.replace(/<html\b[^>]*>/i, (match) => `${match}<head>${headInjection}</head>`);
    }
    // 3. Inject Quadsort runtime helpers before </body>
    const bodySnippets = [
        `<script>\n${buildSharedThemeSyncScriptCode()}\n</script>`,
    ];
    if (context === 'card' && isFlip && side) {
        bodySnippets.push(`<script>\n${buildFlipTapScriptCode(side)}\n</script>`);
    }
    if (context === 'card') {
        bodySnippets.push(`<script>\n${buildTouchDragRelayScriptCode()}\n</script>`);
        bodySnippets.push(`<style>${CARD_SCROLL_LOCK_CSS}</style>`);
    }
    const bodyBlock = `\n${bodySnippets.join('\n')}\n`;
    if (/<\/body>/i.test(out)) {
        out = out.replace(/<\/body>/i, `${bodyBlock}</body>`);
    }
    else {
        out += bodyBlock;
    }
    return out;
}
async function listMediaFiles(mediaDir) {
    const results = [];
    async function walk(current) {
        const entries = await fs.readdir(current, { withFileTypes: true });
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
            if (IGNORED_FILES.has(entry.name) || entry.name === '__MACOSX')
                continue;
            const abs = path.join(current, entry.name);
            if (entry.isDirectory()) {
                await walk(abs);
            }
            else if (entry.isFile()) {
                results.push(toPosix(path.relative(mediaDir, abs)));
            }
        }
    }
    await walk(mediaDir);
    return results;
}
async function scanDevManifest(rootDir, config, sqliteEngine) {
    const warnings = [];
    // Metadata
    let metadata = null;
    let metadataError = null;
    const metadataPath = path.resolve(rootDir, config.metadata ?? 'metadata.json');
    if (await isFile(metadataPath)) {
        const raw = await fs.readFile(metadataPath, 'utf8');
        const parsed = parseDeckMetadataJson(raw);
        if (parsed.valid) {
            metadata = parsed.metadata;
        }
        else {
            metadataError = parsed.errors.join(' ');
        }
    }
    else {
        metadataError = `Missing metadata.json at ${toPosix(path.relative(rootDir, metadataPath))}`;
    }
    // Models
    const models = [];
    const modelsDir = await discoverModelsDirOptional(rootDir, config);
    if (modelsDir) {
        try {
            const groups = await discoverModelGroups(modelsDir);
            for (const group of groups) {
                const frontRel = toPosix(path.relative(rootDir, group.front.absSourcePath));
                const backRel = group.back
                    ? toPosix(path.relative(rootDir, group.back.absSourcePath))
                    : null;
                const flipParam = group.mode === 'flip' ? '&__qs_flip=1' : '';
                models.push({
                    versoPath: group.versoPath,
                    name: group.name,
                    mode: group.mode,
                    frontUrl: `/${frontRel}?__qs_context=card&__qs_side=front${flipParam}`,
                    backUrl: backRel
                        ? `/${backRel}?__qs_context=card&__qs_side=back${flipParam}`
                        : null,
                    frontSource: frontRel,
                    backSource: backRel,
                });
            }
        }
        catch (err) {
            warnings.push(err instanceof Error ? err.message : String(err));
        }
    }
    // Settings / Dashboard
    let settings = null;
    const settingsDir = await discoverSettingsDir(rootDir, config);
    if (settingsDir) {
        const entry = await discoverSettingsEntry(settingsDir);
        if (entry) {
            const rel = toPosix(path.relative(rootDir, entry.absSourcePath));
            settings = {
                url: `/${rel}?__qs_context=settings`,
                source: rel,
            };
        }
    }
    // Media
    let mediaFiles = [];
    const mediaDir = await discoverMediaDir(rootDir, config);
    if (mediaDir) {
        mediaFiles = await listMediaFiles(mediaDir);
    }
    // Algorithm & DB (informational)
    let algorithmSource = null;
    try {
        const algoAbs = await discoverAlgorithmEntry(rootDir, config);
        algorithmSource = toPosix(path.relative(rootDir, algoAbs));
    }
    catch {
        // Optional while prototyping card UIs
    }
    let databaseName = null;
    try {
        const dbAbs = await discoverDatabaseFile(rootDir, config, warnings);
        databaseName = path.basename(dbAbs);
    }
    catch {
        // Optional while prototyping card UIs
    }
    const deckSlug = metadata?.id ||
        (metadata?.name
            ? metadata.name
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '')
            : path.basename(rootDir)) ||
        'dev-deck';
    return {
        rootDir,
        deckSlug,
        metadata,
        metadataError,
        models,
        settings,
        mediaFiles,
        hasAlgorithm: Boolean(algorithmSource),
        algorithmSource,
        algorithmUrl: algorithmSource ? `/${algorithmSource}` : null,
        databaseName,
        sqliteEngine,
        warnings,
    };
}
function readRequestBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}
async function serveMediaFile(mediaDir, req, res, rawSubPath) {
    if (!mediaDir) {
        res.statusCode = 404;
        res.end('No media/ directory found in deck project.');
        return;
    }
    let decoded;
    try {
        decoded = decodeURIComponent(rawSubPath.split('?')[0]);
    }
    catch {
        res.statusCode = 400;
        res.end('Invalid media path');
        return;
    }
    const cleanRel = decoded.replace(/^\/+/, '');
    const resolvedAbs = path.resolve(mediaDir, cleanRel);
    const relCheck = path.relative(mediaDir, resolvedAbs);
    if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
        res.statusCode = 403;
        res.end('Forbidden media path');
        return;
    }
    try {
        const stat = await fs.stat(resolvedAbs);
        if (!stat.isFile()) {
            res.statusCode = 404;
            res.end('Not found');
            return;
        }
        const mime = getMimeType(resolvedAbs);
        const rangeHeader = req.headers.range;
        if (rangeHeader) {
            const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
            if (match) {
                const start = match[1] ? Number(match[1]) : 0;
                const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
                if (start <= end && start < stat.size) {
                    res.statusCode = 206;
                    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
                    res.setHeader('Accept-Ranges', 'bytes');
                    res.setHeader('Content-Length', String(end - start + 1));
                    res.setHeader('Content-Type', mime);
                    res.setHeader('Cache-Control', 'no-cache');
                    fsSync.createReadStream(resolvedAbs, { start, end }).pipe(res);
                    return;
                }
            }
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'no-cache');
        fsSync.createReadStream(resolvedAbs).pipe(res);
    }
    catch {
        res.statusCode = 404;
        res.end('Media file not found');
    }
}
/**
 * Starts the interactive Quadsort Deck Dev Workbench on top of the deck project's Vite dev server.
 */
export async function startDevServer(options = {}) {
    const rootDir = path.resolve(options.rootDir ?? process.cwd());
    const port = options.port ?? 4173;
    const host = options.host ?? 'localhost';
    const quiet = Boolean(options.quiet);
    if (!(await isDirectory(rootDir))) {
        throw new Error(`Deck root directory does not exist: ${rootDir}`);
    }
    const vite = await resolveAndLoadVite(rootDir);
    if (!vite || typeof vite.createServer !== 'function') {
        throw new Error(`Vite is required for "quadsort-deck dev", but "vite" was not found.\n` +
            `Run "npm install -D vite" inside "${rootDir}".`);
    }
    const { config } = await loadQuadsortConfig(rootDir, options.configFile, vite, 'serve');
    const projectViteConfig = await loadProjectViteConfig(rootDir, config.viteConfigFile, vite, 'serve');
    const mergedViteConfig = mergeViteOptions(projectViteConfig, config.vite);
    let activeSharedCss = buildSharedStylesheetCss({
        presetId: DEFAULT_SHARED_THEME_PRESET.id,
        tokens: { ...DEFAULT_SHARED_THEME_PRESET.tokens },
        customCss: '',
    });
    // Open safe temporary copy of the deck's SQLite DB (if present) for live algorithm + settings queries
    let sqliteSession = null;
    let sqliteSourcePath = null;
    try {
        sqliteSourcePath = await discoverDatabaseFile(rootDir, config, []);
        sqliteSession = await openDevSqliteSession(sqliteSourcePath);
    }
    catch {
        // Deck may not have a SQLite DB yet while prototyping
    }
    let algorithmRelPath = null;
    try {
        const algoAbs = await discoverAlgorithmEntry(rootDir, config);
        algorithmRelPath = toPosix(path.relative(rootDir, algoAbs));
    }
    catch {
        // Optional while prototyping
    }
    const sseClients = new Set();
    let manifestBroadcastTimer = null;
    const broadcastSseEvent = (type, changedFile) => {
        if (manifestBroadcastTimer)
            clearTimeout(manifestBroadcastTimer);
        manifestBroadcastTimer = setTimeout(() => {
            manifestBroadcastTimer = null;
            const payload = JSON.stringify({
                type,
                file: changedFile ? toPosix(path.relative(rootDir, changedFile)) : undefined,
                at: Date.now(),
            });
            for (const client of sseClients) {
                try {
                    client.write(`data: ${payload}\n\n`);
                }
                catch {
                    sseClients.delete(client);
                }
            }
        }, 120);
    };
    // Pre-plugin: rewrite local relative <script src> and <link href> to root-relative paths
    // before Vite resolves them so injecting <base href="/__quadsort_media__/"> never breaks HMR.
    const preRewritePlugin = {
        name: 'quadsort-deck-dev-pre',
        enforce: 'pre',
        transformIndexHtml: {
            order: 'pre',
            handler(html, ctx) {
                const url = ctx.originalUrl ?? '';
                if (!url.includes('__qs_context='))
                    return html;
                if (!ctx.filename)
                    return html;
                return rewriteRelativeScriptAndStyleRefsToRoot(html, ctx.filename, rootDir);
            },
        },
    };
    // Post-plugin: serves workbench UI, manifest, SSE events, media files, and injects Quadsort iframe runtime.
    const workbenchPlugin = {
        name: 'quadsort-deck-dev-workbench',
        enforce: 'post',
        configureServer(server) {
            if (server.watcher) {
                const handleFsChange = (filePath) => {
                    const rel = toPosix(path.relative(rootDir, filePath));
                    const isIgnored = rel
                        .split('/')
                        .some((seg) => IGNORED_DIRS.has(seg) || IGNORED_FILES.has(seg));
                    if (isIgnored)
                        return;
                    if (rel === 'metadata.json' ||
                        rel.endsWith('.html') ||
                        rel.startsWith('media/') ||
                        rel.startsWith('public/media/')) {
                        broadcastSseEvent('manifest', filePath);
                    }
                };
                server.watcher.on('add', handleFsChange);
                server.watcher.on('unlink', handleFsChange);
                server.watcher.on('change', (filePath) => {
                    const rel = toPosix(path.relative(rootDir, filePath));
                    if (rel === 'metadata.json') {
                        broadcastSseEvent('manifest', filePath);
                    }
                    else if (algorithmRelPath &&
                        (rel === algorithmRelPath ||
                            (!rel.startsWith('models/') &&
                                !rel.startsWith('src/models/') &&
                                !rel.startsWith('settings/') &&
                                !rel.startsWith('src/settings/') &&
                                /\.(ts|mts|js|mjs)$/i.test(rel)))) {
                        broadcastSseEvent('algorithm', filePath);
                    }
                    else if (sqliteSourcePath && path.resolve(filePath) === path.resolve(sqliteSourcePath)) {
                        void sqliteSession?.reset().then(() => {
                            broadcastSseEvent('database', filePath);
                        });
                    }
                });
            }
            server.middlewares.use((req, res, next) => {
                const rawUrl = req.url ?? '/';
                const [pathname] = rawUrl.split('?');
                if (req.method === 'GET' &&
                    (pathname === '/' || pathname === '/__quadsort_dev__' || pathname === '/__quadsort_dev__/')) {
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'text/html; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache');
                    res.end(renderWorkbenchHtml());
                    return;
                }
                if (req.method === 'GET' && pathname === '/__quadsort_dev__/manifest') {
                    void scanDevManifest(rootDir, config, sqliteSession?.engine ?? null)
                        .then((manifest) => {
                        res.statusCode = 200;
                        res.setHeader('Content-Type', 'application/json; charset=utf-8');
                        res.setHeader('Cache-Control', 'no-cache');
                        res.end(JSON.stringify(manifest));
                    })
                        .catch((err) => {
                        res.statusCode = 500;
                        res.setHeader('Content-Type', 'application/json; charset=utf-8');
                        res.end(JSON.stringify({
                            error: err instanceof Error ? err.message : String(err),
                        }));
                    });
                    return;
                }
                if (req.method === 'POST' && pathname === '/__quadsort_dev__/sql') {
                    void readRequestBody(req)
                        .then((body) => {
                        if (!sqliteSession) {
                            res.statusCode = 503;
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            res.end(JSON.stringify({
                                error: sqliteSourcePath
                                    ? 'No SQLite engine available in this Node.js runtime (use Node 22.5+ or switch to Mock SQL Rules in Host & Theme).'
                                    : 'No .sqlite / .db file found in deck root.',
                            }));
                            return;
                        }
                        try {
                            const parsed = JSON.parse(body);
                            if (typeof parsed.sql !== 'string' || !parsed.sql.trim()) {
                                res.statusCode = 400;
                                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                                res.end(JSON.stringify({ error: 'SQL query string is required.' }));
                                return;
                            }
                            const methodRaw = typeof parsed.method === 'string' ? parsed.method : 'all';
                            const method = methodRaw === 'run' || methodRaw === 'get' || methodRaw === 'values'
                                ? methodRaw
                                : 'all';
                            const params = Array.isArray(parsed.params) ? parsed.params : [];
                            const rows = sqliteSession.query(parsed.sql, params, method);
                            res.statusCode = 200;
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            res.end(JSON.stringify({ rows }));
                        }
                        catch (err) {
                            res.statusCode = 400;
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            res.end(JSON.stringify({
                                error: err instanceof Error ? err.message : String(err),
                            }));
                        }
                    })
                        .catch(() => {
                        res.statusCode = 400;
                        res.end('Bad request');
                    });
                    return;
                }
                if (req.method === 'POST' && pathname === '/__quadsort_dev__/sql/reset') {
                    void (async () => {
                        if (!sqliteSession) {
                            res.statusCode = 404;
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            res.end(JSON.stringify({ error: 'No SQLite session active.' }));
                            return;
                        }
                        await sqliteSession.reset();
                        res.statusCode = 200;
                        res.setHeader('Content-Type', 'application/json; charset=utf-8');
                        res.end(JSON.stringify({ ok: true }));
                    })().catch((err) => {
                        res.statusCode = 500;
                        res.setHeader('Content-Type', 'application/json; charset=utf-8');
                        res.end(JSON.stringify({
                            error: err instanceof Error ? err.message : String(err),
                        }));
                    });
                    return;
                }
                if (req.method === 'POST' && pathname === '/__quadsort_dev__/theme') {
                    void readRequestBody(req)
                        .then((body) => {
                        try {
                            const parsed = JSON.parse(body);
                            if (typeof parsed.css === 'string') {
                                activeSharedCss = parsed.css;
                            }
                        }
                        catch {
                            // Ignore malformed payloads
                        }
                        res.statusCode = 200;
                        res.setHeader('Content-Type', 'application/json; charset=utf-8');
                        res.end(JSON.stringify({ ok: true }));
                    })
                        .catch(() => {
                        res.statusCode = 400;
                        res.end('Bad request');
                    });
                    return;
                }
                if (req.method === 'GET' && pathname === '/__quadsort_dev__/events') {
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache, no-transform');
                    res.setHeader('Connection', 'keep-alive');
                    res.write(`data: ${JSON.stringify({ type: 'connected', at: Date.now() })}\n\n`);
                    sseClients.add(res);
                    req.on('close', () => {
                        sseClients.delete(res);
                    });
                    return;
                }
                if (req.method === 'GET' && pathname.startsWith('/__quadsort_media__/')) {
                    const mediaRel = pathname.slice('/__quadsort_media__/'.length);
                    void discoverMediaDir(rootDir, config).then((mediaDir) => serveMediaFile(mediaDir, req, res, mediaRel));
                    return;
                }
                next();
            });
        },
        transformIndexHtml: {
            order: 'post',
            handler(html, ctx) {
                const rawUrl = ctx.originalUrl ?? '';
                if (!rawUrl.includes('__qs_context='))
                    return html;
                const parsedUrl = new URL(rawUrl, 'http://localhost');
                const contextParam = parsedUrl.searchParams.get('__qs_context');
                const context = contextParam === 'settings' ? 'settings' : 'card';
                const sideParam = parsedUrl.searchParams.get('__qs_side');
                const side = sideParam === 'back' ? 'back' : sideParam === 'front' ? 'front' : undefined;
                const isFlip = parsedUrl.searchParams.get('__qs_flip') === '1';
                return injectQuadsortIframeRuntime(html, {
                    context,
                    side,
                    isFlip,
                    sharedCss: activeSharedCss,
                });
            },
        },
    };
    const existingPlugins = Array.isArray(mergedViteConfig.plugins) ? mergedViteConfig.plugins : [];
    const viteServer = await vite.createServer({
        configFile: false,
        root: rootDir,
        appType: 'mpa',
        publicDir: false,
        logLevel: quiet ? 'silent' : 'warn',
        ...mergedViteConfig,
        plugins: [preRewritePlugin, ...existingPlugins, workbenchPlugin],
        server: {
            port,
            host,
            strictPort: false,
            open: false,
        },
    });
    await viteServer.listen();
    const addr = viteServer.httpServer?.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;
    const displayHost = host === true || host === '0.0.0.0' ? 'localhost' : typeof host === 'string' ? host : 'localhost';
    const url = `http://${displayHost}:${actualPort}/`;
    if (options.open) {
        void openBrowserUrl(url);
    }
    return {
        url,
        port: actualPort,
        rootDir,
        close: async () => {
            for (const client of sseClients) {
                try {
                    client.end();
                }
                catch {
                    // Ignore close errors
                }
            }
            sseClients.clear();
            if (manifestBroadcastTimer) {
                clearTimeout(manifestBroadcastTimer);
                manifestBroadcastTimer = null;
            }
            if (sqliteSession) {
                await sqliteSession.close();
                sqliteSession = null;
            }
            await viteServer.close();
        },
    };
}
async function openBrowserUrl(url) {
    const { spawn } = await import('node:child_process');
    const platform = process.platform;
    try {
        if (platform === 'darwin') {
            spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
        }
        else if (platform === 'win32') {
            spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
        }
        else {
            spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
        }
    }
    catch {
        // Non-fatal if no browser opener is available (e.g. headless CI/container)
    }
}
//# sourceMappingURL=dev-server.js.map