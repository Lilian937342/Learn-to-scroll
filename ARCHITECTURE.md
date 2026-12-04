# Quadsort Architecture Guide

A concise map of how Quadsort is structured, how decks, workers, SQLite, and iframes talk to each other, and where to make changes when adapting the app.

---

## 1. High-Level Data Flow

```text
Deck .zip
  └─▶ deckImporter.ts
        ├─▶ deckStorage.ts        (Extracts webapps + algorithm.js to Capacitor Filesystem / IndexedDB)
        ├─▶ deckSqlitePool.ts     (Mounts per-subject database.db in @capacitor-community/sqlite / sql.js)
        └─▶ subjectRepository.ts  (Inserts Subject row + state_json into main Drizzle SQLite DB)

Subject (active)
  └─▶ algorithmRuntime.ts  ◀── requestId RPC ──▶  workers/algorithmWorker.ts
        │   • db:query / db:result  (scoped to that subject's database.db)
        │   • state:update          (persisted to main DB subjects.state_json)
        ▼
  getQueue() -> { subfolder, data }[]
        │
        ▼
  sessionSelector.ts  ──▶  Scroll-Algo-Tester (scroll-scheduler: selectNextDeck)
        │                  Uses FSRS-7 eligibility + DRR deficit (sessionTime, proportion, lambda)
        ▼
  useSubjects.ts ──▶ useInfiniteDeck.ts ──▶ DeckView.vue / CardStack.vue / SwipeCard.vue
                                                              └─▶ MiniAppFrame.vue
                                                                    ▲
                                                                    │ MessageChannel (iframeBridge.ts)
                                                                    ▼
                                                              Local <subfolder>/index.html
                                                              (window.QuadsortBridge)
```

---

## 2. Project Layout

| Directory / File | Responsibility |
| --- | --- |
| `src/main.ts` | Bootstraps native Capacitor shell, hardware back navigation, SQLite DB, and hydrates settings, deck, and subjects. |
| `src/router/index.ts` | Vue Router routes: `/` (`DeckView`), `/decks` (`DecksView`), `/settings` (`SettingsView`). |
| `src/views/` | Top-level screens: card sorting arena (`DeckView.vue`), ZIP import & scheduler controls (`DecksView.vue`), preferences (`SettingsView.vue`). |
| `src/components/` | `CardStack.vue` & `SwipeCard.vue` (4-way touch/pointer gestures), `MiniAppFrame.vue` (sandboxed local iframe host), `BucketPanel.vue` (sorted piles). |
| `src/composables/` | Reactive singletons: `useSubjects.ts` (subjects + scheduler state), `useInfiniteDeck.ts` (active card pile + buckets), `useSettings.ts`, `useSwipeGesture.ts`. |
| `src/db/` | Main app SQLite (`client.ts`, `sqliteAdapter.ts`, `schema.ts`, `migrations.ts`), Drizzle repositories (`repositories/`), and per-deck isolated SQLite pool (`deckSqlitePool.ts`). |
| `src/services/` | Core business logic: `deckImporter.ts`, `deckStorage.ts`, `algorithmRuntime.ts`, `sessionSelector.ts`, `iframeBridge.ts`, `sampleDeckBuilder.ts`, `navigation.ts`, `capacitor.ts`. |
| `src/workers/algorithmWorker.ts` | Isolated Module Web Worker executing each subject's `algorithm.js` with databaseless Drizzle `.toSQL()` + `requestId`-correlated SQL/state RPC. |
| `public/mini-apps/shared/bridge.js` | Shared script injected into local deck webapps exposing `window.QuadsortBridge`. |

---

## 3. Deck `.zip` Structure

Every imported deck archive must follow this layout (a single top-level wrapper folder is stripped automatically):

```text
my-deck.zip
├── metadata.json       # { "name": "...", "description": "...", "state": { ... }, "estimatedCardSeconds": 30 }
├── algorithm.js        # ES module exporting a default class with getQueue() and review(payload)
├── database.db         # Standard SQLite 3 database (.db, .sqlite, or .sqlite3)
└── <subfolder>/        # One or more multi-file mini webapps
    ├── index.html
    ├── styles.css
    └── app.js
```

### `algorithm.js` Contract (Runs in Web Worker)

```js
export default class DeckAlgorithm {
  constructor({ state, metadata, updateState, querySql, qb, db, drizzleOrm }) {
    this.state = state;
    this.updateState = updateState; // async (nextState) => void
    this.querySql = querySql;       // async ({ sql, params }, method) => { rows, rawRows }
    this.qb = qb;                   // Databaseless Drizzle QueryBuilder (.toSQL())
    this.db = db;                   // Drizzle sqlite-proxy backed by querySql RPC
    this.drizzleOrm = drizzleOrm;   // { sqliteTable, text, integer, real, eq, asc, desc, sql }
  }

  async getQueue() {
    // Build parameterized SQL with Drizzle .toSQL()
    const q = this.qb.select().from(itemsTable).limit(20).toSQL();
    const { rows } = await this.querySql(q, 'all');
    return rows.map((row) => ({
      subfolder: row.subfolder, // matches <subfolder>/index.html in the zip
      data: { itemId: row.id, ...JSON.parse(row.payload_json) },
    }));
  }

  async review(payload) {
    // Update deck's database.db via querySql(..., 'run') and persist subject state:
    await this.updateState({ ...this.state, lastReviewedAt: Date.now() });
    return { ok: true };
  }
}
```

---

## 4. Communication Bridges

### A. Worker ↔ Host RPC (`algorithmWorker.ts` ↔ `algorithmRuntime.ts`)
All messages are correlated with a `requestId` and cloned to plain JSON objects before `postMessage`:
- **Host → Worker**: `algo:init`, `algo:getQueue`, `algo:review` → replies with `algo:result`.
- **Worker → Host**:
  - `db:query` (`{ requestId, sql, params, method }`) → executed exclusively against that subject's own `database.db` → `db:result` (`{ requestId, ok, rows, rawRows }`).
  - `state:update` (`{ requestId, state }`) → saved to `subjects.state_json` in the main DB → `state:result`.

### B. Iframe ↔ Host Bridge (`bridge.js` ↔ `iframeBridge.ts` ↔ `MiniAppFrame.vue`)
Each iframe connects over a dedicated `MessageChannel` (`quadsort:ready` → `quadsort:connect` transferring `port2`). Inside any deck webapp:
- `await window.QuadsortBridge.requestContext()` → returns `{ data, state, subject }` for the current card.
- `await window.QuadsortBridge.review(payload)` → forwards `payload` to the subject's worker `algorithm.review(payload)` and returns `{ result, state }`.
- `window.QuadsortBridge.requestSort('up' | 'right' | 'down' | 'left')` → triggers a card swipe in the host.
- `window.QuadsortBridge.updateState(summary, data)` → updates card summary metadata.
- `window.QuadsortBridge.haptic('light' | 'medium')` → triggers Capacitor Haptics.

---

## 5. How to Adapt & Extend

### Working with the `Scroll-Algo-Tester` Submodule Locally
- `.gitmodules` points `packages/Scroll-Algo-Tester` to your repo. Locally run:
  ```bash
  git submodule update --init --recursive
  npm install
  ```
- `vite.config.ts` and `tsconfig.json` resolve `'scroll-scheduler'` from `packages/Scroll-Algo-Tester/src/index.ts` **first**, falling back to the gitignored `.submodules/Scroll-Algo-Tester/src/index.ts` only when the submodule isn't checked out.
- **To change how sessions are selected or sliced**: edit `src/services/sessionSelector.ts` (the single adapter calling `selectNextDeck()`). Right now it maps each active subject to a `SchedulerDeck` and slices cards across DRR steps; you can change it to serve one full `selectedDeck` session at a time or pass per-subject `sessionTime` / `timeProportion` / `maxNewPerDay` fields.

### Extending the Main Database Schema
1. Add columns or tables in `src/db/schema.ts` (Drizzle `sqliteTable`).
2. Add the corresponding `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE` SQL in `src/db/migrations.ts`.
3. Expose queries via `src/db/repositories/subjectRepository.ts` or `cardRepository.ts`.

### Adding New Iframe Bridge Events
1. Add the helper method in `public/mini-apps/shared/bridge.js`.
2. Add the message union & validator in `src/services/iframeBridge.ts` (`parseIframeMessage` / `HostToIframeMessage`).
3. Handle the message in `src/components/MiniAppFrame.vue` (`onMessage`).

### Running on Mobile (Capacitor)
- Web preview uses `sql.js` + IndexedDB; native iOS/Android automatically switches to `@capacitor-community/sqlite` + `@capacitor/filesystem` + `Capacitor.convertFileSrc()` (zero code changes needed).
- Build and sync native projects with:
  ```bash
  npm run cap:sync
  npm run cap:open:android
  ```
