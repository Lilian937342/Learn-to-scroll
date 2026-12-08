import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { eq } from 'drizzle-orm';
import { db, initDatabase } from '@/db/client';
import { subjectsTable } from '@/db/schema';
import { getSqlJs } from '@/services/localDatabase';

const DEV_LAN_SERVER_URL = 'http://192.168.0.45:8081/';
const FETCH_TIMEOUT_MS = 1800;

interface DiscoveredEntry {
  type: 'file' | 'dir';
  url: string;
  path: string;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function fetchWithTimeout(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function copyFromServer(
  { directory, path }: { directory: Directory; path: string },
  url: string,
): Promise<boolean> {
  let response: Response;
  try {
    response = await fetchWithTimeout(url);
  } catch {
    return false;
  }

  if (!response.ok) return false;
  // Clear directory
  try{
  const listing = await Filesystem.readdir({ directory, path }).catch(() => ({ files: [] }));
  await Promise.all(
    listing.files.map((entry) =>
      Filesystem.deleteFile({ directory, path: `${path}${entry.name}` }).catch(() => {}),
    ),
  );} catch(e){}

  const html = await response.text();
  const hrefs = html.matchAll(/href="([^"]+)"/g);
  const entries: DiscoveredEntry[] = [];

  for (const href of hrefs) {
    const link = href[1];
    if (!link || link.startsWith('http') || link.startsWith('/') || link.startsWith('..')) continue;
    const cleaned = link.replace(/^\.\//, '').trim();
    if (!cleaned || cleaned.includes('..')) continue;

    const linkUrl = new URL(cleaned, url).toString();
    if (/\.(js|sqlite|sqlite3|db|html|ts|css|json|svg|png|jpg|jpeg|webp|gif|mp3|ogg|wav|woff2)$/i.test(cleaned)) {
      entries.push({ type: 'file', url: linkUrl, path: cleaned });
    } else if (cleaned.endsWith('/')) {
      entries.push({ type: 'dir', url: linkUrl, path: cleaned });
    }
  }

  const fileEntries = entries.filter((e) => e.type === 'file');
  const dirEntries = entries.filter((e) => e.type === 'dir');
  console.log("Fetching", fileEntries.length, "files and", dirEntries.length, "directories from", url)
  // Download files in parallel
  await Promise.all(
    fileEntries.map(async (file,i) => {
      const fileResponse = await fetchWithTimeout(file.url, 50000);
      if (!fileResponse.ok) {
        throw new Error(`Failed to fetch ${file.url} (${i}): ${fileResponse.status}`);
      }
      console.log("Preparing", file.path, "from", file.url)
      const targetPath = `${path}${file.path}`;
      if (/\.(sqlite|sqlite3|db|png|jpg|jpeg|webp|gif|mp3|ogg|wav|woff2)$/i.test(file.path)) {
        const bytes = new Uint8Array(await fileResponse.arrayBuffer());
        await Filesystem.writeFile({
          directory,
          path: targetPath,
          data: encodeBase64(bytes),
          recursive: true,
        });
      } else {
        const text = await fileResponse.text();
        await Filesystem.writeFile({
          directory,
          path: targetPath,
          data: text,
          recursive: true,
          encoding: Encoding.UTF8,
        });
      }
      console.log(`Copied ${file.path} from server to ${targetPath} (${i + 1}/${fileEntries.length})`);
    }),
  );

  // Recurse into subdirectories in parallel
  await Promise.all(
    dirEntries.map((dir,i) =>{
      console.log("Try dir", dir)
      // if(dir.path.includes("media")) return Promise.resolve(true)
      return copyFromServer({ directory, path: `${path}${dir.path}` }, dir.url);
    }),
  );

  return true;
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
      const rows = await sendSql(
        'SELECT id, front, back, hint, category, reps, verso_path FROM cards ORDER BY due_at ASC, reps ASC LIMIT ?',
        [12],
        'all',
      );
      const queue = (Array.isArray(rows) ? rows : []).map((row) => ({
        id: String(row[0]),
        title: String(row[1]),
        versoPath: String(row[6] || 'card-app'),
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
    <link rel="stylesheet" href="./styles.css" />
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
    <script src="./app.js"></script>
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
    <link rel="stylesheet" href="./styles.css" />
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
    <script src="./app.js"></script>
  </body>
</html>`;

const BUILTIN_FLIP_BACK_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <base href="./" />
    <link rel="stylesheet" href="./styles.css" />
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
    <script src="./app.js"></script>
  </body>
</html>`;

async function seedBuiltInFallbackSubject(): Promise<void> {
  const root = 'subjects/test_sub';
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
    ['c-1', 'Spacing Effect', 'Reviewing material across expanding intervals strengthens long-term retention far more than massed cramming.', 'Memory science', 'Learning', 0, now - 5000, 'flashcard'],
    ['c-2', 'Deficit Round Robin', 'Tracks cumulative share deficits across queues so weighted subjects converge to target proportions over time.', 'Session scheduler', 'Algorithms', 0, now - 4000, 'card-app'],
    ['c-3', 'Web Worker Isolation', 'Running deck algorithms off the main thread prevents UI jank and enforces explicit RPC boundaries for database access.', 'Browser architecture', 'Systems', 0, now - 3000, 'flashcard'],
    ['c-4', 'Blob HTML Assembly', 'Bundling local CSS and JS into an in-memory Blob URL avoids Capacitor /_capacitor_file_/ frame-ancestors restrictions.', 'Capacitor WebView', 'Mobile', 0, now - 2000, 'card-app'],
    ['c-5', 'Retrieval Practice', 'Actively recalling an answer before revealing it creates stronger memory traces than passive re-reading.', 'Cognitive psychology', 'Learning', 0, now - 1000, 'flashcard'],
    ['c-6', 'Parameterized SQL', 'Binding query arguments separately from SQL text eliminates injection bugs and enables prepared statement reuse.', 'SQLite & Drizzle', 'Systems', 0, now, 'card-app'],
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

  await Promise.all([
    Filesystem.mkdir({
      directory: Directory.Data,
      path: `${root}/card-app`,
      recursive: true,
    }).catch(() => {}),
    Filesystem.mkdir({
      directory: Directory.Data,
      path: `${root}/flashcard`,
      recursive: true,
    }).catch(() => {}),
    Filesystem.mkdir({
      directory: Directory.Data,
      path: `${root}/media`,
      recursive: true,
    }).catch(() => {}),
  ]);

  await Promise.all([
    Filesystem.writeFile({
      directory: Directory.Data,
      path: `${root}/algorithm.js`,
      data: BUILTIN_SAMPLE_ALGO_JS,
      recursive: true,
      encoding: Encoding.UTF8,
    }),
    Filesystem.writeFile({
      directory: Directory.Data,
      path: `${root}/database.sqlite`,
      data: encodeBase64(dbBytes),
      recursive: true,
    }),
    Filesystem.writeFile({
      directory: Directory.Data,
      path: `${root}/card-app/app.html`,
      data: BUILTIN_CARD_HTML,
      recursive: true,
      encoding: Encoding.UTF8,
    }),
    Filesystem.writeFile({
      directory: Directory.Data,
      path: `${root}/card-app/styles.css`,
      data: BUILTIN_CARD_CSS,
      recursive: true,
      encoding: Encoding.UTF8,
    }),
    Filesystem.writeFile({
      directory: Directory.Data,
      path: `${root}/card-app/app.js`,
      data: BUILTIN_CARD_JS,
      recursive: true,
      encoding: Encoding.UTF8,
    }),
    Filesystem.writeFile({
      directory: Directory.Data,
      path: `${root}/flashcard/front.html`,
      data: BUILTIN_FLIP_FRONT_HTML,
      recursive: true,
      encoding: Encoding.UTF8,
    }),
    Filesystem.writeFile({
      directory: Directory.Data,
      path: `${root}/flashcard/back.html`,
      data: BUILTIN_FLIP_BACK_HTML,
      recursive: true,
      encoding: Encoding.UTF8,
    }),
    Filesystem.writeFile({
      directory: Directory.Data,
      path: `${root}/flashcard/styles.css`,
      data: BUILTIN_CARD_CSS,
      recursive: true,
      encoding: Encoding.UTF8,
    }),
    Filesystem.writeFile({
      directory: Directory.Data,
      path: `${root}/flashcard/app.js`,
      data: BUILTIN_CARD_JS,
      recursive: true,
      encoding: Encoding.UTF8,
    }),
    Filesystem.writeFile({
      directory: Directory.Data,
      path: `${root}/media/badge.svg`,
      data: sampleBadgeSvg,
      recursive: true,
      encoding: Encoding.UTF8,
    }),
  ]);
}

export async function initSample(): Promise<void> {
  await initDatabase();

  const existingSubjects = await db.query.subjects.findMany({
    where: eq(subjectsTable.id, 'test-sub'),
  });

  // Try syncing from local dev server if reachable; otherwise ensure built-in sample files exist.
  const syncedFromLan = await copyFromServer(
    { directory: Directory.Data, path: 'subjects/test_sub/' },
    DEV_LAN_SERVER_URL,
  );

  if (!syncedFromLan) {
    let hasAlgorithmFile = false;
    try {
      const listing = await Filesystem.readdir({
        directory: Directory.Data,
        path: 'subjects/test_sub',
      });
      hasAlgorithmFile = listing.files.some((f) => f.name === 'algorithm.js');
    } catch {
      hasAlgorithmFile = false;
    }

    if (!hasAlgorithmFile) {
      await seedBuiltInFallbackSubject();
    }
  }

  if (existingSubjects.length === 0) {
    await db
      .insert(subjectsTable)
      .values({
        id: 'test-sub',
        name: 'Core Concepts',
        description: 'Local sample deck running in an isolated algorithm worker.',
        root: 'subjects/test_sub',
        timeProportion: 1,
        sessionProportion: 1,
        lambda: 0.5,
        sessionDurationMs: 15 * 60_000,
      })
      .onConflictDoNothing();
  }
}