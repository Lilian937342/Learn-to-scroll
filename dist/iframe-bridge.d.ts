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
export type CardSide = 'front' | 'back';
export type ReviewRating = 1 | 2 | 3 | 4;
export type SwipeDirection = 'up' | 'right' | 'down' | 'left';
export type SqlMethod = 'run' | 'all' | 'get' | 'values';
export type HapticImpactStyle = 'light' | 'medium' | 'heavy';
export type HapticNotificationStyle = 'success' | 'warning' | 'error';
export type HapticInput = HapticImpactStyle | HapticNotificationStyle | 'selection' | {
    type?: 'impact' | 'notification' | 'selection' | 'selectionStart' | 'selectionChanged' | 'selectionEnd' | 'vibrate' | HapticImpactStyle | HapticNotificationStyle;
    style?: HapticImpactStyle;
    notificationType?: HapticNotificationStyle;
    duration?: number;
};
export interface DragStartPosition {
    x?: number;
    y?: number;
    clientX?: number;
    clientY?: number;
    pointerId?: number;
    pointerType?: string;
    coordinateSpace?: 'iframe' | 'host';
}
export interface BindDragHandleOptions {
    /** CSS selector for child elements that should NOT initiate a drag (default excludes buttons/inputs/links). */
    ignoreSelector?: string;
    /** Whether to set `touch-action: none` on the handle element (default: true). */
    setTouchAction?: boolean;
    /** Optional callback invoked right before handing the drag off to the host. */
    onDragStart?: (event: PointerEvent) => void;
}
export interface CardStatePayload<TData extends Record<string, unknown> = Record<string, unknown>, TState extends Record<string, unknown> = Record<string, unknown>> {
    cardId: string;
    subjectId: string;
    subjectName: string;
    side: CardSide;
    hasBack: boolean;
    isFlipped: boolean;
    hasFlipped: boolean;
    data: TData;
    state: TState;
}
export interface CardFlipPayload {
    cardId: string;
    isFlipped: boolean;
    hasFlipped: boolean;
    flipCount: number;
    side: CardSide;
}
export interface VolumeStatePayload {
    /** True when audio is muted, false when sound is enabled. Exact volume level is never exposed. */
    muted: boolean;
}
export interface ThemeTokens {
    bg: string;
    surface: string;
    surfaceMuted: string;
    border: string;
    text: string;
    textMuted: string;
    accent: string;
    accentText: string;
    danger: string;
    warning: string;
    success: string;
    info: string;
    radius: string;
}
export interface StylesheetPayload {
    presetId: string;
    tokens: ThemeTokens;
    customCss: string;
    css: string;
}
export interface CardBridgeOptions<TData extends Record<string, unknown> = Record<string, unknown>, TState extends Record<string, unknown> = Record<string, unknown>> {
    /** Called when the host delivers card context (`data`, `state`, `side`, etc.). */
    onState?: (payload: CardStatePayload<TData, TState>) => void;
    /** Called on both front and back iframes whenever a two-sided card flips. */
    onFlipped?: (payload: CardFlipPayload) => void;
    /** Called ONLY when the host transitions between muted (`true`) and unmuted/sound (`false`). */
    onVolume?: (payload: VolumeStatePayload) => void;
    /** Called whenever the user edits the shared app stylesheet in Settings. */
    onStylesheet?: (payload: StylesheetPayload) => void;
    /** Default RPC timeout in ms (default: 10000). */
    timeoutMs?: number;
}
export interface DeckSettingsStatePayload<TState extends Record<string, unknown> = Record<string, unknown>> {
    bridgeId: string;
    subjectId: string;
    subjectName: string;
    description: string;
    version: string;
    root: string;
    isTestDeck: boolean;
    state: TState;
}
export interface SettingsBridgeOptions<TState extends Record<string, unknown> = Record<string, unknown>> {
    /** Called on initial load AND whenever state is updated. */
    onState?: (payload: DeckSettingsStatePayload<TState>) => void;
    /** Called ONLY when the host transitions between muted (`true`) and unmuted/sound (`false`). */
    onVolume?: (payload: VolumeStatePayload) => void;
    /** Called whenever the user edits the shared app stylesheet in Settings. */
    onStylesheet?: (payload: StylesheetPayload) => void;
    /** Default RPC timeout in ms (default: 10000). */
    timeoutMs?: number;
}
/**
 * Bridge for card template iframes (`models/<model>/front.html`, `back.html`, `app.html`, `index.html`).
 */
export declare function createCardBridge<TData extends Record<string, unknown> = Record<string, unknown>, TState extends Record<string, unknown> = Record<string, unknown>>(options?: CardBridgeOptions<TData, TState>): {
    ready: Promise<CardStatePayload<TData, TState>>;
    requestHost: <T = unknown>(action: string, payload?: Record<string, unknown>, timeoutMs?: number) => Promise<T>;
    getState: () => Promise<CardStatePayload<TData, TState>>;
    flip: (force?: boolean | CardSide) => Promise<{
        ok: boolean;
        hasBack: boolean;
        isFlipped: boolean;
        hasFlipped: boolean;
        flipCount: number;
    }>;
    startDrag: (input: PointerEvent | MouseEvent | TouchEvent | DragStartPosition) => void;
    bindDragHandle: (element: HTMLElement, handleOptions?: BindDragHandleOptions) => (() => void);
    haptic: (input?: HapticInput) => void;
    getVolume: () => Promise<VolumeStatePayload>;
    getStylesheet: () => Promise<StylesheetPayload>;
    updateEndState: (endState: Record<string, unknown>, summary?: string) => Promise<{
        ok: boolean;
    }>;
    sort: (target: ReviewRating | SwipeDirection) => Promise<{
        ok: boolean;
    }>;
    review: (params: {
        rating?: ReviewRating;
        direction?: SwipeDirection;
        endState?: Record<string, unknown>;
        autoSwipe?: boolean;
    }) => Promise<{
        ok: boolean;
        rating: ReviewRating;
        result: unknown;
    }>;
    onState: (listener: (payload: CardStatePayload<TData, TState>) => void) => (() => void);
    onFlipped: (listener: (payload: CardFlipPayload) => void) => (() => void);
    onVolume: (listener: (payload: VolumeStatePayload) => void) => (() => void);
    onStylesheet: (listener: (payload: StylesheetPayload) => void) => (() => void);
    isMuted: () => boolean | null;
    getThemeTokens: () => ThemeTokens | null;
    getCardId: () => string;
    getContext: () => CardStatePayload<TData, TState> | null;
    dispose: () => void;
};
/**
 * Bridge for deck settings/dashboard webapps (`settings/index.html` or `dashboard/index.html`).
 */
export declare function createSettingsBridge<TState extends Record<string, unknown> = Record<string, unknown>>(options?: SettingsBridgeOptions<TState>): {
    ready: Promise<DeckSettingsStatePayload<TState>>;
    requestHost: <T = unknown>(action: string, payload?: Record<string, unknown>, timeoutMs?: number) => Promise<T>;
    getState: () => Promise<TState>;
    setState: (nextState: TState) => Promise<TState>;
    updateState: (nextState: TState) => Promise<TState>;
    patchState: (patch: Partial<TState>) => Promise<TState>;
    refreshQueue: () => Promise<{
        ok: boolean;
    }>;
    haptic: (input?: HapticInput) => void;
    getVolume: () => Promise<VolumeStatePayload>;
    getStylesheet: () => Promise<StylesheetPayload>;
    sql: {
        run: (sql: string, params?: unknown[]) => Promise<unknown[]>;
        all: (sql: string, params?: unknown[]) => Promise<unknown[][]>;
        get: (sql: string, params?: unknown[]) => Promise<unknown[] | undefined>;
        values: (sql: string, params?: unknown[]) => Promise<unknown[][]>;
        drizzleCallback: (query: string, params: unknown[], method: SqlMethod) => Promise<{
            rows: unknown[];
        }>;
    };
    onState: (listener: (payload: DeckSettingsStatePayload<TState>) => void) => (() => void);
    onVolume: (listener: (payload: VolumeStatePayload) => void) => (() => void);
    onStylesheet: (listener: (payload: StylesheetPayload) => void) => (() => void);
    isMuted: () => boolean | null;
    getThemeTokens: () => ThemeTokens | null;
    getContext: () => DeckSettingsStatePayload<TState> | null;
    dispose: () => void;
};
//# sourceMappingURL=iframe-bridge.d.ts.map