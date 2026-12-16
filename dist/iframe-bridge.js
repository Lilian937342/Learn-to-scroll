/**
 * Quadsort Deck SDK — Iframe Bridges (`iframe-bridge.ts`)
 *
 * Provides two typed bridges for deck HTML/JS webapps rendered inside Quadsort iframes:
 *
 * 1. `createCardBridge()` — For card templates under `models/<model>/` (`app.html`, `index.html`,
 *    `front.html`, and optional `back.html`).
 *    - Receives card `data`, `state`, `side`, `flipped`, `volume`, and `stylesheet` events from the host
 *    - Triggers card `flip`, hands off swipe drags via `startDrag` / `bindDragHandle`,
 *      triggers native mobile `haptic` feedback, queries `getVolume()` / `getStylesheet()`,
 *      reports `endState` / summary, submits `review`, or triggers swipe `sort`
 *
 * 2. `createSettingsBridge()` — For deck dashboards under `settings/` (or `dashboard/`).
 *    - Receives deck metadata, persisted JSON `state`, `volume`, and `stylesheet` events from the host
 *    - Reads, replaces (`setState` / `updateState`), or merges (`patchState`) the deck's `state` in SQLite
 *    - Queries the deck's local `.sqlite` database directly (`sql` proxy + Drizzle ORM adapter)
 *    - Requests a live queue reload (`refreshQueue`), queries `getVolume()` / `getStylesheet()`, and triggers `haptic`
 */
function isPlainRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function toErrorMessage(error) {
    if (error instanceof Error)
        return error.message;
    if (typeof error === 'string')
        return error;
    try {
        return JSON.stringify(error);
    }
    catch {
        return String(error);
    }
}
function createRequestId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
function normalizeHapticPayload(input) {
    if (!input)
        return { type: 'impact', style: 'light' };
    if (typeof input === 'string') {
        if (input === 'success' || input === 'warning' || input === 'error') {
            return { type: 'notification', notificationType: input };
        }
        if (input === 'selection') {
            return { type: 'selection' };
        }
        return { type: 'impact', style: input };
    }
    return { ...input };
}
/**
 * Bridge for card template iframes (`models/<model>/front.html`, `back.html`, `app.html`, `index.html`).
 */
export function createCardBridge(options = {}) {
    const defaultTimeout = options.timeoutMs ?? 10_000;
    const pending = new Map();
    const stateListeners = new Set();
    const flipListeners = new Set();
    const volumeListeners = new Set();
    const stylesheetListeners = new Set();
    if (options.onState)
        stateListeners.add(options.onState);
    if (options.onFlipped)
        flipListeners.add(options.onFlipped);
    if (options.onVolume)
        volumeListeners.add(options.onVolume);
    if (options.onStylesheet)
        stylesheetListeners.add(options.onStylesheet);
    let cardId = '';
    let latestContext = null;
    let mutedState = null;
    let latestStylesheet = null;
    let isReady = false;
    let resolveReady;
    const ready = new Promise((resolve) => {
        resolveReady = resolve;
    });
    const handleMessage = (event) => {
        const msg = event.data;
        if (!isPlainRecord(msg))
            return;
        const action = typeof msg.action === 'string'
            ? msg.action
            : typeof msg.event === 'string'
                ? msg.event
                : '';
        if (!action)
            return;
        const requestId = typeof msg.requestId === 'string' ? msg.requestId : undefined;
        if (action === 'response' && requestId) {
            const waiter = pending.get(requestId);
            if (!waiter)
                return;
            clearTimeout(waiter.timeout);
            pending.delete(requestId);
            if (msg.error !== undefined && msg.error !== null && msg.error !== false) {
                waiter.reject(new Error(toErrorMessage(msg.error)));
            }
            else {
                waiter.resolve(msg.payload);
            }
            return;
        }
        const payload = isPlainRecord(msg.payload) ? msg.payload : {};
        if (action === 'state') {
            const context = payload;
            if (typeof context.cardId === 'string' && context.cardId) {
                cardId = context.cardId;
            }
            latestContext = context;
            if (!isReady && cardId) {
                isReady = true;
                resolveReady(context);
            }
            for (const listener of stateListeners) {
                listener(context);
            }
            return;
        }
        if (action === 'flipped') {
            const flipPayload = payload;
            if (latestContext) {
                latestContext = {
                    ...latestContext,
                    isFlipped: flipPayload.isFlipped,
                    hasFlipped: flipPayload.hasFlipped,
                };
            }
            for (const listener of flipListeners) {
                listener(flipPayload);
            }
            return;
        }
        if (action === 'volume') {
            const volumePayload = { muted: Boolean(payload.muted) };
            mutedState = volumePayload.muted;
            for (const listener of volumeListeners) {
                listener(volumePayload);
            }
            return;
        }
        if (action === 'stylesheet') {
            const sheetPayload = payload;
            latestStylesheet = sheetPayload;
            for (const listener of stylesheetListeners) {
                listener(sheetPayload);
            }
        }
    };
    window.addEventListener('message', handleMessage);
    try {
        window.parent?.postMessage({ action: 'bridgeReady', payload: { bridge: 'card' } }, '*');
    }
    catch {
        // Ignore cross-origin / standalone window errors
    }
    const requestHost = async (action, payload = {}, timeoutMs = defaultTimeout) => {
        if (!cardId) {
            await ready;
        }
        const requestId = createRequestId('card');
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                pending.delete(requestId);
                reject(new Error(`Card host request timed out: ${action}`));
            }, timeoutMs);
            pending.set(requestId, {
                resolve: resolve,
                reject,
                timeout,
            });
            window.parent.postMessage({
                card: cardId,
                requestId,
                action,
                payload,
            }, '*');
        });
    };
    /** Fetches the latest card context (`cardId`, `side`, `hasBack`, `isFlipped`, `data`, `state`). */
    const getState = async () => {
        const context = await requestHost('getState');
        latestContext = context;
        return context;
    };
    /**
     * Flips a two-sided card (`front.html` <-> `back.html`).
     * Pass `true`/`false` or `'back'`/`'front'` to force a specific side, or omit to toggle.
     */
    const flip = async (force) => {
        const payload = typeof force === 'boolean'
            ? { flipped: force }
            : force === 'front' || force === 'back'
                ? { toSide: force }
                : {};
        return requestHost('flip', payload);
    };
    /**
     * Hands off a pointer drag to the host card stack starting at the given position (or PointerEvent / MouseEvent / TouchEvent).
     * The host immediately tracks `pointermove` and `pointerup` so users can drag the card out from inside the iframe.
     */
    const startDrag = (input) => {
        const isTouchEvent = typeof TouchEvent !== 'undefined'
            ? input instanceof TouchEvent
            : 'touches' in input || 'changedTouches' in input;
        let payload;
        if (isTouchEvent) {
            const ev = input;
            const touch = ev.touches[0] ?? ev.changedTouches[0];
            if (!touch)
                return;
            payload = {
                x: touch.clientX,
                y: touch.clientY,
                pointerType: 'touch',
            };
        }
        else {
            const isMouseOrPointer = typeof PointerEvent !== 'undefined'
                ? input instanceof PointerEvent || input instanceof MouseEvent
                : typeof input.preventDefault === 'function';
            if (isMouseOrPointer) {
                const ev = input;
                if ('button' in ev &&
                    ev.button !== 0 &&
                    (!('pointerType' in ev) || ev.pointerType === 'mouse')) {
                    return;
                }
                payload = {
                    x: ev.clientX,
                    y: ev.clientY,
                    ...('pointerId' in ev && typeof ev.pointerId === 'number'
                        ? { pointerId: ev.pointerId }
                        : {}),
                    ...('pointerType' in ev && typeof ev.pointerType === 'string'
                        ? { pointerType: ev.pointerType }
                        : {}),
                };
            }
            else {
                const pos = input;
                const x = pos.clientX ?? pos.x;
                const y = pos.clientY ?? pos.y;
                if (typeof x !== 'number' || typeof y !== 'number')
                    return;
                payload = {
                    x,
                    y,
                    ...(typeof pos.pointerId === 'number' ? { pointerId: pos.pointerId } : {}),
                    ...(typeof pos.pointerType === 'string' ? { pointerType: pos.pointerType } : {}),
                    ...(pos.coordinateSpace ? { coordinateSpace: pos.coordinateSpace } : {}),
                };
            }
        }
        window.parent.postMessage({
            ...(cardId ? { card: cardId } : {}),
            action: 'dragStart',
            payload,
        }, '*');
    };
    /**
     * Turns any element inside the card iframe into a swipe drag handle.
     * Sets `touch-action: none` and forwards `pointerdown` to the host via `startDrag`.
     * Returns a cleanup function that removes the listener.
     */
    const bindDragHandle = (element, handleOptions = {}) => {
        const ignoreSelector = handleOptions.ignoreSelector ??
            'button,a,input,textarea,select,label,audio,video,[contenteditable="true"],[data-no-drag]';
        const previousTouchAction = element.style.touchAction;
        if (handleOptions.setTouchAction !== false) {
            element.style.touchAction = 'none';
        }
        const onPointerDown = (ev) => {
            if (ev.button !== 0 && ev.pointerType === 'mouse')
                return;
            const target = ev.target instanceof Element ? ev.target : null;
            if (target && ignoreSelector && target.closest(ignoreSelector))
                return;
            handleOptions.onDragStart?.(ev);
            startDrag(ev);
        };
        element.addEventListener('pointerdown', onPointerDown);
        return () => {
            element.removeEventListener('pointerdown', onPointerDown);
            if (handleOptions.setTouchAction !== false) {
                element.style.touchAction = previousTouchAction;
            }
        };
    };
    /**
     * Triggers native haptic feedback on mobile (Capacitor Haptics) with a gentle web vibration fallback.
     * Respects the user's app-level haptics preference.
     */
    const haptic = (input) => {
        window.parent.postMessage({
            ...(cardId ? { card: cardId } : {}),
            action: 'haptic',
            payload: normalizeHapticPayload(input),
        }, '*');
    };
    /**
     * Attaches `endState` data to this card (sent back to `algorithm.js` inside `review.card.endState`)
     * and an optional short `summary` string displayed in the host's sorted bucket panel.
     */
    const updateEndState = async (endState, summary) => {
        return requestHost('updateState', {
            endState,
            ...(summary ? { summary } : {}),
        });
    };
    /**
     * Triggers a card swipe in the host card pile (animating the card away and submitting the review).
     * Pass a numeric rating (`1 | 2 | 3 | 4`) or an explicit swipe direction (`'left' | 'down' | 'right' | 'up'`).
     */
    const sort = async (target) => {
        const payload = typeof target === 'number' ? { rating: target } : { direction: target };
        return requestHost('sort', payload);
    };
    /**
     * Submits a review directly to `algorithm.js` without requiring a drag gesture.
     * Set `autoSwipe: true` to also animate the card out of the stack.
     */
    const review = async (params) => {
        return requestHost('review', params);
    };
    /**
     * Queries the host for the current mute state (`{ muted: boolean }`).
     * Exact volume level is never exposed.
     */
    const getVolume = async () => {
        const res = await requestHost('volume');
        const muted = Boolean(res?.muted);
        mutedState = muted;
        return { muted };
    };
    /**
     * Queries the host for the active shared stylesheet CSS and design tokens.
     * Note: the host already injects `<style id="quadsort-shared-theme">` automatically.
     */
    const getStylesheet = async () => {
        const res = await requestHost('stylesheet');
        latestStylesheet = res;
        return res;
    };
    const onState = (listener) => {
        stateListeners.add(listener);
        if (latestContext)
            listener(latestContext);
        return () => {
            stateListeners.delete(listener);
        };
    };
    const onFlipped = (listener) => {
        flipListeners.add(listener);
        return () => {
            flipListeners.delete(listener);
        };
    };
    /** Subscribes to host mute transitions. Fires ONLY when muted <-> sound changes. */
    const onVolume = (listener) => {
        volumeListeners.add(listener);
        return () => {
            volumeListeners.delete(listener);
        };
    };
    /** Subscribes to live shared stylesheet updates edited in the host app. */
    const onStylesheet = (listener) => {
        stylesheetListeners.add(listener);
        if (latestStylesheet)
            listener(latestStylesheet);
        return () => {
            stylesheetListeners.delete(listener);
        };
    };
    const dispose = () => {
        window.removeEventListener('message', handleMessage);
        for (const [id, waiter] of pending) {
            clearTimeout(waiter.timeout);
            waiter.reject(new Error('Card bridge disposed'));
            pending.delete(id);
        }
        stateListeners.clear();
        flipListeners.clear();
        volumeListeners.clear();
        stylesheetListeners.clear();
    };
    return {
        ready,
        requestHost,
        getState,
        flip,
        startDrag,
        bindDragHandle,
        haptic,
        getVolume,
        getStylesheet,
        updateEndState,
        sort,
        review,
        onState,
        onFlipped,
        onVolume,
        onStylesheet,
        isMuted: () => mutedState,
        getThemeTokens: () => latestStylesheet?.tokens ?? null,
        getCardId: () => cardId,
        getContext: () => latestContext,
        dispose,
    };
}
/**
 * Bridge for deck settings/dashboard webapps (`settings/index.html` or `dashboard/index.html`).
 */
export function createSettingsBridge(options = {}) {
    const defaultTimeout = options.timeoutMs ?? 10_000;
    const pending = new Map();
    const stateListeners = new Set();
    const volumeListeners = new Set();
    const stylesheetListeners = new Set();
    if (options.onState)
        stateListeners.add(options.onState);
    if (options.onVolume)
        volumeListeners.add(options.onVolume);
    if (options.onStylesheet)
        stylesheetListeners.add(options.onStylesheet);
    let latestContext = null;
    let mutedState = null;
    let latestStylesheet = null;
    let isReady = false;
    let resolveReady;
    const ready = new Promise((resolve) => {
        resolveReady = resolve;
    });
    const handleMessage = (event) => {
        const msg = event.data;
        if (!isPlainRecord(msg))
            return;
        const action = typeof msg.action === 'string'
            ? msg.action
            : typeof msg.event === 'string'
                ? msg.event
                : '';
        if (!action)
            return;
        const requestId = typeof msg.requestId === 'string' ? msg.requestId : undefined;
        if (action === 'response' && requestId) {
            const waiter = pending.get(requestId);
            if (!waiter)
                return;
            clearTimeout(waiter.timeout);
            pending.delete(requestId);
            if (msg.error !== undefined && msg.error !== null && msg.error !== false) {
                waiter.reject(new Error(toErrorMessage(msg.error)));
            }
            else {
                waiter.resolve(msg.payload);
            }
            return;
        }
        if (action === 'state' && isPlainRecord(msg.payload)) {
            const context = msg.payload;
            latestContext = context;
            if (!isReady) {
                isReady = true;
                resolveReady(context);
            }
            for (const listener of stateListeners) {
                listener(context);
            }
            return;
        }
        if (action === 'volume' && isPlainRecord(msg.payload)) {
            const volumePayload = { muted: Boolean(msg.payload.muted) };
            mutedState = volumePayload.muted;
            for (const listener of volumeListeners) {
                listener(volumePayload);
            }
            return;
        }
        if (action === 'stylesheet' && isPlainRecord(msg.payload)) {
            const sheetPayload = msg.payload;
            latestStylesheet = sheetPayload;
            for (const listener of stylesheetListeners) {
                listener(sheetPayload);
            }
        }
    };
    window.addEventListener('message', handleMessage);
    try {
        window.parent?.postMessage({ action: 'bridgeReady', payload: { bridge: 'settings' } }, '*');
    }
    catch {
        // Ignore cross-origin / standalone window errors
    }
    const requestHost = async (action, payload = {}, timeoutMs = defaultTimeout) => {
        if (!isReady) {
            await ready;
        }
        const requestId = createRequestId('settings');
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                pending.delete(requestId);
                reject(new Error(`Settings host request timed out: ${action}`));
            }, timeoutMs);
            pending.set(requestId, {
                resolve: resolve,
                reject,
                timeout,
            });
            window.parent.postMessage({
                requestId,
                action,
                payload,
            }, '*');
        });
    };
    /** Fetches the latest persisted state object from the host database. */
    const getState = async () => {
        const res = await requestHost('getState');
        return (res?.state ?? {});
    };
    /** Replaces the entire persisted JSON `state` object in the host database and updates the live worker. */
    const setState = async (nextState) => {
        const res = await requestHost('updateState', {
            state: nextState,
        });
        return (res?.state ?? nextState);
    };
    /** Shallow-merges `patch` into the persisted JSON `state` object and updates the live worker. */
    const patchState = async (patch) => {
        const res = await requestHost('patchState', {
            patch,
        });
        return (res?.state ?? { ...(latestContext?.state ?? {}), ...patch });
    };
    /** Tells the host to rebuild the active card queue if this deck is currently active. */
    const refreshQueue = async () => {
        return requestHost('refreshQueue');
    };
    const execSql = (method) => async (sql, params = []) => {
        return requestHost('sql', { method, sql, params });
    };
    const sql = {
        run: execSql('run'),
        all: execSql('all'),
        get: execSql('get'),
        values: execSql('values'),
        drizzleCallback: async (query, params, method) => {
            const result = await requestHost('sql', {
                method,
                sql: query,
                params,
            });
            if (method === 'get') {
                return { rows: result ?? undefined };
            }
            return { rows: Array.isArray(result) ? result : [] };
        },
    };
    /** Triggers native mobile haptic feedback (or web fallback), respecting the user's haptics preference. */
    const haptic = (input) => {
        window.parent.postMessage({
            action: 'haptic',
            payload: normalizeHapticPayload(input),
        }, '*');
    };
    /** Queries the host for the current mute state (`{ muted: boolean }`). Exact volume is never exposed. */
    const getVolume = async () => {
        const res = await requestHost('volume');
        const muted = Boolean(res?.muted);
        mutedState = muted;
        return { muted };
    };
    /** Queries the host for the active shared stylesheet CSS and design tokens. */
    const getStylesheet = async () => {
        const res = await requestHost('stylesheet');
        latestStylesheet = res;
        return res;
    };
    const onState = (listener) => {
        stateListeners.add(listener);
        if (latestContext)
            listener(latestContext);
        return () => {
            stateListeners.delete(listener);
        };
    };
    /** Subscribes to host mute transitions. Fires ONLY when muted <-> sound changes. */
    const onVolume = (listener) => {
        volumeListeners.add(listener);
        return () => {
            volumeListeners.delete(listener);
        };
    };
    /** Subscribes to live shared stylesheet updates edited in the host app. */
    const onStylesheet = (listener) => {
        stylesheetListeners.add(listener);
        if (latestStylesheet)
            listener(latestStylesheet);
        return () => {
            stylesheetListeners.delete(listener);
        };
    };
    const dispose = () => {
        window.removeEventListener('message', handleMessage);
        for (const [id, waiter] of pending) {
            clearTimeout(waiter.timeout);
            waiter.reject(new Error('Settings bridge disposed'));
            pending.delete(id);
        }
        stateListeners.clear();
        volumeListeners.clear();
        stylesheetListeners.clear();
    };
    return {
        ready,
        requestHost,
        getState,
        setState,
        updateState: setState,
        patchState,
        refreshQueue,
        haptic,
        getVolume,
        getStylesheet,
        sql,
        onState,
        onVolume,
        onStylesheet,
        isMuted: () => mutedState,
        getThemeTokens: () => latestStylesheet?.tokens ?? null,
        getContext: () => latestContext,
        dispose,
    };
}
//# sourceMappingURL=iframe-bridge.js.map