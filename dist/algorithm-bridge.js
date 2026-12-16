/**
 * Quadsort Deck SDK — Algorithm Web Worker Bridge (`algorithm-bridge.ts`)
 *
 * Drop-in helper for deck `algorithm.js` Web Workers.
 * Handles:
 *  - Initial & live `state` handshakes from the host app (including updates from `/settings`)
 *  - Typed RPC handlers for `urgency`, `queue` (with `limit`), and `review` (rating 1–4 + flip metadata)
 *  - Safe top-level `error` propagation matching the host's `requestHandler` protocol
 *  - Automatic waiting for `bridgeId` before sending worker -> host RPCs
 *  - SQLite proxy + 1-line Drizzle ORM (`drizzle-orm/sqlite-proxy`) adapter
 *  - Reading, replacing, and patching the deck's persisted JSON `state` in the host database
 *  - Querying and subscribing to host audio mute transitions (`getVolume` / `onVolume`)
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
export function createWorkerBridge(options = {}) {
    const pending = new Map();
    const volumeListeners = new Set();
    if (options.onVolume) {
        volumeListeners.add(options.onVolume);
    }
    let bridgeId = '';
    let subjectId = '';
    let currentState = {};
    let mutedState = null;
    let isReady = false;
    let resolveReady;
    const ready = new Promise((resolve) => {
        resolveReady = resolve;
    });
    const post = (message) => {
        self.postMessage(message);
    };
    const respond = (requestId, payload) => {
        if (!requestId)
            return;
        post({
            action: 'response',
            event: 'response',
            requestId,
            payload,
            bridge: bridgeId,
        });
    };
    const respondError = (requestId, error) => {
        if (!requestId)
            return;
        post({
            action: 'response',
            event: 'response',
            requestId,
            error: toErrorMessage(error),
            bridge: bridgeId,
        });
    };
    const requestHost = async (action, payload = {}, timeoutMs = 10_000) => {
        if (!bridgeId) {
            await ready;
        }
        const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                pending.delete(requestId);
                reject(new Error(`Host request timed out: ${action}`));
            }, timeoutMs);
            pending.set(requestId, {
                requestId,
                resolve: resolve,
                reject,
                timeout,
            });
            post({
                action,
                event: action,
                payload,
                requestId,
                bridge: bridgeId,
            });
        });
    };
    const updateState = async (nextState) => {
        const response = await requestHost('updateState', {
            state: nextState,
        });
        currentState = (response?.state ?? { ...nextState });
        return { ...currentState };
    };
    const patchState = async (patch) => {
        const response = await requestHost('patchState', {
            patch,
        });
        currentState = (response?.state ?? { ...currentState, ...patch });
        return { ...currentState };
    };
    /**
     * Queries the host for the current mute state (`{ muted: boolean }`).
     * Exact volume level is intentionally never exposed.
     */
    const getVolume = async () => {
        const response = await requestHost('volume');
        const muted = Boolean(response?.muted);
        mutedState = muted;
        return { muted };
    };
    /**
     * Subscribes to host mute transitions. Fires ONLY when transitioning between muted and sound.
     */
    const onVolume = (listener) => {
        volumeListeners.add(listener);
        return () => {
            volumeListeners.delete(listener);
        };
    };
    const onmessage = async (message) => {
        const msg = message.data;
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
            const request = pending.get(requestId);
            if (!request)
                return;
            clearTimeout(request.timeout);
            pending.delete(requestId);
            // Host puts errors on top-level `msg.error`; also tolerate legacy `msg.payload.error`
            if (msg.error !== undefined && msg.error !== null && msg.error !== false) {
                request.reject(new Error(toErrorMessage(msg.error)));
            }
            else if (isPlainRecord(msg.payload) && msg.payload.error) {
                request.reject(new Error(toErrorMessage(msg.payload.error)));
            }
            else {
                request.resolve(msg.payload);
            }
            return;
        }
        const payload = isPlainRecord(msg.payload) ? msg.payload : {};
        if (action === 'state') {
            const nextBridgeId = String(payload.bridgeId ?? msg.bridgeId ?? msg.bridge ?? bridgeId);
            const nextSubjectId = String(payload.subjectId ?? subjectId);
            const nextState = (isPlainRecord(payload.state) ? { ...payload.state } : {});
            bridgeId = nextBridgeId;
            subjectId = nextSubjectId;
            currentState = nextState;
            const statePayload = {
                bridgeId,
                subjectId,
                state: { ...currentState },
            };
            if (!isReady && bridgeId) {
                isReady = true;
                resolveReady(statePayload);
            }
            await options.onState?.(statePayload, bridgeId);
            return;
        }
        if (action === 'volume') {
            const volumePayload = { muted: Boolean(payload.muted) };
            mutedState = volumePayload.muted;
            for (const listener of volumeListeners) {
                await listener(volumePayload);
            }
            return;
        }
        try {
            if (action === 'urgency') {
                if (!options.onUrgency) {
                    respond(requestId, { urgency: 1 });
                    return;
                }
                const raw = await options.onUrgency(payload);
                const normalized = typeof raw === 'number' ? { urgency: raw } : raw;
                respond(requestId, normalized);
                return;
            }
            if (action === 'queue') {
                if (!options.onQueue) {
                    respond(requestId, { queue: [] });
                    return;
                }
                const rawLimit = Number(payload.limit);
                const queuePayload = Number.isFinite(rawLimit) && rawLimit > 0
                    ? { limit: Math.floor(rawLimit) }
                    : {};
                const raw = await options.onQueue(queuePayload);
                const normalized = Array.isArray(raw) ? { queue: raw } : raw;
                respond(requestId, normalized);
                return;
            }
            if (action === 'review') {
                if (!options.onReview) {
                    respond(requestId, { ok: true });
                    return;
                }
                const result = await options.onReview(payload);
                respond(requestId, result ?? { ok: true });
                return;
            }
            respondError(requestId, `Unsupported worker action "${action}"`);
        }
        catch (error) {
            respondError(requestId, error);
        }
    };
    if (options.autoAttach && typeof self !== 'undefined') {
        self.onmessage = onmessage;
    }
    const sql = createSqlProxy(requestHost);
    return {
        ready,
        requestHost,
        onmessage,
        respond,
        respondError,
        setState: updateState,
        updateState,
        patchState,
        getVolume,
        onVolume,
        isMuted: () => mutedState,
        sql,
        getBridgeId: () => bridgeId,
        getSubjectId: () => subjectId,
        getState: () => ({ ...currentState }),
    };
}
export function createSqlProxy(requestHost) {
    const exec = (method) => async (sql, params = []) => {
        return requestHost('sql', { method, sql, params });
    };
    const run = exec('run');
    const all = exec('all');
    const get = exec('get');
    const values = exec('values');
    const drizzleCallback = async (sql, params, method) => {
        const result = await requestHost('sql', {
            method,
            sql,
            params,
        });
        if (method === 'get') {
            // drizzle-orm/sqlite-proxy expects `{ rows: rowArray }` or `{ rows: undefined as any }` for `.get()`
            return { rows: result ?? undefined };
        }
        return { rows: Array.isArray(result) ? result : [] };
    };
    return {
        run,
        all,
        get,
        values,
        drizzleCallback,
    };
}
//# sourceMappingURL=algorithm-bridge.js.map