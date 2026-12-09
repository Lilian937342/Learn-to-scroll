import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import {
  cancelJobsForDeck,
  startServerMediaBackgroundSync,
  type ServerMediaFileSpec,
} from '@/composables/useImportJobs';
import { db, initDatabase } from '@/db/client';
import { subjectsTable } from '@/db/schema';
import {
  clearDirSafe,
  ensureDir,
  removeDirSafe,
  writeFileSafe,
} from '@/services/fsSafe';
import { getSqlJs } from '@/services/localDatabase';
import { parseDeckMetadataJson, type DeckMetadata } from '@/types/deckMetadata';

export const DEV_SERVER_SUBJECT_ID = '__dev_server__';
export const DEV_SERVER_ROOT = 'subjects/__dev_server__';

const DIRECTORY_FETCH_TIMEOUT_MS = 6000;
const FILE_FETCH_TIMEOUT_MS = 45000;

const ALLOWED_FILE_EXTENSIONS =
  /\.(js|mjs|cjs|sqlite|sqlite3|db|html|htm|ts|css|json|svg|png|jpg|jpeg|webp|gif|avif|mp3|ogg|wav|m4a|mp4|webm|woff|woff2|ttf|otf|txt|md)$/i;
const BINARY_FILE_EXTENSIONS =
  /\.(sqlite|sqlite3|db|png|jpg|jpeg|webp|gif|avif|mp3|ogg|wav|m4a|mp4|webm|woff|woff2|ttf|otf)$/i;

interface DiscoveredEntry {
  type: 'file' | 'dir';
  url: string;
  relativePath: string;
}

export interface ServerPullResult {
  serverUrl: string;
  root: string;
  coreFileCount: number;
  mediaFileCount: number;
  mediaJobId: string | null;
  dbFileName: string | null;
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Enter a dev server URL first (e.g. http://192.168.0.45:8081/).');
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error(`Invalid server URL: "${raw}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Server URL must use http:// or https://.');
  }

  const normalized = parsed.toString();
  return normalized.endsWith('/') ? normalized : `${normalized}/`;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function discoverDirectoryListing(
  dirUrl: string,
  relativePrefix: string,
): Promise<DiscoveredEntry[]> {
  let response: Response;
  try {
    response = await fetchWithTimeout(dirUrl, DIRECTORY_FETCH_TIMEOUT_MS);
  } catch (err) {
    const reason = err instanceof Error && err.name === 'AbortError' ? 'Timed out' : 'Unreachable';
    throw new Error(`${reason} connecting to ${dirUrl}`);
  }

  if (!response.ok) {
    throw new Error(`Server returned HTTP ${response.status} for ${dirUrl}`);
  }

  const html = await response.text();
  const hrefs = html.matchAll(/href=["']([^"']+)["']/gi);
  const seen = new Set<string>();
  const entries: DiscoveredEntry[] = [];

  for (const href of hrefs) {
    const link = href[1];
    if (
      !link ||
      link.startsWith('http://') ||
      link.startsWith('https://') ||
      link.startsWith('/') ||
      link.startsWith('..') ||
      link.startsWith('?') ||
      link.startsWith('#')
    ) {
      continue;
    }

    const cleaned = decodeURIComponent(link.replace(/^\.\//, '').split('?')[0].split('#')[0]).trim();
    if (!cleaned || cleaned.includes('..') || seen.has(cleaned)) continue;
    seen.add(cleaned);

    const linkUrl = new URL(link, dirUrl).toString();
    const relPath = relativePrefix ? `${relativePrefix}${cleaned}` : cleaned;

    if (cleaned.endsWith('/')) {
      entries.push({ type: 'dir', url: linkUrl, relativePath: relPath });
    } else if (ALLOWED_FILE_EXTENSIONS.test(cleaned)) {
      entries.push({ type: 'file', url: linkUrl, relativePath: relPath });
    }
  }

  return entries;
}

async function crawlServerTree(
  dirUrl: string,
  relativePrefix = '',
  depth = 0,
): Promise<{ coreFiles: ServerMediaFileSpec[]; mediaFiles: ServerMediaFileSpec[] }> {
  if (depth > 6) {
    return { coreFiles: [], mediaFiles: [] };
  }

  const entries = await discoverDirectoryListing(dirUrl, relativePrefix);
  const coreFiles: ServerMediaFileSpec[] = [];
  const mediaFiles: ServerMediaFileSpec[] = [];

  const dirsToRecurse: DiscoveredEntry[] = [];

  for (const entry of entries) {
    if (entry.type === 'file') {
      const spec: ServerMediaFileSpec = {
        url: entry.url,
        relativePath: entry.relativePath,
      };
      if (entry.relativePath.startsWith('media/')) {
        mediaFiles.push(spec);
      } else {
        coreFiles.push(spec);
      }
    } else {
      dirsToRecurse.push(entry);
    }
  }

  const childResults = await Promise.all(
    dirsToRecurse.map((dir) => crawlServerTree(dir.url, dir.relativePath, depth + 1)),
  );

  for (const child of childResults) {
    coreFiles.push(...child.coreFiles);
    mediaFiles.push(...child.mediaFiles);
  }

  return { coreFiles, mediaFiles };
}

export async function removeSubjectDirectory(rootPath: string): Promise<void> {
  await removeDirSafe(rootPath, Directory.Data);
}

export async function hasPulledServerDeck(): Promise<boolean> {
  try {
    const listing = await Filesystem.readdir({
      directory: Directory.Data,
      path: DEV_SERVER_ROOT,
    });
    return listing.files.some((f) => f.name === 'algorithm.js');
  } catch {
    return false;
  }
}

export async function readLocalDeckMetadata(rootPath: string): Promise<DeckMetadata | null> {
  const cleanRoot = rootPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleanRoot) return null;

  try {
    const file = await Filesystem.readFile({
      directory: Directory.Data,
      path: `${cleanRoot}/metadata.json`,
      encoding: Encoding.UTF8,
    });
    const text = file.data instanceof Blob ? await file.data.text() : file.data;
    const parsed = parseDeckMetadataJson(text);
    return parsed.valid ? parsed.metadata : null;
  } catch {
    return null;
  }
}

/**
 * Pulls a deck from a developer HTTP directory-listing server into the isolated
 * `subjects/__dev_server__` test sandbox. Core files (`algorithm.js`, DB, `models/**`)
 * download immediately; `media/**` downloads in the background via `useImportJobs`.
 */
export async function pullDeckFromServer(
  rawServerUrl: string,
  options: { includeMedia?: boolean } = {},
): Promise<ServerPullResult> {
  const serverUrl = normalizeServerUrl(rawServerUrl);
  const { coreFiles, mediaFiles } = await crawlServerTree(serverUrl);

  const hasAlgo = coreFiles.some((f) => f.relativePath === 'algorithm.js');
  if (!hasAlgo) {
    throw new Error(
      `No "algorithm.js" found at ${serverUrl}. Ensure your dev server serves the deck root directory listing.`,
    );
  }

  const dbFile =
    coreFiles.find(
      (f) => !f.relativePath.includes('/') && /\.(sqlite|sqlite3|db)$/i.test(f.relativePath),
    ) ?? null;

  // Stop any in-flight dev server media sync before resetting the test sandbox folder
  cancelJobsForDeck(DEV_SERVER_SUBJECT_ID);

  // Clear old core files while preserving cached media if media sync is skipped
  await clearDirSafe(DEV_SERVER_ROOT, {
    directory: Directory.Data,
    keep: options.includeMedia === false ? ['media'] : [],
  });

  await ensureDir(`${DEV_SERVER_ROOT}/media`, Directory.Data);

  const CORE_CONCURRENCY = 6;
  for (let i = 0; i < coreFiles.length; i += CORE_CONCURRENCY) {
    const batch = coreFiles.slice(i, i + CORE_CONCURRENCY);
    await Promise.all(
      batch.map(async (file) => {
        const res = await fetchWithTimeout(file.url, FILE_FETCH_TIMEOUT_MS);
        if (!res.ok) {
          throw new Error(`Failed to fetch ${file.relativePath}: HTTP ${res.status}`);
        }
        const targetPath = `${DEV_SERVER_ROOT}/${file.relativePath}`;
        if (BINARY_FILE_EXTENSIONS.test(file.relativePath)) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          await writeFileSafe({
            directory: Directory.Data,
            path: targetPath,
            data: encodeBase64(bytes),
          });
        } else {
          const text = await res.text();
          await writeFileSafe({
            directory: Directory.Data,
            path: targetPath,
            data: text,
            encoding: Encoding.UTF8,
          });
        }
      }),
    );
  }

  let mediaJobId: string | null = null;
  if (options.includeMedia !== false && mediaFiles.length > 0) {
    mediaJobId = startServerMediaBackgroundSync({
      deckId: DEV_SERVER_SUBJECT_ID,
      deckName: 'Dev Server Test',
      targetRoot: DEV_SERVER_ROOT,
      files: mediaFiles,
    });
  }

  return {
    serverUrl,
    root: DEV_SERVER_ROOT,
    coreFileCount: coreFiles.length,
    mediaFileCount: mediaFiles.length,
    mediaJobId,
    dbFileName: dbFile?.relativePath ?? null,
  };
}

const BUILTIN_SAMPLE_ALGO_JS = `let bridgeId = null;
let pending = new Map();
let reqCounter = 0;

function sendSql(sql, params = [], method = 'all') {
  const requestId = 'sql-' + Date.now() + '-' + (++reqCounter);
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject });
    postMessage({
      bridge: bridgeId,
      requestId,
      action: 'sql',
      payload: { sql, params, method },
    });
  });
}

onmessage = async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.action === 'response' && msg.requestId) {
    const entry = pending.get(msg.requestId);
    if (!entry) return;
    pending.delete(msg.requestId);
    if (msg.error) entry.reject(new Error(String(msg.error)));
    else entry.resolve(msg.payload);
    return;
  }

  if (msg.action === 'state') {
    bridgeId = msg.payload && msg.payload.bridgeId ? msg.payload.bridgeId : bridgeId;
    return;
  }

  const requestId = msg.requestId;
  try {
    if (msg.action === 'urgency') {
      const rows = await sendSql('SELECT COUNT(*) FROM cards WHERE reps = 0', [], 'get');
      const count = Array.isArray(rows) ? Number(rows[0] || 0) : 1;
      postMessage({
        action: 'response',
        requestId,
        payload: { urgency: count > 0 ? 1.25 : 0.8 },
      });
      return;
    }

    if (msg.action === 'queue') {
      const requestedLimit = Number(msg.payload && msg.payload.limit);
      const limit =
        Number.isFinite(requestedLimit) && requestedLimit > 0
          ? Math.min(50, Math.floor(requestedLimit))
          : 3;
      const rows = await sendSql(
        'SELECT id, front, back, hint, category, reps, verso_path FROM cards ORDER BY due_at ASC, reps ASC LIMIT ?',
        [limit],
        'all',
      );
      const queue = (Array.isArray(rows) ? rows : []).map((row) => ({
        id: String(row[0]),
        title: String(row[1]),
        versoPath: String(row[6] || 'models/card-app'),
        data: {
          id: String(row[0]),
          front: String(row[1]),
          back: String(row[2]),
          hint: String(row[3] || ''),
          category: String(row[4] || 'Core'),
          reps: Number(row[5] || 0),
        },
        state: {
          reps: Number(row[5] || 0),
        },
      }));
      postMessage({ action: 'response', requestId, payload: { queue } });
      return;
    }

    if (msg.action === 'review') {
      const card = msg.payload && msg.payload.card;
      const rating = Number(msg.payload && msg.payload.rating) || 3;
      const flipped = Boolean(msg.payload && msg.payload.flipped);
      const itemId = card && card.data && card.data.id ? String(card.data.id) : null;
      if (itemId) {
        const delayByRating = {
          1: 60000,
          2: 300000,
          3: 1800000,
          4: 7200000,
        };
        const delayMs = delayByRating[rating] ?? 1800000;
        const delta = rating === 1 ? 0 : 1;
        await sendSql(
          'UPDATE cards SET reps = reps + ?, due_at = ? WHERE id = ?',
          [delta, Date.now() + delayMs, itemId],
          'run',
        );
      }
      postMessage({ action: 'response', requestId, payload: { ok: true, rating, flipped } });
      return;
    }
  } catch (err) {
    postMessage({
      action: 'response',
      requestId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
`;

const BUILTIN_CARD_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <base href="./" />
    <link rel="stylesheet" href="../shared.css" />
  </head>
  <body>
    <main class="card">
      <header class="top">
        <span class="brand">
          <img src="badge.svg" alt="" width="16" height="16" class="badge" />
          <span id="category" class="meta">Loading…</span>
        </span>
        <span id="reps" class="meta mono"></span>
      </header>
      <section class="body">
        <h1 id="front" class="front">Loading card…</h1>
        <p id="hint" class="hint"></p>
        <div id="answer" class="answer hidden">
          <div class="rule"></div>
          <p id="back" class="back"></p>
        </div>
      </section>
      <footer class="actions">
        <button type="button" id="revealBtn" class="btn primary">Reveal answer</button>
        <div id="swipeActions" class="swipe-row hidden">
          <button type="button" data-rating="1" class="btn ghost">Again</button>
          <button type="button" data-rating="2" class="btn ghost">Hard</button>
          <button type="button" data-rating="3" class="btn primary">Good</button>
          <button type="button" data-rating="4" class="btn primary">Easy</button>
        </div>
      </footer>
    </main>
    <script src="../shared.js"></script>
  </body>
</html>`;

const BUILTIN_CARD_CSS = `* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  height: 100%;
  font-family: -apple-system, BlinkMacSystemFont, "DM Sans", sans-serif;
  background: #ffffff;
  color: #141413;
  user-select: none;
  -webkit-user-select: none;
}
.card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 100%;
  padding: 20px;
}
.top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  font-size: 12px;
  color: #63635e;
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.badge {
  width: 16px;
  height: 16px;
  border-radius: 4px;
  display: block;
}
.mono { font-family: ui-monospace, SFMono-Regular, monospace; font-variant-numeric: tabular-nums; }
.body {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
  padding: 16px 0;
}
.front {
  font-size: 26px;
  line-height: 1.25;
  letter-spacing: -0.02em;
  font-weight: 600;
}
.hint { font-size: 14px; color: #63635e; line-height: 1.5; }
.rule { height: 1px; background: #eaeae5; margin: 12px 0; }
.back { font-size: 17px; line-height: 1.5; color: #2a2a28; }
.hidden { display: none !important; }
.actions { display: flex; flex-direction: column; gap: 8px; }
.swipe-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.btn {
  min-height: 44px;
  border-radius: 12px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid #e2e2dc;
  background: #f7f7f5;
  color: #141413;
}
.btn.primary { background: #141413; border-color: #141413; color: #ffffff; }
.btn.ghost { background: #ffffff; color: #52524e; }
`;

const BUILTIN_CARD_JS = `let cardId = null;

function render(data) {
  const category = document.getElementById('category');
  const reps = document.getElementById('reps');
  const front = document.getElementById('front');
  const hint = document.getElementById('hint');
  const back = document.getElementById('back');

  if (category) category.textContent = data.category || 'Card';
  if (reps) reps.textContent = (data.reps || 0) + ' reviews';
  if (front) front.textContent = data.front || 'Untitled card';
  if (hint) hint.textContent = data.hint || '';
  if (back) back.textContent = data.back || '';
}

window.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.action === 'state' && msg.payload) {
    cardId = msg.payload.cardId || cardId;
    render(msg.payload.data || {});
  }
});

const revealBtn = document.getElementById('revealBtn');
const answer = document.getElementById('answer');
const swipeActions = document.getElementById('swipeActions');

revealBtn?.addEventListener('click', () => {
  answer?.classList.remove('hidden');
  revealBtn.classList.add('hidden');
  swipeActions?.classList.remove('hidden');
});

document.querySelectorAll('[data-rating], [data-dir]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const ratingAttr = btn.getAttribute('data-rating');
    const direction = btn.getAttribute('data-dir');
    if (!cardId) return;
    const payload = ratingAttr ? { rating: Number(ratingAttr) } : { direction };
    window.parent.postMessage({
      card: cardId,
      action: 'sort',
      payload,
    }, '*');
  });
});
`;

const BUILTIN_FLIP_FRONT_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <base href="./" />
    <link rel="stylesheet" href="../shared.css" />
  </head>
  <body>
    <main class="card">
      <header class="top">
        <span class="brand">
          <img src="badge.svg" alt="" width="16" height="16" class="badge" />
          <span id="category" class="meta">Loading…</span>
        </span>
        <span id="reps" class="meta mono"></span>
      </header>
      <section class="body">
        <h1 id="front" class="front">Loading card…</h1>
        <p id="hint" class="hint"></p>
      </section>
      <footer class="actions">
        <p class="hint">Click anywhere on the card to reveal the answer.</p>
      </footer>
    </main>
    <script src="../shared.js"></script>
  </body>
</html>`;

const BUILTIN_FLIP_BACK_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <base href="./" />
    <link rel="stylesheet" href="../shared.css" />
  </head>
  <body>
    <main class="card">
      <header class="top">
        <span class="brand">
          <img src="badge.svg" alt="" width="16" height="16" class="badge" />
          <span id="category" class="meta">Answer</span>
        </span>
        <span id="reps" class="meta mono"></span>
      </header>
      <section class="body">
        <h2 id="front" class="hint"></h2>
        <div class="rule"></div>
        <p id="back" class="back">Loading answer…</p>
      </section>
      <footer class="actions">
        <div class="swipe-row">
          <button type="button" data-rating="1" class="btn ghost">Again</button>
          <button type="button" data-rating="2" class="btn ghost">Hard</button>
          <button type="button" data-rating="3" class="btn primary">Good</button>
          <button type="button" data-rating="4" class="btn primary">Easy</button>
        </div>
      </footer>
    </main>
    <script src="../shared.js"></script>
  </body>
</html>`;

const BUILTIN_SETTINGS_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="stylesheet" href="./styles.css" />
  </head>
  <body>
    <main class="page">
      <header class="header">
        <div>
          <h1 id="deckTitle" class="title">Deck Dashboard</h1>
          <p id="deckMeta" class="subtitle">Loading deck metadata…</p>
        </div>
      </header>

      <section class="metrics" aria-label="Deck metrics">
        <div class="metric">
          <span class="metric-label">Total cards</span>
          <strong id="cardCount" class="metric-value">—</strong>
        </div>
        <div class="metric">
          <span class="metric-label">Total reviews</span>
          <strong id="reviewCount" class="metric-value">—</strong>
        </div>
        <div class="metric">
          <span class="metric-label">Daily goal</span>
          <strong id="goalPreview" class="metric-value">—</strong>
        </div>
      </section>

      <section class="panel" aria-label="Deck state settings">
        <h2 class="section-title">Algorithm state</h2>
        <p class="section-desc">
          Changes here are saved directly to this deck's state attribute in the database and pushed live to the algorithm worker.
        </p>

        <form id="stateForm" class="form">
          <label class="field">
            <span class="field-label">Daily review goal</span>
            <input id="dailyGoalInput" type="number" min="1" max="500" step="1" class="input" />
          </label>

          <label class="field-row">
            <span>
              <span class="field-label">Show hints on cards</span>
              <span class="field-help">Stored in the deck state object</span>
            </span>
            <input id="showHintsInput" type="checkbox" class="checkbox" />
          </label>

          <label class="field">
            <span class="field-label">Custom note</span>
            <input id="noteInput" type="text" placeholder="Optional note saved in state" class="input" />
          </label>

          <div class="form-actions">
            <button type="submit" id="saveBtn" class="btn primary">Save state</button>
            <button type="button" id="resetBtn" class="btn">Reset defaults</button>
            <span id="statusText" class="status" role="status"></span>
          </div>
        </form>
      </section>

      <section class="panel" aria-label="Raw deck state">
        <h2 class="section-title">Persisted state JSON</h2>
        <pre id="stateJson" class="code">{}</pre>
      </section>
    </main>
    <script src="./app.js"></script>
  </body>
</html>`;

const BUILTIN_SETTINGS_CSS = `* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  min-height: 100%;
  font-family: -apple-system, BlinkMacSystemFont, "DM Sans", sans-serif;
  background: #f7f7f5;
  color: #141413;
}
.page {
  max-width: 780px;
  margin: 0 auto;
  padding: 24px 20px 48px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.title {
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.02em;
}
.subtitle {
  margin-top: 4px;
  font-size: 13px;
  color: #63635e;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.metric {
  background: #ffffff;
  border: 1px solid #e5e5e0;
  border-radius: 16px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.metric-label {
  font-size: 12px;
  color: #63635e;
}
.metric-value {
  font-size: 22px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.panel {
  background: #ffffff;
  border: 1px solid #e5e5e0;
  border-radius: 16px;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.section-title {
  font-size: 14px;
  font-weight: 600;
}
.section-desc {
  font-size: 12px;
  color: #63635e;
  line-height: 1.5;
}
.form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.field-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
  cursor: pointer;
}
.field-label {
  display: block;
  font-size: 13px;
  font-weight: 500;
}
.field-help {
  display: block;
  font-size: 11px;
  color: #63635e;
  margin-top: 2px;
}
.input {
  height: 44px;
  padding: 0 12px;
  border: 1px solid #e2e2dc;
  border-radius: 12px;
  background: #f7f7f5;
  color: #141413;
  font-size: 13px;
}
.input:focus {
  outline: none;
  border-color: #141413;
  background: #ffffff;
}
.checkbox {
  width: 18px;
  height: 18px;
  accent-color: #141413;
}
.form-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding-top: 4px;
}
.btn {
  min-height: 44px;
  padding: 0 16px;
  border-radius: 12px;
  border: 1px solid #e2e2dc;
  background: #ffffff;
  color: #141413;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.btn.primary {
  background: #141413;
  border-color: #141413;
  color: #ffffff;
}
.status {
  font-size: 12px;
  color: #285936;
}
.code {
  background: #f7f7f5;
  border: 1px solid #eaeae5;
  border-radius: 12px;
  padding: 14px;
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 12px;
  line-height: 1.5;
  overflow-x: auto;
}
@media (max-width: 540px) {
  .metrics {
    grid-template-columns: 1fr;
  }
}
`;

const BUILTIN_SETTINGS_JS = `let currentState = {};
let reqSeq = 0;
const pending = new Map();

function callHost(action, payload = {}) {
  const requestId = 'set-' + Date.now() + '-' + (++reqSeq);
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject });
    window.parent.postMessage({ requestId, action, payload }, '*');
  });
}

function renderState(state) {
  currentState = state && typeof state === 'object' ? { ...state } : {};
  const goalInput = document.getElementById('dailyGoalInput');
  const hintsInput = document.getElementById('showHintsInput');
  const noteInput = document.getElementById('noteInput');
  const goalPreview = document.getElementById('goalPreview');
  const stateJson = document.getElementById('stateJson');

  const dailyGoal = Number(currentState.dailyGoal ?? 20);
  if (goalInput) goalInput.value = String(Number.isFinite(dailyGoal) ? dailyGoal : 20);
  if (hintsInput) hintsInput.checked = currentState.showHints !== false;
  if (noteInput) noteInput.value = typeof currentState.note === 'string' ? currentState.note : '';
  if (goalPreview) goalPreview.textContent = String(Number.isFinite(dailyGoal) ? dailyGoal : 20);
  if (stateJson) stateJson.textContent = JSON.stringify(currentState, null, 2);
}

async function loadMetrics() {
  try {
    const rows = await callHost('sql', {
      sql: 'SELECT COUNT(*), COALESCE(SUM(reps), 0) FROM cards',
      params: [],
      method: 'get',
    });
    const cardCount = document.getElementById('cardCount');
    const reviewCount = document.getElementById('reviewCount');
    if (Array.isArray(rows)) {
      if (cardCount) cardCount.textContent = String(rows[0] ?? 0);
      if (reviewCount) reviewCount.textContent = String(rows[1] ?? 0);
    }
  } catch {
    // Deck may not have a cards table
  }
}

window.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.action === 'response' && msg.requestId) {
    const waiter = pending.get(msg.requestId);
    if (!waiter) return;
    pending.delete(msg.requestId);
    if (msg.error) waiter.reject(new Error(String(msg.error)));
    else waiter.resolve(msg.payload);
    return;
  }

  if (msg.action === 'state' && msg.payload) {
    const title = document.getElementById('deckTitle');
    const meta = document.getElementById('deckMeta');
    if (title && msg.payload.subjectName) title.textContent = msg.payload.subjectName;
    if (meta) {
      const version = msg.payload.version ? 'v' + msg.payload.version : '';
      const desc = msg.payload.description || '';
      meta.textContent = [version, desc].filter(Boolean).join(' · ');
    }
    renderState(msg.payload.state || {});
    void loadMetrics();
  }
});

const statusText = document.getElementById('statusText');
const form = document.getElementById('stateForm');
const resetBtn = document.getElementById('resetBtn');

form?.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const goalInput = document.getElementById('dailyGoalInput');
  const hintsInput = document.getElementById('showHintsInput');
  const noteInput = document.getElementById('noteInput');

  const nextState = {
    ...currentState,
    dailyGoal: Math.max(1, Math.round(Number(goalInput?.value || 20))),
    showHints: Boolean(hintsInput?.checked),
    note: String(noteInput?.value || '').trim(),
    updatedAt: new Date().toISOString(),
  };

  if (statusText) statusText.textContent = 'Saving…';
  try {
    const res = await callHost('updateState', { state: nextState });
    renderState(res?.state || nextState);
    if (statusText) statusText.textContent = 'Saved to database.';
  } catch (err) {
    if (statusText) statusText.textContent = err instanceof Error ? err.message : 'Save failed.';
  }
});

resetBtn?.addEventListener('click', async () => {
  const defaults = {
    schemaVersion: 1,
    totalReviews: Number(currentState.totalReviews || 0),
    dailyGoal: 20,
    showHints: true,
    note: '',
  };
  if (statusText) statusText.textContent = 'Resetting…';
  try {
    const res = await callHost('setState', { state: defaults });
    renderState(res?.state || defaults);
    if (statusText) statusText.textContent = 'Reset to defaults.';
  } catch (err) {
    if (statusText) statusText.textContent = err instanceof Error ? err.message : 'Reset failed.';
  }
});
`;

export async function seedBuiltInSampleDeck(): Promise<void> {
  await initDatabase();

  const root = 'subjects/sample-core';
  const SQL = await getSqlJs();
  const sampleDb = new SQL.Database();
  sampleDb.run(`
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      front TEXT NOT NULL,
      back TEXT NOT NULL,
      hint TEXT,
      category TEXT,
      reps INTEGER NOT NULL DEFAULT 0,
      due_at INTEGER NOT NULL DEFAULT 0,
      verso_path TEXT NOT NULL
    );
  `);

  const now = Date.now();
  const seedRows: Array<[string, string, string, string, string, number, number, string]> = [
    ['c-1', 'Spacing Effect', 'Reviewing material across expanding intervals strengthens long-term retention far more than massed cramming.', 'Memory science', 'Learning', 0, now - 5000, 'models/flashcard'],
    ['c-2', 'Deficit Round Robin', 'Tracks cumulative share deficits across queues so weighted subjects converge to target proportions over time.', 'Session scheduler', 'Algorithms', 0, now - 4000, 'models/card-app'],
    ['c-3', 'Web Worker Isolation', 'Running deck algorithms off the main thread prevents UI jank and enforces explicit RPC boundaries for database access.', 'Browser architecture', 'Systems', 0, now - 3000, 'models/flashcard'],
    ['c-4', 'Blob HTML Assembly', 'Bundling local CSS and JS into an in-memory Blob URL avoids Capacitor /_capacitor_file_/ frame-ancestors restrictions.', 'Capacitor WebView', 'Mobile', 0, now - 2000, 'models/card-app'],
    ['c-5', 'Retrieval Practice', 'Actively recalling an answer before revealing it creates stronger memory traces than passive re-reading.', 'Cognitive psychology', 'Learning', 0, now - 1000, 'models/flashcard'],
    ['c-6', 'Parameterized SQL', 'Binding query arguments separately from SQL text eliminates injection bugs and enables prepared statement reuse.', 'SQLite & Drizzle', 'Systems', 0, now, 'models/card-app'],
  ];

  for (const row of seedRows) {
    sampleDb.run(
      'INSERT OR REPLACE INTO cards (id, front, back, hint, category, reps, due_at, verso_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      row,
    );
  }

  const dbBytes = sampleDb.export();
  sampleDb.close();

  const sampleBadgeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">
  <rect width="24" height="24" rx="6" fill="#141413"/>
  <path d="M7 12.5L10.2 15.7L17.2 8.7" stroke="#F7F7F5" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

  await ensureDir(`${root}/models/card-app`, Directory.Data);
  await ensureDir(`${root}/models/flashcard`, Directory.Data);
  await ensureDir(`${root}/media`, Directory.Data);
  await ensureDir(`${root}/settings`, Directory.Data);

  const sampleMetadata: DeckMetadata = {
    id: 'sample-core',
    name: 'Core Concepts',
    description:
      'Built-in sample deck demonstrating metadata.json, models/, shared ../ assets, /settings dashboard, and two-sided cards.',
    version: '1.0.0',
    baseState: {
      schemaVersion: 1,
      totalReviews: 0,
      dailyGoal: 20,
      showHints: true,
    },
  };

  await Promise.all([
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/metadata.json`,
      data: JSON.stringify(sampleMetadata, null, 2),
      encoding: Encoding.UTF8,
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/algorithm.js`,
      data: BUILTIN_SAMPLE_ALGO_JS,
      encoding: Encoding.UTF8,
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/database.sqlite`,
      data: encodeBase64(dbBytes),
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/models/shared.css`,
      data: BUILTIN_CARD_CSS,
      encoding: Encoding.UTF8,
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/models/shared.js`,
      data: BUILTIN_CARD_JS,
      encoding: Encoding.UTF8,
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/models/card-app/app.html`,
      data: BUILTIN_CARD_HTML,
      encoding: Encoding.UTF8,
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/models/flashcard/front.html`,
      data: BUILTIN_FLIP_FRONT_HTML,
      encoding: Encoding.UTF8,
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/models/flashcard/back.html`,
      data: BUILTIN_FLIP_BACK_HTML,
      encoding: Encoding.UTF8,
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/media/badge.svg`,
      data: sampleBadgeSvg,
      encoding: Encoding.UTF8,
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/settings/index.html`,
      data: BUILTIN_SETTINGS_HTML,
      encoding: Encoding.UTF8,
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/settings/styles.css`,
      data: BUILTIN_SETTINGS_CSS,
      encoding: Encoding.UTF8,
    }),
    writeFileSafe({
      directory: Directory.Data,
      path: `${root}/settings/app.js`,
      data: BUILTIN_SETTINGS_JS,
      encoding: Encoding.UTF8,
    }),
  ]);

  await db
    .insert(subjectsTable)
    .values({
      id: sampleMetadata.id!,
      name: sampleMetadata.name,
      description: sampleMetadata.description,
      root,
      version: sampleMetadata.version,
      stateJson: JSON.stringify(sampleMetadata.baseState),
      timeProportion: 1,
      sessionProportion: 1,
      lambda: 0.5,
      sessionDurationMs: 15 * 60_000,
    })
    .onConflictDoNothing();
}

/**
 * Ensures at least one offline built-in deck exists on first launch.
 * Never automatically contacts a dev server; dev server pulls are triggered explicitly.
 */
export async function initSample(): Promise<void> {
  await initDatabase();
  const existingSubjects = await db.query.subjects.findMany();
  if (existingSubjects.length === 0) {
    await seedBuiltInSampleDeck();
  }
}