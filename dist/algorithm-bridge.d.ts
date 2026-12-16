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
export type ReviewRating = 1 | 2 | 3 | 4;
export type SqlMethod = 'run' | 'all' | 'get' | 'values';
export interface DeckCard<TData extends Record<string, unknown> = Record<string, unknown>, TState extends Record<string, unknown> = Record<string, unknown>, TEndState extends Record<string, unknown> = Record<string, unknown>> {
    /** Stable unique identifier used by the host to deduplicate preloaded cards. */
    id?: string;
    /** Optional short title shown in sorted history/buckets. */
    title?: string;
    /** Path to the card template folder relative to deck root (e.g. `models/flashcard`). */
    versoPath: string;
    /** Read-only card content sent to the card iframe(s). */
    data: TData;
    /** Per-card scheduling or rendering state sent to the card iframe(s). */
    state: TState;
    /** Optional state reported back by the card iframe before review. */
    endState?: TEndState;
}
export interface WorkerStatePayload<TState extends Record<string, unknown> = Record<string, unknown>> {
    bridgeId: string;
    subjectId: string;
    state: TState;
}
export interface QueueRequestPayload {
    /** Maximum number of cards the host wants preloaded (user setting, default 3). */
    limit?: number;
}
export interface ReviewRequestPayload<TData extends Record<string, unknown> = Record<string, unknown>, TState extends Record<string, unknown> = Record<string, unknown>, TEndState extends Record<string, unknown> = Record<string, unknown>> {
    card: DeckCard<TData, TState, TEndState>;
    /** Numeric review rating: 1 = Again, 2 = Hard, 3 = Good, 4 = Easy. */
    rating: ReviewRating;
    /** True if the user flipped a two-sided card at least once before rating. */
    flipped: boolean;
    /** True if the card was showing its back side at the moment it was rated. */
    isFlipped: boolean;
    /** Total number of times the card was flipped during this review. */
    flipCount: number;
    /** True if the rendered model has a `back.html` side. */
    hasBack: boolean;
}
export interface VolumeStatePayload {
    /** True when audio is muted, false when sound is enabled. Exact volume level is never exposed. */
    muted: boolean;
}
export type UrgencyResult = number | {
    urgency: number;
};
export type QueueResult = DeckCard[] | {
    queue: DeckCard[];
};
export interface WorkerMessage {
    action?: string;
    event?: string;
    payload?: unknown;
    requestId?: string;
    error?: unknown;
    bridge?: string;
    bridgeId?: string;
}
export interface WorkerBridgeOptions<TState extends Record<string, unknown> = Record<string, unknown>> {
    /** Called on initial worker boot AND whenever `/settings` updates the deck's persisted state. */
    onState?: (payload: WorkerStatePayload<TState>, bridgeId: string) => void | Promise<void>;
    /** Return urgency multiplier: `< 0` ineligible, `0..1` lower priority, `> 1` boost priority. */
    onUrgency?: (payload: Record<string, unknown>) => UrgencyResult | Promise<UrgencyResult>;
    /** Return up to `payload.limit` next cards to preload & display. */
    onQueue?: (payload: QueueRequestPayload) => QueueResult | Promise<QueueResult>;
    /** Persist a card review (`rating` 1..4 + flip metadata + optional `card.endState`). */
    onReview?: (payload: ReviewRequestPayload) => unknown | Promise<unknown>;
    /** Called ONLY when the host transitions between muted (`true`) and unmuted/sound (`false`). */
    onVolume?: (payload: VolumeStatePayload) => void | Promise<void>;
    /** Automatically attach `self.onmessage` (default: `false` so you can bind manually if preferred). */
    autoAttach?: boolean;
}
export declare function createWorkerBridge<TState extends Record<string, unknown> = Record<string, unknown>>(options?: WorkerBridgeOptions<TState>): {
    ready: Promise<WorkerStatePayload<TState>>;
    requestHost: <T = unknown>(action: string, payload?: Record<string, unknown>, timeoutMs?: number) => Promise<T>;
    onmessage: (message: MessageEvent<WorkerMessage>) => Promise<void>;
    respond: (requestId: string | undefined, payload: unknown) => void;
    respondError: (requestId: string | undefined, error: unknown) => void;
    setState: (nextState: TState) => Promise<TState>;
    updateState: (nextState: TState) => Promise<TState>;
    patchState: (patch: Partial<TState>) => Promise<TState>;
    getVolume: () => Promise<VolumeStatePayload>;
    onVolume: (listener: (payload: VolumeStatePayload) => void | Promise<void>) => (() => void);
    isMuted: () => boolean | null;
    sql: SqlProxy;
    getBridgeId: () => string;
    getSubjectId: () => string;
    getState: () => TState;
};
export type HostRequester = <T = unknown>(action: string, payload?: Record<string, unknown>, timeoutMs?: number) => Promise<T>;
export interface SqlProxy {
    run: (sql: string, params?: unknown[]) => Promise<unknown[]>;
    all: (sql: string, params?: unknown[]) => Promise<unknown[][]>;
    get: (sql: string, params?: unknown[]) => Promise<unknown[] | undefined>;
    values: (sql: string, params?: unknown[]) => Promise<unknown[][]>;
    /**
     * Direct callback for `drizzle-orm/sqlite-proxy`:
     * ```ts
     * import { drizzle } from 'drizzle-orm/sqlite-proxy';
     * const db = drizzle(sqlProxy.drizzleCallback, { schema });
     * ```
     */
    drizzleCallback: (sql: string, params: unknown[], method: SqlMethod) => Promise<{
        rows: unknown[];
    }>;
}
export declare function createSqlProxy(requestHost: HostRequester): SqlProxy;
//# sourceMappingURL=algorithm-bridge.d.ts.map