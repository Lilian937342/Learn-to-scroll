import JSZip from 'jszip';
import { getSqlJs } from '@/db/deckSqlitePool';

interface SampleItemSeed {
  id: string;
  subfolder: string;
  dueAt: number;
  reps: number;
  ease: number;
  payload: Record<string, unknown>;
}

interface SampleDeckSpec {
  filename: string;
  metadata: Record<string, unknown>;
  items: SampleItemSeed[];
  algorithmSource: string;
  webapps: Record<string, { html: string; css: string; js: string }>;
}

const SHARED_ALGORITHM_JS = `// Isolated Worker Deck Algorithm
// Uses a databaseless Drizzle QueryBuilder (.toSQL() -> { sql, params })
// over the requestId-correlated querySql() Worker RPC bridge.

export default class DeckAlgorithm {
  constructor({ state, metadata, updateState, querySql, qb, drizzleOrm }) {
    this.state = state || { reviewedCount: 0, streak: 0, lastReviewedId: null };
    this.metadata = metadata || {};
    this.updateState = updateState;
    this.querySql = querySql;
    this.qb = qb;
    this.drizzleOrm = drizzleOrm;

    if (drizzleOrm) {
      const { sqliteTable, text, integer, real } = drizzleOrm;
      this.itemsTable = sqliteTable('items', {
        id: text('id').primaryKey(),
        subfolder: text('subfolder').notNull(),
        due_at: integer('due_at').notNull(),
        reps: integer('reps').notNull(),
        ease: real('ease').notNull(),
        payload_json: text('payload_json').notNull(),
      });
    }
  }

  async getQueue() {
    const query =
      this.qb && this.itemsTable && this.drizzleOrm
        ? this.qb
            .select()
            .from(this.itemsTable)
            .orderBy(this.drizzleOrm.asc(this.itemsTable.due_at), this.drizzleOrm.asc(this.itemsTable.reps))
            .limit(24)
            .toSQL()
        : {
            sql: 'SELECT id, subfolder, due_at, reps, ease, payload_json FROM items ORDER BY due_at ASC, reps ASC LIMIT ?',
            params: [24],
          };

    const { rows } = await this.querySql(query, 'all');

    return rows.map((row) => {
      let payload = {};
      try {
        payload = JSON.parse(String(row.payload_json || '{}'));
      } catch {
        payload = {};
      }
      return {
        subfolder: String(row.subfolder),
        data: {
          ...payload,
          itemId: String(row.id),
          reps: Number(row.reps || 0),
          ease: Number(row.ease || 2.5),
          dueAt: Number(row.due_at || 0),
        },
      };
    });
  }

  async review(payload) {
    const itemId = payload && typeof payload.itemId === 'string' ? payload.itemId : null;
    const rating = payload && typeof payload.rating === 'string' ? payload.rating : 'good';

    if (!itemId) {
      return { updated: false, reason: 'Missing itemId' };
    }

    const selectQuery =
      this.qb && this.itemsTable && this.drizzleOrm
        ? this.qb
            .select({ reps: this.itemsTable.reps, ease: this.itemsTable.ease })
            .from(this.itemsTable)
            .where(this.drizzleOrm.eq(this.itemsTable.id, itemId))
            .limit(1)
            .toSQL()
        : {
            sql: 'SELECT reps, ease FROM items WHERE id = ? LIMIT 1',
            params: [itemId],
          };
    const { rows } = await this.querySql(selectQuery, 'get');
    const existing = rows[0] || { reps: 0, ease: 2.5 };

    const prevReps = Number(existing.reps || 0);
    const prevEase = Number(existing.ease || 2.5);

    let nextReps = prevReps + 1;
    let nextEase = prevEase;
    let intervalMinutes = 10;

    if (rating === 'again') {
      nextReps = 0;
      nextEase = Math.max(1.3, prevEase - 0.2);
      intervalMinutes = 2;
    } else if (rating === 'hard') {
      nextEase = Math.max(1.3, prevEase - 0.1);
      intervalMinutes = Math.max(5, Math.round(8 * nextEase));
    } else if (rating === 'easy') {
      nextEase = Math.min(3.2, prevEase + 0.15);
      intervalMinutes = Math.round(30 * nextEase * Math.max(1, nextReps));
    } else {
      intervalMinutes = Math.round(15 * nextEase * Math.max(1, nextReps));
    }

    const nextDueAt = Date.now() + intervalMinutes * 60 * 1000;

    await this.querySql(
      {
        sql: 'UPDATE items SET reps = ?, ease = ?, due_at = ? WHERE id = ?',
        params: [nextReps, Number(nextEase.toFixed(2)), nextDueAt, itemId],
      },
      'run',
    );

    const nextState = {
      ...this.state,
      reviewedCount: Number(this.state.reviewedCount || 0) + 1,
      streak: rating === 'again' ? 0 : Number(this.state.streak || 0) + 1,
      lastReviewedId: itemId,
      lastRating: rating,
      lastReviewedAt: Date.now(),
    };
    this.state = nextState;
    await this.updateState(nextState);

    return {
      updated: true,
      itemId,
      rating,
      nextReps,
      nextEase: Number(nextEase.toFixed(2)),
      nextDueAt,
    };
  }
}
`;

const FLASHCARD_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Recall Card</title>
    <link rel="stylesheet" href="./styles.css" />
  </head>
  <body>
    <main class="shell">
      <header class="meta-bar">
        <span id="subjectLabel" class="subject">Deck</span>
        <span id="metaLine" class="meta">Loading…</span>
      </header>

      <section class="prompt-area">
        <p id="kickerText" class="kicker"></p>
        <h1 id="frontText" class="front">Loading card…</h1>
        <p id="readingText" class="reading"></p>

        <div id="answerBlock" class="answer hidden">
          <div class="divider"></div>
          <p id="backText" class="back"></p>
          <p id="noteText" class="note"></p>
        </div>
      </section>

      <footer class="controls">
        <button type="button" id="revealBtn" class="reveal-btn">Show answer</button>
        <div id="gradeRow" class="grade-row hidden">
          <button type="button" class="grade-btn again" data-rating="again" data-dir="left">Again</button>
          <button type="button" class="grade-btn hard" data-rating="hard" data-dir="down">Hard</button>
          <button type="button" class="grade-btn good" data-rating="good" data-dir="right">Good</button>
          <button type="button" class="grade-btn easy" data-rating="easy" data-dir="up">Easy</button>
        </div>
      </footer>
    </main>

    <script defer src="../bridge.js"></script>
    <script defer src="./app.js"></script>
  </body>
</html>
`;

const FLASHCARD_CSS = `* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

html,
body {
  height: 100%;
  background: #ffffff;
  color: #141413;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
  overflow: hidden;
}

.shell {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 100%;
  padding: 20px;
  gap: 16px;
}

.meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  color: #63635e;
}

.subject {
  font-weight: 600;
  color: #141413;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.prompt-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
}

.kicker {
  font-size: 12px;
  color: #63635e;
}

.front {
  font-size: 30px;
  font-weight: 600;
  line-height: 1.18;
  letter-spacing: -0.025em;
  color: #141413;
}

.reading {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  color: #63635e;
}

.answer {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.divider {
  height: 1px;
  background: #eaeae5;
  margin-bottom: 4px;
}

.back {
  font-size: 18px;
  font-weight: 600;
  line-height: 1.35;
  color: #141413;
}

.note {
  font-size: 14px;
  line-height: 1.5;
  color: #52524e;
}

.hidden {
  display: none !important;
}

.controls {
  padding-top: 8px;
}

.reveal-btn {
  width: 100%;
  min-height: 48px;
  border: none;
  border-radius: 14px;
  background: #141413;
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.grade-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}

.grade-btn {
  min-height: 46px;
  border-radius: 12px;
  border: 1px solid #e5e5e0;
  background: #f7f7f5;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.grade-btn.again { color: #b91c1c; background: #fef2f2; border-color: #fecaca; }
.grade-btn.hard { color: #b45309; background: #fffbeb; border-color: #fde68a; }
.grade-btn.good { color: #047857; background: #ecfdf5; border-color: #a7f3d0; }
.grade-btn.easy { color: #1d4ed8; background: #eff6ff; border-color: #bfdbfe; }
`;

const FLASHCARD_JS = `(function () {
  var subjectEl = document.getElementById('subjectLabel');
  var metaEl = document.getElementById('metaLine');
  var kickerEl = document.getElementById('kickerText');
  var frontEl = document.getElementById('frontText');
  var readingEl = document.getElementById('readingText');
  var answerEl = document.getElementById('answerBlock');
  var backEl = document.getElementById('backText');
  var noteEl = document.getElementById('noteText');
  var revealBtn = document.getElementById('revealBtn');
  var gradeRow = document.getElementById('gradeRow');
  var gradeBtns = document.querySelectorAll('.grade-btn');

  var cardData = null;
  var submitting = false;

  function renderContext(ctx) {
    if (!ctx) return;
    cardData = ctx.data || {};
    var state = ctx.state || {};
    var subject = ctx.subject || {};

    if (subjectEl) subjectEl.textContent = subject.name || 'Deck';
    if (metaEl) {
      metaEl.textContent =
        'Reps ' + (cardData.reps || 0) + ' · Streak ' + (state.streak || 0);
    }
    if (kickerEl) kickerEl.textContent = cardData.kicker || '';
    if (frontEl) frontEl.textContent = cardData.front || 'Untitled card';
    if (readingEl) readingEl.textContent = cardData.reading || '';
    if (backEl) backEl.textContent = cardData.back || '';
    if (noteEl) noteEl.textContent = cardData.note || '';

    if (window.QuadsortBridge) {
      window.QuadsortBridge.reportState(
        (cardData.front || 'Card') + ' · reps ' + (cardData.reps || 0),
        { itemId: cardData.itemId, reps: cardData.reps || 0 }
      );
    }
  }

  if (revealBtn) {
    revealBtn.addEventListener('click', function () {
      revealBtn.classList.add('hidden');
      if (answerEl) answerEl.classList.remove('hidden');
      if (gradeRow) gradeRow.classList.remove('hidden');
      if (window.QuadsortBridge) {
        window.QuadsortBridge.triggerHaptic('light');
      }
    });
  }

  gradeBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (submitting || !cardData || !window.QuadsortBridge) return;
      submitting = true;
      var rating = btn.getAttribute('data-rating') || 'good';
      var dir = btn.getAttribute('data-dir') || 'right';

      window.QuadsortBridge.review({
        itemId: cardData.itemId,
        rating: rating,
      })
        .then(function () {
          window.QuadsortBridge.reportState('Reviewed · ' + rating, {
            itemId: cardData.itemId,
            rating: rating,
          });
          window.QuadsortBridge.requestSort(dir);
        })
        .catch(function () {
          submitting = false;
        });
    });
  });

  function loadContext() {
    if (!window.QuadsortBridge || !window.QuadsortBridge.requestContext) return;
    window.QuadsortBridge.requestContext().then(renderContext);
  }

  if (window.QuadsortBridge) {
    window.QuadsortBridge.onMessage(function (msg) {
      if (msg.type === 'host:init') {
        loadContext();
      }
    });
    loadContext();
  }
})();
`;

const CHOICE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Choice Check</title>
    <link rel="stylesheet" href="./styles.css" />
  </head>
  <body>
    <main class="shell">
      <header class="meta-bar">
        <span id="subjectLabel" class="subject">Deck</span>
        <span id="metaLine" class="meta">Loading…</span>
      </header>

      <section class="body">
        <p id="kickerText" class="kicker"></p>
        <h1 id="questionText" class="question">Loading prompt…</h1>
        <div id="optionsList" class="options"></div>
      </section>

      <footer id="feedbackBar" class="feedback">Select the best answer to record a review.</footer>
    </main>

    <script defer src="../bridge.js"></script>
    <script defer src="./app.js"></script>
  </body>
</html>
`;

const CHOICE_CSS = `* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

html,
body {
  height: 100%;
  background: #ffffff;
  color: #141413;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
  overflow: hidden;
}

.shell {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 100%;
  padding: 20px;
  gap: 14px;
}

.meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  color: #63635e;
}

.subject {
  font-weight: 600;
  color: #141413;
}

.meta {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-variant-numeric: tabular-nums;
}

.body {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
}

.kicker {
  font-size: 12px;
  color: #63635e;
}

.question {
  font-size: 20px;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: -0.015em;
}

.options {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 4px;
}

.option-btn {
  min-height: 46px;
  padding: 10px 14px;
  border-radius: 12px;
  border: 1px solid #e5e5e0;
  background: #f7f7f5;
  color: #141413;
  font-size: 14px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.option-btn.is-correct {
  border-color: #a7f3d0;
  background: #ecfdf5;
  color: #047857;
}

.option-btn.is-wrong {
  border-color: #fecaca;
  background: #fef2f2;
  color: #b91c1c;
}

.feedback {
  font-size: 12px;
  color: #63635e;
  border-top: 1px solid #f0f0ec;
  padding-top: 10px;
}
`;

const CHOICE_JS = `(function () {
  var subjectEl = document.getElementById('subjectLabel');
  var metaEl = document.getElementById('metaLine');
  var kickerEl = document.getElementById('kickerText');
  var questionEl = document.getElementById('questionText');
  var optionsEl = document.getElementById('optionsList');
  var feedbackEl = document.getElementById('feedbackBar');

  var cardData = null;
  var answered = false;

  function renderContext(ctx) {
    if (!ctx) return;
    cardData = ctx.data || {};
    var state = ctx.state || {};
    var subject = ctx.subject || {};

    if (subjectEl) subjectEl.textContent = subject.name || 'Deck';
    if (metaEl) metaEl.textContent = 'Reviewed ' + (state.reviewedCount || 0);
    if (kickerEl) kickerEl.textContent = cardData.kicker || 'Quick check';
    if (questionEl) questionEl.textContent = cardData.question || 'Select an option';

    if (optionsEl) {
      optionsEl.textContent = '';
      var options = Array.isArray(cardData.options) ? cardData.options : [];
      options.forEach(function (label, index) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'option-btn';
        btn.textContent = String(label);
        btn.addEventListener('click', function () {
          handlePick(index, btn);
        });
        optionsEl.appendChild(btn);
      });
    }
  }

  function handlePick(index, btn) {
    if (answered || !cardData || !window.QuadsortBridge) return;
    answered = true;
    var correct = Number(cardData.answerIndex) === index;
    btn.classList.add(correct ? 'is-correct' : 'is-wrong');

    if (feedbackEl) {
      feedbackEl.textContent = correct
        ? 'Correct — recorded review in deck SQLite.'
        : 'Incorrect — scheduled for earlier review.';
    }

    window.QuadsortBridge.triggerHaptic(correct ? 'medium' : 'light');
    window.QuadsortBridge.review({
      itemId: cardData.itemId,
      rating: correct ? 'good' : 'again',
    }).then(function () {
      window.setTimeout(function () {
        window.QuadsortBridge.requestSort(correct ? 'right' : 'left');
      }, 450);
    });
  }

  function loadContext() {
    if (!window.QuadsortBridge || !window.QuadsortBridge.requestContext) return;
    window.QuadsortBridge.requestContext().then(renderContext);
  }

  if (window.QuadsortBridge) {
    window.QuadsortBridge.onMessage(function (msg) {
      if (msg.type === 'host:init') {
        loadContext();
      }
    });
    loadContext();
  }
})();
`;

function buildSampleSpecs(): SampleDeckSpec[] {
  const now = Date.now();

  return [
    {
      filename: 'japanese-core-deck.zip',
      metadata: {
        name: 'Japanese Core',
        description: 'Essential vocabulary flashcards and quick recall checks.',
        version: '1.0.0',
        estimatedCardSeconds: 20,
        defaultProportion: 1.5,
        baseState: {
          reviewedCount: 0,
          streak: 0,
          lastReviewedId: null,
        },
      },
      items: [
        {
          id: 'jp-1',
          subfolder: 'flashcard',
          dueAt: now - 60_000,
          reps: 0,
          ease: 2.5,
          payload: {
            kicker: 'Vocabulary · N5',
            front: '木漏れ日',
            reading: 'komorebi',
            back: 'Sunlight filtering through tree leaves',
            note: 'Combines 木 (tree), 漏れ (leak through), and 日 (sunlight).',
          },
        },
        {
          id: 'jp-2',
          subfolder: 'choice',
          dueAt: now - 50_000,
          reps: 0,
          ease: 2.5,
          payload: {
            kicker: 'Meaning check · N5',
            question: 'What does 図書館 (toshokan) mean?',
            options: ['Train station', 'Library', 'Bookstore'],
            answerIndex: 1,
          },
        },
        {
          id: 'jp-3',
          subfolder: 'flashcard',
          dueAt: now - 40_000,
          reps: 0,
          ease: 2.5,
          payload: {
            kicker: 'Verb · N5',
            front: '調べる',
            reading: 'shiraberu',
            back: 'To look up, investigate, or examine',
            note: 'Commonly used when researching references or checking facts.',
          },
        },
        {
          id: 'jp-4',
          subfolder: 'flashcard',
          dueAt: now - 30_000,
          reps: 0,
          ease: 2.5,
          payload: {
            kicker: 'Expression · Everyday',
            front: 'なるほど',
            reading: 'naruhodo',
            back: 'I see / that makes sense',
            note: 'Signals genuine understanding when someone explains an idea.',
          },
        },
      ],
      algorithmSource: SHARED_ALGORITHM_JS,
      webapps: {
        flashcard: { html: FLASHCARD_HTML, css: FLASHCARD_CSS, js: FLASHCARD_JS },
        choice: { html: CHOICE_HTML, css: CHOICE_CSS, js: CHOICE_JS },
      },
    },
    {
      filename: 'design-systems-deck.zip',
      metadata: {
        name: 'Design Systems',
        description: 'Spacing, contrast, and mobile ergonomics drills.',
        version: '1.0.0',
        estimatedCardSeconds: 25,
        defaultProportion: 1,
        baseState: {
          reviewedCount: 0,
          streak: 0,
          lastReviewedId: null,
        },
      },
      items: [
        {
          id: 'ds-1',
          subfolder: 'choice',
          dueAt: now - 55_000,
          reps: 0,
          ease: 2.5,
          payload: {
            kicker: 'Touch ergonomics',
            question: 'What is the recommended minimum touch target size on mobile?',
            options: ['28 × 28 px', '36 × 36 px', '44 × 44 px'],
            answerIndex: 2,
          },
        },
        {
          id: 'ds-2',
          subfolder: 'flashcard',
          dueAt: now - 45_000,
          reps: 0,
          ease: 2.5,
          payload: {
            kicker: 'Geometry rule',
            front: 'Concentric corner radius',
            reading: 'r_inner = r_outer − padding',
            back: 'Match inner card curvature to the parent container minus padding',
            note: 'Prevents awkward optical pinching where nested surfaces meet.',
          },
        },
        {
          id: 'ds-3',
          subfolder: 'choice',
          dueAt: now - 35_000,
          reps: 0,
          ease: 2.5,
          payload: {
            kicker: 'Animation budget',
            question: 'Which CSS properties animate purely on the GPU compositor?',
            options: ['top and left', 'transform and opacity', 'width and margin'],
            answerIndex: 1,
          },
        },
      ],
      algorithmSource: SHARED_ALGORITHM_JS,
      webapps: {
        flashcard: { html: FLASHCARD_HTML, css: FLASHCARD_CSS, js: FLASHCARD_JS },
        choice: { html: CHOICE_HTML, css: CHOICE_CSS, js: CHOICE_JS },
      },
    },
  ];
}

async function createSqliteBytesForItems(items: SampleItemSeed[]): Promise<Uint8Array> {
  const SQL = await getSqlJs();
  const db = new SQL.Database();
  try {
    db.run(`
      CREATE TABLE items (
        id TEXT PRIMARY KEY NOT NULL,
        subfolder TEXT NOT NULL,
        due_at INTEGER NOT NULL,
        reps INTEGER NOT NULL DEFAULT 0,
        ease REAL NOT NULL DEFAULT 2.5,
        payload_json TEXT NOT NULL
      );
    `);

    const stmt = db.prepare(
      'INSERT INTO items (id, subfolder, due_at, reps, ease, payload_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    try {
      for (const item of items) {
        stmt.run([
          item.id,
          item.subfolder,
          item.dueAt,
          item.reps,
          item.ease,
          JSON.stringify(item.payload),
        ]);
      }
    } finally {
      stmt.free();
    }

    return db.export();
  } finally {
    db.close();
  }
}

export async function buildSampleDeckZips(): Promise<Array<{ filename: string; blob: Blob }>> {
  const specs = buildSampleSpecs();
  const outputs: Array<{ filename: string; blob: Blob }> = [];

  for (const spec of specs) {
    const zip = new JSZip();
    const dbBytes = await createSqliteBytesForItems(spec.items);

    zip.file('metadata.json', JSON.stringify(spec.metadata, null, 2));
    zip.file('algorithm.js', spec.algorithmSource);
    zip.file('database.db', dbBytes);

    for (const [folder, assets] of Object.entries(spec.webapps)) {
      zip.file(`${folder}/index.html`, assets.html);
      zip.file(`${folder}/styles.css`, assets.css);
      zip.file(`${folder}/app.js`, assets.js);
    }

    const blob = await zip.generateAsync({ type: 'blob' });
    outputs.push({ filename: spec.filename, blob });
  }

  return outputs;
}
