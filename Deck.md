# Deck Creation Documentation

This specification describes how to build, bundle, test, and package a **Quadsort Deck** so both human developers and AI coding assistants can produce fully compatible decks on the first try.

---

## 1. File Structure

A deck is packaged either as a `.zip` archive (with or without a single top-level wrapper directory) or served from a local HTTP directory listing for development testing.

```text
deck_root/
├── metadata.json                # Required — deck identity, version, and initial state object
├── algorithm.js                 # Required — bundled Web Worker scheduling script
├── <name>.sqlite | .sqlite3 | .db  # Required — local SQLite 3 database
├── models/                      # Required — card templates (arbitrarily nested subfolders allowed)
│   ├── shared.css               # Optional — shared styles referenced via `../shared.css`
│   ├── shared.js                # Optional — shared script referenced via `../shared.js`
│   └── <model-folder>/          # Recursive paths allowed (e.g. `models/audio/quiz/`)
│       ├── front.html           # Entry HTML (checked in order: front.html, app.html, index.html)
│       ├── back.html            # Optional — enables 3D two-sided flip cards when present
│       ├── *.css                # Inlined automatically when linked via `<link rel="stylesheet">`
│       └── *.js                 # Loaded automatically when linked via `<script src="...">`
├── media/                       # Optional — static assets (images, audio, fonts, JSON, etc.)
└── settings/ (or dashboard/)    # Optional — full-page deck dashboard / settings webapp
    ├── index.html               # Entry HTML (checked in order: index.html, app.html, front.html)
    ├── *.css
    └── *.js
```

### Installing `@quadsort/deck-sdk`
The SDK is structured as an installable npm package (`@quadsort/deck-sdk`) exposing:
- `@quadsort/deck-sdk` (or `@quadsort/deck-sdk/algorithm`) — Typed Web Worker bridge (`createWorkerBridge`, `createSqlProxy`, Drizzle `sqlite-proxy` adapter).
- `@quadsort/deck-sdk` (or `@quadsort/deck-sdk/iframe`) — Typed iframe bridges for card templates (`createCardBridge`) and `/settings` dashboards (`createSettingsBridge`).
- `@quadsort/deck-sdk` (or `@quadsort/deck-sdk/config`) — `defineDeckConfig()` helper and TypeScript types for `quadsort.config.ts`.
- `@quadsort/deck-sdk/build` — Programmatic Node.js `buildDeck()`, `validateBuiltDeck()`, and `packageDeckZip()` APIs.
- `@quadsort/deck-sdk/dev` — Programmatic Node.js `startDevServer()` API.
- `quadsort-deck` CLI binary — `quadsort-deck dev` (interactive 3-tab workbench with HMR) and `quadsort-deck build` (`dist-deck/` + `deck.zip`).

### Validation Rules on `.zip` Import
- **Required**: `metadata.json`, `algorithm.js`, one `.sqlite`/`.sqlite3`/`.db` file at the deck root, and a `models/` directory containing at least one file.
- **No `models/` depth restriction**: `models/` can be nested recursively; any path can be returned in `card.versoPath`.
- **Unsafe paths rejected**: Entries containing `..` segments are rejected. `__MACOSX/`, `.DS_Store`, and `Thumbs.db` are ignored automatically.
- **Large `media/` folders**: Core files (`metadata.json`, `algorithm.js`, DB, `models/`, `settings/`) install immediately so the deck is usable right away; `media/` extracts asynchronously in the background.

---

## 2. `metadata.json` Contract

`metadata.json` must be a valid JSON object at the deck root.

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string` | Yes | Non-empty display name shown in the Decks list and study header. |
| `description` | `string` | Yes | Short description of the deck (may be empty string `""`). |
| `version` | `string \| number` | Yes | Deck version string (e.g. `"1.0.0"`). Numbers are coerced to strings. |
| `baseState` | `object` | Yes | Initial JSON object stored in the host database's `state` column (`state` or `base_state` are also accepted aliases). |
| `id` | `string` | No | Optional slug identifier used for deduplication and in-place overwrites on reimport. |

```json
{
  "id": "music-ear-training",
  "name": "Music Ear Training",
  "description": "Interval, chord, and progression recognition with adaptive scheduling.",
  "version": "1.0.0",
  "baseState": {
    "dailyNewLimit": 15,
    "autoPlayAudio": true,
    "difficulty": "standard"
  }
}
```

---

## 3. Database (`.sqlite` / `.db`)

- Each deck ships its own SQLite 3 database file (`.sqlite`, `.sqlite3`, or `.db`) at the deck root.
- The host app **never inspects or imposes a schema** on this database—only your `algorithm.js` worker and optional `settings/` dashboard query it via the `sql` bridge action.
- Any `run` (write) query automatically schedules a debounced save back to persistent storage.
- **Deck-level settings** do **not** need a table in your `.sqlite` file; store them in the host's persisted `state` JSON object (initialized from `metadata.json`'s `baseState`, readable/writable from both `algorithm.js` and `settings/`).

### Supported SQL Methods

| `method` | Returns | Typical Use |
| --- | --- | --- |
| `'all'` | `unknown[][]` (positional rows) | `SELECT ...` returning multiple rows |
| `'get'` | `unknown[] \| undefined` (single positional row) | `SELECT ... LIMIT 1` or aggregates |
| `'values'` | `unknown[][]` (positional rows) | Drizzle ORM `sqlite-proxy` compatibility |
| `'run'` | `[]` | `INSERT`, `UPDATE`, `DELETE`, `CREATE TABLE` |

> Always use parameterized queries (`?` placeholders with `params` array). Supported parameter types are `string`, `number` (finite), `boolean` (converted to `1`/`0`), `Uint8Array`, and `null`.

### Using Drizzle ORM (`drizzle-orm/sqlite-proxy`)

The worker bridge exposes a built-in `bridge.sql` proxy (also available standalone via `createSqlProxy`) with a `drizzleCallback` adapter ready for Drizzle ORM:

```ts
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import * as schema from './schema';
import { createWorkerBridge } from '@quadsort/deck-sdk';

const bridge = createWorkerBridge({ /* handlers */ });
const db = drizzle(bridge.sql.drizzleCallback, { schema });
```

---

## 4. Algorithm Web Worker (`algorithm.js`)

`algorithm.js` is executed by the host inside an isolated **Web Worker** created from a `Blob` URL.

> **Important bundling rule**: Because `algorithm.js` runs from a `Blob` URL without a module resolver, **bundle it into a single standalone JavaScript file** (e.g., via `esbuild`, `vite`, or `rollup` with `format: 'iife'`) with all dependencies (including `algorithm-bridge.ts` and `drizzle-orm`) inlined.

Use `src/algorithm-bridge.ts` to handle the messaging protocol safely.

### Message Protocol Reference

#### Host → Worker

1. **`state`** (push notification — no response expected)
   Sent immediately on worker startup **and** again whenever the deck's `/settings` dashboard updates the deck's persisted `state`.
   ```ts
   {
     action: 'state',
     payload: {
       bridgeId: string,
       subjectId: string,
       state: Record<string, unknown>,
     }
   }
   ```

2. **`urgency`** (RPC — expects response `{ urgency: number }` or `number`)
   Called by the host's Deficit Round Robin session scheduler to adjust priority across multiple active decks.
   - `< 0`: Deck is currently ineligible (e.g., no due cards).
   - `0` to `1`: Lower priority.
   - `> 1`: Boosted urgency.

3. **`queue`** (RPC — expects response `{ queue: DeckCard[] }` or `DeckCard[]`)
   Requests the next cards to preload and display.
   ```ts
   // Request payload
   { limit?: number } // User-configurable preload buffer size (default: 3)
   ```
   **Card shape (`DeckCard`)**:
   ```ts
   {
     id?: string,                    // Strongly recommended: stable unique ID for zero-reload preloading
     title?: string,                 // Optional label shown in sorted history
     versoPath: string,              // Relative to deck root, e.g. "models/flashcard"
     data: Record<string, unknown>,  // Card content passed to front/back iframes
     state: Record<string, unknown>, // Card-level state passed to front/back iframes
     endState?: Record<string, unknown>,
   }
   ```
   > **Preloading contract**: The host preloads and prerenders all `limit` cards behind the top card. As each card is reviewed, the host requests a fresh `queue` with `limit` and appends only cards whose key (`card.id` or `card.data.id`) is not already queued. Returning stable `id`s guarantees zero iframe reloads and instant transitions.

4. **`review`** (RPC — expects response `{ ok: true, ... }`)
   Sent after the user swipes or rates a card.
   ```ts
   // Request payload
   {
     card: DeckCard,       // Includes any `endState` reported by the card iframe before review
     rating: 1 | 2 | 3 | 4,// 1 = Again, 2 = Hard, 3 = Good, 4 = Easy (mapped from swipe direction in app preferences)
     flipped: boolean,     // True if a two-sided card was flipped at least once
     isFlipped: boolean,   // True if the back side was facing up when rated
     flipCount: number,    // Number of flips performed on this card
     hasBack: boolean,     // True if the model has a `back.html`
   }
   ```

5. **`volume`** (push notification — no response expected)
   Sent **only when the host transitions between muted (`true`) and unmuted/sound (`false`)**. The exact numeric volume level is intentionally never exposed.
   ```ts
   {
     action: 'volume',
     payload: {
       muted: boolean, // true = muted, false = sound enabled
     }
   }
   ```

#### Worker → Host (via `bridge.requestHost`)

Every outgoing message from the worker must include `bridge: bridgeId` (handled automatically by `createWorkerBridge`, which waits for `ready` before sending).

| Action | Payload | Response |
| --- | --- | --- |
| `'sql'` | `{ sql: string, params?: unknown[], method?: 'run' \| 'all' \| 'get' \| 'values' }` | Rows (`unknown[][]`, `unknown[]`, or `[]`) |
| `'updateState'` / `'setState'` | `{ state: Record<string, unknown> }` | `{ ok: true, state }` |
| `'patchState'` | `{ patch: Record<string, unknown> }` | `{ ok: true, state }` |
| `'volume'` / `'getVolume'` | `{}` | `{ muted: boolean }` |

#### RPC Response & Error Envelope
- **Success**: `{ action: 'response', requestId, payload, bridge }`
- **Error**: `{ action: 'response', requestId, error: 'Error message', bridge }` (top-level `error` field—handled automatically by `createWorkerBridge`).

### Complete `algorithm.js` Example

```ts
import { createWorkerBridge, type DeckCard } from '@quadsort/deck-sdk';

interface DeckState {
  dailyNewLimit: number;
  autoPlayAudio: boolean;
}

const bridge = createWorkerBridge<DeckState>({
  autoAttach: true,

  onState({ state }) {
    // Runs on startup AND whenever the user updates settings in `/settings`
    console.log('Deck state updated:', state);
  },

  onVolume({ muted }) {
    // Fires ONLY when switching between muted (true) and sound (false)
    console.log('Host audio muted:', muted);
  },

  async onUrgency() {
    const row = await bridge.sql.get('SELECT COUNT(*) FROM cards WHERE due_at <= ?', [Date.now()]);
    const dueCount = Number(row?.[0] ?? 0);
    return { urgency: dueCount > 0 ? 1.2 : 0.6 };
  },

  async onQueue({ limit = 3 }) {
    const { muted } = await bridge.getVolume(); // Query current mute state on demand
    const rows = await bridge.sql.all(
      'SELECT id, front, back, audio, reps, model FROM cards ORDER BY due_at ASC LIMIT ?',
      [limit],
    );
    const deckState = bridge.getState();

    const queue: DeckCard[] = rows.map((row) => ({
      id: String(row[0]),
      title: String(row[1]),
      versoPath: String(row[5] || 'models/flashcard'),
      data: {
        id: String(row[0]),
        front: String(row[1]),
        back: String(row[2]),
        audio: row[3] ? String(row[3]) : null,
      },
      state: {
        reps: Number(row[4] || 0),
        autoPlayAudio: Boolean(deckState.autoPlayAudio) && !muted,
      },
    }));

    return { queue };
  },

  async onReview({ card, rating, flipped }) {
    const id = card.id ?? String(card.data.id ?? '');
    if (!id) return { ok: false };

    const intervalsMs: Record<1 | 2 | 3 | 4, number> = {
      1: 60_000,
      2: 5 * 60_000,
      3: 30 * 60_000,
      4: 2 * 60 * 60_000,
    };

    const delta = rating === 1 ? 0 : 1;
    await bridge.sql.run(
      'UPDATE cards SET reps = reps + ?, due_at = ? WHERE id = ?',
      [delta, Date.now() + intervalsMs[rating], id],
    );

    return { ok: true, rating, flipped };
  },
});
```

---

## 5. Card Templates (`models/**`)

Cards render inside sandboxed iframes:
- **Browser web**: Served via the `/sw-data.js` Service Worker under `/__data__/__card__/<id>.html` with `sandbox="allow-scripts allow-forms allow-same-origin"`.
- **Native mobile (iOS / Android)**: Loaded from an in-memory `Blob` URL with `sandbox="allow-scripts allow-forms"`.

### Single-Sided vs. Two-Sided Flip Cards
- **Single-sided card**: Folder contains `front.html`, `app.html`, or `index.html` (and **no** `back.html`). Renders one interactive iframe.
- **Two-sided flip card**: Folder contains a front entry (`front.html`, `app.html`, or `index.html`) **and** `back.html`.
  - The host renders two iframes (one on each face of a 3D flippable card).
  - Clicking non-interactive areas inside either iframe flips the full card automatically.
  - Add `data-no-flip` to any custom element inside a two-sided card that should handle clicks without triggering a flip (native `button`, `a`, `input`, `textarea`, `select`, `label`, `audio`, `video`, `[role="button"]` are already excluded).
  - Both sides receive a `flipped` event whenever the card flips.

### Asset Resolution & Media Loading
1. **Local CSS & JS (DOM-parsed, confined to deck root)**:
   - `<link rel="stylesheet" href="...">` referencing local files is read and inlined into `<style>` tags so relative CSS `url(...)` rules resolve against `<base href>` (`media/`).
   - `<script src="...">` referencing local files is served directly through `/__data__/...` on browser web (preserving real filenames in DevTools and relative ES module `import`s) and safely inlined on native mobile / fallback environments.
   - Bounded `../` relative paths are supported up to **2 ancestor directories** above the HTML folder, strictly confined inside `deck_root/` (e.g. `../shared.css` or `../../common/theme.css`).
2. **Static media via `<base href>`**:
   - The host injects `<base href="...">` pointing to `deck_root/media/` (served natively via Capacitor on mobile and via the `/__data__/` Service Worker from IndexedDB in browser).
   - Reference any file inside `media/` directly by its path relative to `media/`:
     ```html
     <img src="diagrams/chord-c.svg" alt="C Major" />
     <audio src="clips/interval-5th.mp3" controls></audio>
     ```
   - Dynamic `fetch('clips/interval-5th.mp3')` or `new Audio('clips/interval-5th.mp3')` inside your scripts also resolve against `media/` automatically.

### Using `@quadsort/deck-sdk` in Cards

```ts
import { createCardBridge } from '@quadsort/deck-sdk';

interface CardData {
  front: string;
  back: string;
  audio?: string | null;
}

interface CardState {
  reps: number;
  autoPlayAudio: boolean;
}

const card = createCardBridge<CardData, CardState>({
  async onState({ data, state, side }) {
    document.getElementById('front')!.textContent = data.front;
    const backEl = document.getElementById('back');
    if (backEl) backEl.textContent = data.back;

    if (side === 'front' && state.autoPlayAudio && data.audio) {
      const { muted } = await card.getVolume();
      if (!muted) {
        new Audio(data.audio).play().catch(() => {});
      }
    }
  },
  onFlipped({ isFlipped }) {
    console.log('Card is now showing:', isFlipped ? 'back' : 'front');
  },
  onVolume({ muted }) {
    // Fires ONLY when host switches between muted and sound
    document.querySelectorAll('audio, video').forEach((el) => {
      (el as HTMLMediaElement).muted = muted;
    });
  },
});

// 1. Flip a two-sided card programmatically
document.getElementById('flipBtn')?.addEventListener('click', () => {
  card.haptic('light');
  void card.flip(); // or card.flip('back') / card.flip(true)
});

// 2. Allow dragging the card out from a specific handle inside the iframe
//    (Sets `touch-action: none` and hands off pointer tracking to the host app)
const headerEl = document.getElementById('dragHandle');
if (headerEl) {
  card.bindDragHandle(headerEl);
}
// Or call manually on pointerdown:
// el.addEventListener('pointerdown', (e) => card.startDrag(e));

// 3. Trigger mobile haptic feedback ('light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error' | 'selection' | { type: 'vibrate', duration: 30 })
document.getElementById('checkBtn')?.addEventListener('click', () => {
  card.haptic('success');
});

// 4. Trigger swipe & review programmatically (rating 1..4 or 'left' | 'down' | 'right' | 'up')
document.querySelectorAll<HTMLButtonElement>('[data-rating]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const rating = Number(btn.dataset.rating) as 1 | 2 | 3 | 4;
    void card.sort(rating);
  });
});

// Optional: record custom answer metrics before swiping (delivered to algorithm.js as `review.card.endState`)
// await card.updateEndState({ userTyped: 'G4', responseMs: 1420 }, 'G4 (1.4s)');
```

#### Card Bridge API Summary

| Method | Raw `postMessage` Action | Description |
| --- | --- | --- |
| `card.ready` | — | `Promise<CardStatePayload>` resolving once the host sends the initial `state`. |
| `card.onState(fn)` | incoming `state` | Subscribes to card context (`cardId`, `subjectId`, `subjectName`, `side`, `hasBack`, `isFlipped`, `hasFlipped`, `data`, `state`). |
| `card.onFlipped(fn)` | incoming `flipped` | Subscribes to flip notifications (`isFlipped`, `hasFlipped`, `flipCount`, `side`). |
| `card.flip(force?)` | `flip` (`{ flipped? \| toSide? }`) | Flips a two-sided card (pass `boolean` or `'front' \| 'back'` to force a side, or omit to toggle). |
| `card.startDrag(eventOrPos)` | `dragStart` (`{ x, y, pointerId?, pointerType? }`) | Starts a card swipe drag from inside the iframe; the host takes over `pointermove` and `pointerup` tracking immediately. Use `touch-action: none` on draggable regions. |
| `card.bindDragHandle(el, opts?)` | `dragStart` | Convenience helper that sets `touch-action: none` and forwards `pointerdown` on `el` to `card.startDrag`. |
| `card.haptic(input?)` | `haptic` (`{ type, style?, notificationType?, duration? }`) | Triggers native Capacitor Haptics on mobile (`light`, `medium`, `heavy`, `success`, `warning`, `error`, `selection`, or `{ type: 'vibrate', duration }`), respecting the user's haptics setting. |
| `card.getVolume()` | `volume` / `getVolume` | Queries the host's current audio mute state (`Promise<{ muted: boolean }>`). Exact numeric volume is never exposed. |
| `card.onVolume(fn)` | incoming `volume` | Subscribes to mute state transitions (fires **only** when switching between muted and sound). |
| `card.getStylesheet()` | `stylesheet` / `getStylesheet` | Fetches the active shared stylesheet (`{ presetId, tokens, customCss, css }`). |
| `card.onStylesheet(fn)` | incoming `stylesheet` | Subscribes to live shared stylesheet updates whenever the user edits colors/CSS in Settings. |
| `card.updateEndState(endState, summary?)` | `updateState` | Merges `endState` into `card.endState` (sent to `algorithm.js` on review) and sets optional short bucket `summary`. |
| `card.sort(ratingOrDir)` | `sort` | Animates the card off the pile and triggers review (`1 \| 2 \| 3 \| 4` or `'left' \| 'down' \| 'right' \| 'up'`). |
| `card.review({ rating?, direction?, endState?, autoSwipe? })` | `review` | Sends a review directly to `algorithm.js` (set `autoSwipe: true` to also swipe the card away). |
| `card.getState()` | `getState` | Explicitly fetches the latest card context from the host. |

#### Detailed Iframe Event Reference (Raw `postMessage`)

If you are not using `iframe-bridge.ts`, you can post events directly via `window.parent.postMessage(...)`. Including `card: cardId` is recommended (and optional—the host also identifies the owning card from `event.source`).

1. **Flip card (`flip` / `card:flip`)**
   ```js
   // Toggle front <-> back
   window.parent.postMessage({ card: cardId, action: 'flip', payload: {} }, '*');
   // Force a specific side
   window.parent.postMessage({ card: cardId, action: 'flip', payload: { toSide: 'back' } }, '*');
   // Or boolean: { flipped: true | false }
   ```
   If `requestId` is provided, replies `{ ok: boolean, hasBack: boolean, isFlipped: boolean, hasFlipped: boolean, flipCount: number }`.

2. **Start card swipe drag (`dragStart` / `drag:start`)**
   Lets designated regions inside an interactive iframe initiate a normal host card drag. Set `touch-action: none` on the draggable element so mobile browsers do not cancel the gesture to scroll.
   ```js
   handleEl.style.touchAction = 'none';
   handleEl.addEventListener('pointerdown', (e) => {
     if (e.button !== 0 && e.pointerType === 'mouse') return;
     window.parent.postMessage({
       card: cardId,
       action: 'dragStart',
       payload: {
         x: e.clientX,             // iframe-local coordinates (converted to host viewport automatically)
         y: e.clientY,
         pointerId: e.pointerId,
         pointerType: e.pointerType,
       },
     }, '*');
   });
   ```
   - Once received, the host disables pointer events on the iframe and tracks `pointermove` and `pointerup` directly on the main window (with an automatic touch-capture relay fallback on mobile WebViews).
   - Pass `coordinateSpace: 'host'` only if you already converted coordinates to host viewport space.

3. **Haptic feedback (`haptic` / `haptics` / `vibrate`)**
   Available in both **card** iframes and **`/settings`** dashboards. Uses native `@capacitor/haptics` on iOS/Android with a `navigator.vibrate` fallback on mobile web, and automatically respects the user's **Haptic feedback** app preference.
   ```js
   // Impact: 'light' | 'medium' | 'heavy'
   window.parent.postMessage({ action: 'haptic', payload: { type: 'impact', style: 'medium' } }, '*');
   // Notification: 'success' | 'warning' | 'error'
   window.parent.postMessage({ action: 'haptic', payload: { type: 'notification', notificationType: 'success' } }, '*');
   // Selection tick: 'selection' | 'selectionStart' | 'selectionChanged' | 'selectionEnd'
   window.parent.postMessage({ action: 'haptic', payload: { type: 'selection' } }, '*');
   // Timed vibration (clamped 10–1000 ms)
   window.parent.postMessage({ action: 'haptic', payload: { type: 'vibrate', duration: 35 } }, '*');
   ```

4. **Volume / Mute state (`volume` / `getVolume`)**
   Available in **algorithm workers**, **card iframes**, and **`/settings` dashboards**.
   - **Pull (ask current state)**: Send `{ action: 'volume', requestId, payload: {} }` (plus `bridge: bridgeId` in workers or `card: cardId` in cards). Host replies `{ muted: boolean }`.
   - **Push (listen for transitions)**: Host automatically sends `{ action: 'volume', payload: { muted: boolean } }` **only when switching between muted (`true`) and sound (`false`)**—exact numeric volume levels are never sent.

---

## 6. Deck Dashboard / Settings (`settings/` or `dashboard/`)

An optional full-screen webapp placed in `settings/` (preferred) or `dashboard/` with an entry file (`index.html`, `app.html`, or `front.html`). When present, Quadsort displays a **Dashboard** button on the deck card, in the dev server panel, and in the study top bar.

Unlike card iframes, the settings webapp allows natural scrolling and has direct access to both the deck's persisted `state` in the host database **and** the deck's local `.sqlite` database.

### Using `@quadsort/deck-sdk` in `/settings`

```ts
import { createSettingsBridge } from '@quadsort/deck-sdk';

interface DeckState {
  dailyNewLimit: number;
  autoPlayAudio: boolean;
}

const settings = createSettingsBridge<DeckState>({
  async onState({ subjectName, version, state }) {
    document.getElementById('title')!.textContent = `${subjectName} (v${version})`;
    (document.getElementById('limit') as HTMLInputElement).value = String(state.dailyNewLimit ?? 15);
    (document.getElementById('autoplay') as HTMLInputElement).checked = Boolean(state.autoPlayAudio);

    // Query deck's local SQLite database for dashboard statistics
    const stats = await settings.sql.get('SELECT COUNT(*), COALESCE(SUM(reps), 0) FROM cards');
    document.getElementById('stats')!.textContent = `${stats?.[0] ?? 0} cards · ${stats?.[1] ?? 0} reviews`;
  },
});

document.getElementById('saveBtn')!.addEventListener('click', async () => {
  const dailyNewLimit = Number((document.getElementById('limit') as HTMLInputElement).value);
  const autoPlayAudio = (document.getElementById('autoplay') as HTMLInputElement).checked;

  // Persists to the host SQLite `subjects.stateJson` column AND pushes live `state` to algorithm.js
  await settings.patchState({ dailyNewLimit, autoPlayAudio });

  // Optional: ask host to refresh preloaded cards if this deck is currently active
  await settings.refreshQueue();
});
```

#### Settings Bridge API Summary

| Method | Description |
| --- | --- |
| `settings.ready` | `Promise<DeckSettingsStatePayload>` resolving once initial deck metadata & state arrive. |
| `settings.onState(fn)` | Called on initial load and after every state update (`subjectId`, `subjectName`, `description`, `version`, `root`, `isTestDeck`, `state`). |
| `settings.getState()` | Fetches the latest persisted JSON `state` from the host. |
| `settings.setState(nextState)` / `updateState(nextState)` | Replaces the entire persisted `state` object in the host DB and notifies the live `algorithm.js` worker. |
| `settings.patchState(patch)` | Shallow-merges `patch` into the persisted `state` object and notifies the live `algorithm.js` worker. |
| `settings.sql` | Direct SQL proxy (`run`, `all`, `get`, `values`, `drizzleCallback`) against the deck's `.sqlite` database. |
| `settings.refreshQueue()` | Refreshes the active card queue if this deck is currently on screen. |
| `settings.haptic(input?)` | Triggers native mobile haptic feedback (`light`, `medium`, `heavy`, `success`, `warning`, `error`, `selection`, or `{ type: 'vibrate', duration }`). |
| `settings.getVolume()` / `settings.onVolume(fn)` | Queries current `{ muted: boolean }` state and subscribes to muted ↔ sound transitions. |
| `settings.getStylesheet()` / `settings.onStylesheet(fn)` | Reads or subscribes to live updates of the host's shared stylesheet and design tokens. |

---

## 7. Shared Editable Stylesheet & Visual Coherence

To keep deck cards and `/settings` dashboards visually coherent with the main Quadsort app (including light/dark presets and user-customized colors), Quadsort maintains a **single shared stylesheet** editable by the user under **Settings → Appearance and shared stylesheet**.

### How Injection & Live Updates Work
1. **Automatic injection**: Before your deck's own `<link>` and `<style>` tags, the host injects `<style id="quadsort-shared-theme">` into `<head>` (immediately after `<base>`) and tags `<html>` with `data-qs-context="card"` or `data-qs-context="settings"`.
2. **Cascade-friendly**: Because the shared stylesheet appears first in `<head>`, your deck inherits matching background, text, font, and color tokens automatically while remaining free to override any selector in its own CSS.
3. **Zero-reload live sync**: Whenever the user switches theme presets, tweaks colors/radius, or edits Custom CSS in Settings, the host updates `<style id="quadsort-shared-theme">` live inside every mounted card and `/settings` iframe automatically—even if the deck does not use `iframe-bridge.ts`.

### Available CSS Custom Properties (`:root`)

| CSS Variable | Default (`Paper`) | Intended Use |
| --- | --- | --- |
| `--qs-bg` | `#F7F7F5` | Outer app / `/settings` canvas background |
| `--qs-surface` | `#FFFFFF` | Card face & elevated panel surface |
| `--qs-surface-muted` | `#F1F1ED` | Subtle inset panels, segmented controls, hover fills |
| `--qs-border` | `#E5E5E0` | Hairline borders and dividers |
| `--qs-text` | `#141413` | Primary foreground ink |
| `--qs-text-muted` | `#63635E` | Secondary captions, hints, metadata |
| `--qs-accent` | `#141413` | Primary interactive accent / CTA background |
| `--qs-accent-text` | `#FFFFFF` | Foreground ink on top of `--qs-accent` |
| `--qs-danger` | `#B42318` | Destructive actions / "Again" (Rating 1) tone |
| `--qs-warning` | `#B45309` | Caution / "Hard" (Rating 2) tone |
| `--qs-success` | `#047857` | Correct / "Good" (Rating 3) tone |
| `--qs-info` | `#1D4ED8` | Informational / "Easy" (Rating 4) tone |
| `--qs-radius` | `16px` | Base panel/card corner radius (`--qs-radius-sm`, `--qs-radius-lg` derived automatically) |
| `--qs-font-display` | `"Plus Jakarta Sans", ...` | Headings and card prompts |
| `--qs-font-sans` | `"DM Sans", ...` | Body UI copy |
| `--qs-font-mono` | `"JetBrains Mono", ...` | Metrics, shortcuts, code, phonetic/numeric readouts |

### Optional Shared Utility Classes
Decks can also opt into lightweight classes bundled in the shared stylesheet:
- Surfaces & layout: `.qs-surface`, `.qs-surface-muted`, `.qs-card`, `.qs-panel`, `.qs-divider`
- Typography: `.qs-heading`, `.qs-muted`, `.qs-mono`
- Interactive controls (44px touch-safe): `.qs-btn`, `.qs-btn-primary`, `.qs-input`

### Example Card CSS Using Shared Tokens

```css
body {
  margin: 0;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--qs-surface);
  color: var(--qs-text);
  font-family: var(--qs-font-sans);
}

.prompt {
  font-family: var(--qs-font-display);
  font-size: 1.5rem;
  font-weight: 600;
}

.hint {
  color: var(--qs-text-muted);
  font-size: 0.875rem;
}

.answer-box {
  background: var(--qs-surface-muted);
  border: 1px solid var(--qs-border);
  border-radius: var(--qs-radius-sm);
  padding: 12px 14px;
}
```

### Programmatic Token Access (Canvas / SVG / Charts)
If your card or `/settings` dashboard draws onto `<canvas>` or dynamic charts and needs raw hex values, use `getStylesheet()` or `onStylesheet()` (or `getComputedStyle(document.documentElement).getPropertyValue('--qs-accent')`):

```ts
const { tokens } = await card.getStylesheet();
ctx.strokeStyle = tokens.accent;

card.onStylesheet(({ tokens: nextTokens }) => {
  redrawCanvas(nextTokens);
});
```

---

## 8. Building & Packaging with `@quadsort/deck-sdk`

Instead of hand-wiring Rollup/esbuild configs and zipping files manually, use the `@quadsort/deck-sdk` npm package and its `quadsort-deck build` CLI. It works with **any frontend framework** (Vanilla TS/JS, React, Vue, Svelte, Solid, Preact, etc.) and CSS tooling (Tailwind CSS v4/v3, PostCSS, Sass, CSS Modules) by leveraging your project's own Vite plugins while automatically enforcing every Quadsort runtime constraint.

### Recommended Deck Source Project Architecture

```text
my-deck/
├── package.json                  # Standard npm project (vite, framework plugins, @quadsort/deck-sdk)
├── metadata.json                 # Required — deck identity, version, and baseState
├── database.sqlite               # Required — any *.sqlite, *.sqlite3, or *.db at root (or in db/)
├── vite.config.ts                # Optional — standard Vite plugins (React, Vue, Svelte, Tailwind, aliases)
├── quadsort.config.ts            # Optional — custom paths, zip name, hooks, or custom bundler
├── media/                        # Optional — static assets copied verbatim to dist-deck/media/
└── src/
    ├── algorithm.ts              # Required — Web Worker entry (or algorithm.ts at root)
    ├── models/                   # Required — each folder with an entry HTML becomes a card model
    │   ├── flashcard/
    │   │   ├── front.html        # Entry HTML (front.html, app.html, or index.html)
    │   │   ├── front.tsx         # Imported via <script type="module" src="./front.tsx">
    │   │   ├── back.html         # Optional — enables 2-sided 3D flip card
    │   │   └── back.tsx
    │   └── audio/
    │       └── quiz/             # Arbitrary nesting supported!
    │           ├── app.html
    │           └── main.ts
    └── settings/                 # Optional — full-page deck dashboard webapp
        ├── index.html            # Entry HTML (index.html, app.html, or front.html)
        └── main.tsx
```

> **Flat layout also supported**: If you prefer not to use a `src/` folder, place `algorithm.ts`, `models/`, and `settings/` directly at the project root—the builder auto-detects both layouts.

### Setup (`package.json`)

Install `@quadsort/deck-sdk` directly from this repository's `sdk` branch (automatically built and published with only the SDK package—excluding the main Quadsort app):

```bash
# Always pull the latest built SDK from the `sdk` branch
npm install github:<owner>/<repo>#sdk

# Or pin an immutable release tag matching deck-sdk/package.json's version
npm install github:<owner>/<repo>#sdk-v0.1.0
```

Then install `vite` and whichever framework/CSS plugins your deck uses:

```json
{
  "name": "my-quadsort-deck",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "quadsort-deck dev",
    "build": "quadsort-deck build"
  },
  "dependencies": {
    "@quadsort/deck-sdk": "github:<owner>/<repo>#sdk",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@tailwindcss/vite": "^4.0.0",
    "@vitejs/plugin-react": "^4.3.0",
    "tailwindcss": "^4.0.0",
    "typescript": "^5.7.0",
    "vite": "^6.0.0"
  }
}
```

### Configuring Frameworks & Tailwind (`vite.config.ts` or `quadsort.config.ts`)

Because `quadsort-deck build` resolves **your project's own installed `vite`**, you never have to worry about SDK version mismatches or hardcoded framework support:

1. **Vanilla TS/JS/CSS**: Zero config required—just run `npx quadsort-deck build`.
2. **Standard `vite.config.ts`** (recommended for React, Vue, Svelte, Tailwind, path aliases):
   ```ts
   // vite.config.ts
   import { defineConfig } from 'vite';
   import react from '@vitejs/plugin-react'; // or @vitejs/plugin-vue, @sveltejs/vite-plugin-svelte, etc.
   import tailwindcss from '@tailwindcss/vite';

   export default defineConfig({
     plugins: [react(), tailwindcss()],
   });
   ```
   `quadsort-deck build` automatically loads `plugins`, `resolve` (aliases), `css`, `define`, and `esbuild`/`oxc` options from `vite.config.{ts,mts,mjs,js}` while overriding `base`, output paths, and chunking rules for Quadsort compatibility.

3. **Optional `quadsort.config.ts`** (for custom paths, hooks like seeding SQLite before build, inline Vite options, or non-Vite bundlers):
   ```ts
   // quadsort.config.ts
   import { defineDeckConfig } from '@quadsort/deck-sdk';
   import vue from '@vitejs/plugin-vue';
   import tailwindcss from '@tailwindcss/vite';

   export default defineDeckConfig({
     outDir: 'dist-deck',
     zipFile: 'deck.zip', // or 'my-deck.zip', or false to skip zipping
     vite: {
       plugins: [vue(), tailwindcss()],
     },
     hooks: {
       async beforeBuild({ rootDir }) {
         // Optional: generate or refresh database.sqlite right before packaging
       },
     },
   });
   ```

4. **Using a Non-Vite Bundler (`bundler: 'custom'`)**:
   If you prefer Webpack, Parcel, Rspack, or prebuilt static HTML, set `bundler: 'custom'` and provide a `customBuild({ rootDir, outDir, metadata, copyStaticAssets })` function in `quadsort.config.ts`. The CLI will still run full Quadsort compliance validation and package `deck.zip` for you.

### Running the Build CLI

```bash
# Build current directory -> ./dist-deck/ and ./deck.zip
npx quadsort-deck build

# Build a specific deck directory with custom output options
npx quadsort-deck build ./my-deck --out dist-deck --zip my-deck.zip

# Build unpacked dist-deck/ only (skip .zip for fast dev-server iteration)
npx quadsort-deck build --no-zip --no-minify
```

| CLI Flag | Default | Description |
| --- | --- | --- |
| `[rootDir]` | `.` (cwd) | Root directory of the deck source project. |
| `--out, -o <dir>` | `dist-deck` | Output directory for the unpacked Quadsort deck. |
| `--zip, -z <file>` | `deck.zip` | Output path for the importable `.zip` archive. |
| `--no-zip` | `false` | Build `dist-deck/` only without writing a `.zip` file. |
| `--config, -c <file>` | auto-detected | Explicit path to `quadsort.config.{ts,mjs,js,cjs}`. |
| `--no-minify` | `false` | Keep readable unminified JS/CSS for debugging. |
| `--quiet, -q` | `false` | Suppress non-error logs. |

### What `quadsort-deck build` Guarantees Automatically
1. **Standalone IIFE `algorithm.js`**: Bundles `src/algorithm.ts` (including `@quadsort/deck-sdk`, `drizzle-orm`, etc.) into a single self-contained IIFE file with zero external `import` statements, ready for Quadsort's `Blob` URL Web Worker.
2. **Cross-platform self-contained card & settings bundles (Web + Native iOS/Android)**:
   - Builds every discovered HTML entry under `models/**` and `settings/` with `base: './'`, single-chunk output (no cross-chunk relative `import` statements that would break when Capacitor inlines `<script>` tags into a `Blob` document on mobile), and colocated `./<entry>.bundle.js` + `./<entry>.bundle.css` at depth `0` (so deeply nested models never exceed Quadsort's 2-level `../` confinement rule).
   - Inlines JS/CSS-imported images/fonts/SVGs as data URIs so they never collide with Quadsort's `<base href="media/">`, while leaving runtime references to `media/` intact.
   - Preserves classic non-module `<script src="./local.js">` / `<link rel="stylesheet" href="./local.css">` files for vanilla decks.
3. **Built-in Quadsort Validation**: Verifies `metadata.json` schema, standalone `algorithm.js`, root `.sqlite`/`.db` presence, `models/` entries, and every HTML `<script>`/`<link>` path before writing `deck.zip`.
4. **Clean `deck.zip` Packaging**: Writes POSIX-normalized paths at the archive root, ignores `.DS_Store`/`Thumbs.db`/`__MACOSX`, deflates code/DB files, and stores already-compressed media files efficiently.

### Interactive Development Workbench (`quadsort-deck dev`)

Run `quadsort-deck dev` (or `npm run dev`) to launch a local Vite-powered developer workbench using the **exact same folder architecture** (`metadata.json`, `src/models/**`, `src/settings/`, `media/`, and your `vite.config.ts` / `quadsort.config.ts`):

```bash
# Start workbench at http://localhost:4173/ with live HMR
npx quadsort-deck dev

# Custom port, LAN host, or auto-open browser
npx quadsort-deck dev ./my-deck --port 4200 --host 0.0.0.0 --open
```

| Dev Flag | Default | Description |
| --- | --- | --- |
| `[rootDir]` | `.` (cwd) | Root directory of the deck source project. |
| `--port, -p <num>` | `4173` | Port for the Vite dev server and workbench UI. |
| `--host [addr]` | `localhost` | Interface to bind (`--host` without value binds `0.0.0.0`). |
| `--open` | `false` | Automatically open the workbench in your browser. |
| `--config, -c <file>` | auto-detected | Explicit path to `quadsort.config.{ts,mjs,js,cjs}`. |

The workbench renders your card and dashboard entries inside iframes **identically to Quadsort**—with `<base href>` pointing to `media/`, `#quadsort-shared-theme` injected at the top of `<head>`, flip-tap and touch-drag relay helpers, zero-race `bridgeReady` state delivery, and **full Vite HMR** (React Fast Refresh, Vue SFC HMR, Svelte HMR, Tailwind live updates):

1. **Cards tab (`Algorithm` & `Test Data` modes)**:
   - **Algorithm mode** *(default when `src/algorithm.{ts,js}` exists)*: Spawns your real `algorithm` entry as a Vite-transpiled module Web Worker, calls `queue({ limit })` and `urgency`, routes card `versoPath` to the matching model under `models/**`, injects the real `card.data` & `card.state` into Front/Back iframes, and calls your real `review` handler when you swipe or click a rating (`1–4`). Step through queued cards (`Prev` / `Next` / card selector), restart the worker, inspect Front + Back side by side, or click **Save to Test Data** to snapshot any live card payload for offline/edge-case tweaking. Editing `algorithm.*` automatically reloads the worker and refreshes the queue.
   - **Test Data mode**: Manually pick any discovered model under `models/**` and edit/push custom `card.data` & `card.state` JSON (persisted per model in `localStorage`)—useful when designing card UIs before your algorithm or database is ready.
   - **Live Resizable Card Viewport**: Drag the left, right, bottom, or bottom-right corner handles on the card (in either 3D Card or Front + Back mode) to test responsive layouts without reloading iframes, type exact `W × H` pixel sizes or click **Swap** (portrait/landscape) in the toolbar, or double-click any resize handle to reset to `390 × 620`.
2. **Dashboard tab**: Run your `settings/` (or `dashboard/`) webapp with live persisted `state` updates (`getState`, `updateState`, `patchState`), `refreshQueue` (which re-fetches from the live algorithm worker), and real or mocked SQL queries (`settings.sql.*`).
3. **Host & Theme tab**: Live-edit the shared stylesheet (4 Quadsort presets, all 12 `--qs-*` color tokens, corner radius, and Custom CSS—applied live to **both** the dev workbench chrome and every iframe as `#quadsort-shared-theme`), switch **SQL Backend** between **Real SQLite** (runs queries against a safe temporary copy of your deck's `.sqlite`/`.db` file via Node's built-in `node:sqlite` or `sql.js`, with a **Reset DB** button and auto-reset when the source file changes—never mutating your original file) and **Mock Rules** (regex-matched JSON rows), configure **Algorithm Queue Limit**, toggle host audio mute (`volume` events), toggle haptics, simulate RPC latency, customize card viewport presets, and edit persisted deck `state`.
4. **Bridge Console (docked beside iframes)**: Live inspector of every incoming/outgoing `postMessage`, Worker RPC (`state`, `urgency`, `queue`, `review`, `sql`), and iframe event with `All` / `Card` / `Worker` / `Dashboard` / `Errors` filters, expandable JSON payloads, and a **Send** composer to inject custom host events into any iframe.

### Rapid Testing with Quadsort's Dev Server Panel
1. Build unpacked output: `npx quadsort-deck build --no-zip`
2. Serve `dist-deck/` with any static HTTP server exposing directory listings (e.g., `npx http-server ./dist-deck -p 8081 --cors` or `python3 -m http.server 8081`).
3. In Quadsort, open **Decks → Dev server testing**, enter your server URL, click **Pull from server**, and click **Start test session** (or **Dashboard** to test `/settings`).
4. Toggle **Sync media folder in background** off after the first pull to re-pull code/DB changes near-instantly while keeping cached media intact.

### Importing `deck.zip` in Quadsort
Open **Decks → Import deck archive**, select the generated `deck.zip`, and enable **Overwrite existing deck** when updating an already-imported deck in place.

