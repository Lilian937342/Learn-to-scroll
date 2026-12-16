import { computed, markRaw, ref, shallowReactive, shallowRef, watch } from 'vue';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import {
  getDirectionForRating,
  getQueueLimit,
  getRatingForDirection,
  useSettings,
} from '@/composables/useSettings';
import { listActiveSubjectsWithSessions, type SubjectWithSessions } from '@/db/repositories/subjects';
import { AlgorithmBridge, type Card, type ReviewMetadata } from '@/services/algoBridge';
import {
  triggerHapticFeedback,
  triggerSortHaptic,
  triggerUndoHaptic,
} from '@/services/capacitor';
import { LocalDatabase } from '@/services/localDatabase';
import { requestHandler, toPlainClone } from '@/services/requestHandler';
import {
  DEV_SERVER_ROOT,
  DEV_SERVER_SUBJECT_ID,
  readLocalDeckMetadata,
} from '@/services/sandbox';
import { ScrollerAlgorithm, type SubjectAlgo } from '@/services/ScrollAlgo';
import {
  getSharedStylesheetPayload,
  onThemeStylesheetChange,
  type SharedStylesheetPayload,
} from '@/services/themeStylesheet';
import {
  getVolumeState,
  onVolumeMuteChange,
  type VolumeStatePayload,
} from '@/services/volumeState';
import {
  DIRECTIONS,
  parseReviewRating,
  type ReviewRating,
  type SwipeDirection,
} from '@/types/card';

export type CardSide = 'front' | 'back';

export interface CardDragStartRequest {
  clientX: number;
  clientY: number;
  pointerId: number | null;
  pointerType: string | null;
  sourceIframe: HTMLIFrameElement | null;
  cardBridge: CardBridge;
}

export interface CardDragMoveRequest {
  dx: number;
  dy: number;
  pointerId: number | null;
  cardBridge: CardBridge;
}

export interface CardDragEndRequest {
  cancelled: boolean;
  pointerId: number | null;
  cardBridge: CardBridge;
}

export interface ScrollerSortedEntry {
  cardBridge: CardBridge;
  direction: SwipeDirection;
  rating: ReviewRating;
  sortedAt: number;
  title: string;
  subjectName: string;
  sequence: number;
  summary?: string;
}

interface ValidatedMessage {
  action: string;
  payload: Record<string, unknown>;
  requestId?: string;
  error?: unknown;
  bridge?: string;
  card?: string;
}

function generateCardBridgeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `card-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `card-${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36)}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSwipeDirection(value: unknown): value is SwipeDirection {
  return typeof value === 'string' && (DIRECTIONS as string[]).includes(value);
}

function normalizeRootDir(root: string): string {
  return root.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return isPlainRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function deriveCardTitle(card: Card, subjectName: string): string {
  const candidate =
    card.title ??
    card.data.front ??
    card.data.question ??
    card.data.title ??
    card.data.label;

  if (typeof candidate === 'string' && candidate.trim()) {
    return candidate.trim().slice(0, 72);
  }
  const folder = card.versoPath.split('/').filter(Boolean).pop() ?? 'Card';
  return `${subjectName} · ${folder}`;
}

export function deriveCardKey(card: Card, subjectId: string): string {
  if (card.id && card.id.trim()) {
    return `${subjectId}::id::${card.id.trim()}`;
  }
  const dataId =
    typeof card.data.id === 'string' || typeof card.data.id === 'number'
      ? String(card.data.id)
      : null;
  if (dataId) {
    return `${subjectId}::dataId::${dataId}`;
  }
  return `${subjectId}::${card.versoPath}::${JSON.stringify(card.data)}`;
}

export class CardBridge {
  readonly id: string;
  readonly cardKey: string;
  readonly card: Card;
  readonly bridge: AlgorithmBridge;
  readonly subjectId: string;
  readonly subjectName: string;
  readonly sequence: number;

  frontFrame: HTMLIFrameElement | null = null;
  backFrame: HTMLIFrameElement | null = null;
  summary: string | null = null;

  hasBack = false;
  isFlipped = false;
  hasFlipped = false;
  flipCount = 0;

  private readonly flipListeners = new Set<(isFlipped: boolean, hasFlipped: boolean) => void>();
  private readonly onRequestSwipe?: (direction: SwipeDirection, cardBridge: CardBridge) => void;
  private readonly onRequestDragStart?: (request: CardDragStartRequest) => void;
  private readonly onRequestDragMove?: (request: CardDragMoveRequest) => void;
  private readonly onRequestDragEnd?: (request: CardDragEndRequest) => void;

  constructor(
    card: Card,
    bridge: AlgorithmBridge,
    options: {
      sequence?: number;
      onRequestSwipe?: (direction: SwipeDirection, cardBridge: CardBridge) => void;
      onRequestDragStart?: (request: CardDragStartRequest) => void;
      onRequestDragMove?: (request: CardDragMoveRequest) => void;
      onRequestDragEnd?: (request: CardDragEndRequest) => void;
    } = {},
  ) {
    this.card = card;
    this.bridge = bridge;
    this.subjectId = bridge.subjectId;
    this.subjectName = bridge.subjectName;
    this.sequence = options.sequence ?? 1;
    this.onRequestSwipe = options.onRequestSwipe;
    this.onRequestDragStart = options.onRequestDragStart;
    this.onRequestDragMove = options.onRequestDragMove;
    this.onRequestDragEnd = options.onRequestDragEnd;
    this.cardKey = deriveCardKey(card, bridge.subjectId);
    this.id = card.id
      ? `${bridge.subjectId}-${card.id}-${generateCardBridgeId().slice(-4)}`
      : generateCardBridgeId();
  }

  get frame(): HTMLIFrameElement | null {
    return this.isFlipped ? (this.backFrame ?? this.frontFrame) : this.frontFrame;
  }

  get title(): string {
    return deriveCardTitle(this.card, this.subjectName);
  }

  getReviewMetadata(): ReviewMetadata {
    return {
      flipped: this.hasFlipped,
      isFlipped: this.isFlipped,
      flipCount: this.flipCount,
      hasBack: this.hasBack,
    };
  }

  setHasBack(hasBack: boolean): void {
    this.hasBack = hasBack;
    if (!hasBack && this.isFlipped) {
      this.isFlipped = false;
      this.notifyFlipListeners();
    }
  }

  onFlipChange(listener: (isFlipped: boolean, hasFlipped: boolean) => void): () => void {
    this.flipListeners.add(listener);
    return () => {
      this.flipListeners.delete(listener);
    };
  }

  private notifyFlipListeners(): void {
    for (const listener of this.flipListeners) {
      listener(this.isFlipped, this.hasFlipped);
    }
  }

  toggleFlip(forceFlipped?: boolean): boolean {
    if (!this.hasBack) return false;
    const nextFlipped = typeof forceFlipped === 'boolean' ? forceFlipped : !this.isFlipped;
    if (nextFlipped === this.isFlipped) return this.isFlipped;

    this.isFlipped = nextFlipped;
    this.flipCount += 1;
    if (this.isFlipped) {
      this.hasFlipped = true;
    }

    const message = toPlainClone({
      action: 'flipped',
      payload: {
        cardId: this.id,
        isFlipped: this.isFlipped,
        hasFlipped: this.hasFlipped,
        flipCount: this.flipCount,
        side: this.isFlipped ? 'back' : 'front',
      },
    });
    this.frontFrame?.contentWindow?.postMessage(message, '*');
    this.backFrame?.contentWindow?.postMessage(message, '*');
    this.notifyFlipListeners();
    return this.isFlipped;
  }

  ownsWindow(source: MessageEventSource | null): boolean {
    if (!source) return true;
    if (!this.frontFrame && !this.backFrame) return true;
    return (
      source === this.frontFrame?.contentWindow ||
      source === this.backFrame?.contentWindow
    );
  }

  async review(rating: ReviewRating): Promise<unknown> {
    return this.bridge.reviewCard(this.card, rating, this.getReviewMetadata());
  }

  private replyToIframe(
    requestId: string | undefined,
    payload: unknown,
    error?: string,
    source?: MessageEventSource | null,
  ): void {
    if (!requestId) return;
    const targetWindow =
      source && 'postMessage' in source
        ? (source as Window)
        : this.frame?.contentWindow;
    if (!targetWindow) return;

    targetWindow.postMessage(
      toPlainClone({
        requestId,
        action: 'response',
        ...(error ? { error } : { payload }),
      }),
      '*',
    );
  }

  async handleMessage(
    action: string,
    payload: Record<string, unknown>,
    requestId?: string,
    source?: MessageEventSource | null,
  ): Promise<void> {
    switch (action) {
      case 'state':
      case 'getState':
      case 'requestContext': {
        const side: CardSide =
          source && source === this.backFrame?.contentWindow ? 'back' : 'front';
        this.replyToIframe(
          requestId,
          {
            cardId: this.id,
            subjectId: this.subjectId,
            subjectName: this.subjectName,
            side,
            hasBack: this.hasBack,
            isFlipped: this.isFlipped,
            hasFlipped: this.hasFlipped,
            data: this.card.data,
            state: this.card.state,
          },
          undefined,
          source,
        );
        return;
      }

      case 'flip':
      case 'card:flip': {
        const force =
          typeof payload.flipped === 'boolean'
            ? payload.flipped
            : typeof payload.toSide === 'string'
              ? payload.toSide === 'back'
              : undefined;
        const nextFlipped = this.toggleFlip(force);
        this.replyToIframe(
          requestId,
          {
            ok: this.hasBack,
            hasBack: this.hasBack,
            isFlipped: nextFlipped,
            hasFlipped: this.hasFlipped,
            flipCount: this.flipCount,
          },
          undefined,
          source,
        );
        return;
      }

      case 'dragStart':
      case 'drag:start':
      case 'card:drag-start': {
        const rawX = Number(payload.clientX ?? payload.x);
        const rawY = Number(payload.clientY ?? payload.y);
        if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
          this.replyToIframe(
            requestId,
            null,
            'dragStart requires numeric x/y (or clientX/clientY) coordinates.',
            source,
          );
          return;
        }

        const sourceIframe =
          source && source === this.backFrame?.contentWindow
            ? this.backFrame
            : source && source === this.frontFrame?.contentWindow
              ? this.frontFrame
              : this.frame;

        let hostX = rawX;
        let hostY = rawY;
        if (payload.coordinateSpace !== 'host' && sourceIframe) {
          const rect = sourceIframe.getBoundingClientRect();
          const scaleX = sourceIframe.clientWidth > 0 ? rect.width / sourceIframe.clientWidth : 1;
          const scaleY =
            sourceIframe.clientHeight > 0 ? rect.height / sourceIframe.clientHeight : 1;
          hostX = rect.left + rawX * scaleX;
          hostY = rect.top + rawY * scaleY;
        }

        const pointerId =
          typeof payload.pointerId === 'number' && Number.isFinite(payload.pointerId)
            ? payload.pointerId
            : null;
        const pointerType = typeof payload.pointerType === 'string' ? payload.pointerType : null;

        this.onRequestDragStart?.({
          clientX: hostX,
          clientY: hostY,
          pointerId,
          pointerType,
          sourceIframe,
          cardBridge: this,
        });

        this.replyToIframe(requestId, { ok: true }, undefined, source);
        return;
      }

      case 'dragMove':
      case 'drag:move': {
        const dx = Number(payload.dx);
        const dy = Number(payload.dy);
        if (Number.isFinite(dx) && Number.isFinite(dy)) {
          const pointerId =
            typeof payload.pointerId === 'number' && Number.isFinite(payload.pointerId)
              ? payload.pointerId
              : null;
          this.onRequestDragMove?.({ dx, dy, pointerId, cardBridge: this });
        }
        return;
      }

      case 'dragEnd':
      case 'drag:end': {
        const pointerId =
          typeof payload.pointerId === 'number' && Number.isFinite(payload.pointerId)
            ? payload.pointerId
            : null;
        this.onRequestDragEnd?.({
          cancelled: Boolean(payload.cancelled),
          pointerId,
          cardBridge: this,
        });
        return;
      }

      case 'haptic':
      case 'haptics':
      case 'card:haptic':
      case 'vibrate': {
        const triggered = await triggerHapticFeedback(payload);
        this.replyToIframe(requestId, { ok: triggered }, undefined, source);
        return;
      }

      case 'volume':
      case 'getVolume':
      case 'volume:get': {
        const volumePayload = getVolumeState();
        if (requestId) {
          this.replyToIframe(requestId, volumePayload, undefined, source);
        } else if (source && 'postMessage' in source) {
          (source as Window).postMessage(
            toPlainClone({ action: 'volume', event: 'volume', payload: volumePayload }),
            '*',
          );
        } else {
          this.pushVolume(volumePayload);
        }
        return;
      }

      case 'stylesheet':
      case 'getStylesheet':
      case 'theme':
      case 'getTheme': {
        const sheetPayload = getSharedStylesheetPayload();
        if (requestId) {
          this.replyToIframe(requestId, sheetPayload, undefined, source);
        } else if (source && 'postMessage' in source) {
          (source as Window).postMessage(
            toPlainClone({ action: 'stylesheet', event: 'stylesheet', payload: sheetPayload }),
            '*',
          );
        } else {
          this.pushStylesheet(sheetPayload);
        }
        return;
      }

      case 'updateState':
      case 'endState': {
        const nextEndState = isPlainRecord(payload.endState) ? payload.endState : payload;
        this.card.endState = { ...(this.card.endState ?? {}), ...nextEndState };
        if (typeof payload.summary === 'string' && payload.summary.trim()) {
          this.summary = payload.summary.trim().slice(0, 80);
        }
        this.replyToIframe(requestId, { ok: true }, undefined, source);
        return;
      }

      case 'review': {
        if (isPlainRecord(payload.endState)) {
          this.card.endState = { ...(this.card.endState ?? {}), ...payload.endState };
        }

        const explicitRating = parseReviewRating(payload.rating);
        const dirCandidate = payload.dir ?? payload.direction;
        const explicitDirection = isSwipeDirection(dirCandidate) ? dirCandidate : null;
        const rating: ReviewRating =
          explicitRating ??
          (explicitDirection ? getRatingForDirection(explicitDirection) : 3);

        try {
          const result = await this.review(rating);
          this.replyToIframe(requestId, { ok: true, rating, result }, undefined, source);
          if (payload.autoSwipe === true) {
            const swipeDir = explicitDirection ?? getDirectionForRating(rating);
            this.onRequestSwipe?.(swipeDir, this);
          }
        } catch (err) {
          this.replyToIframe(
            requestId,
            null,
            err instanceof Error ? err.message : 'Card review failed',
            source,
          );
        }
        return;
      }

      case 'sort':
      case 'swipe':
      case 'card:request-sort': {
        const dirCandidate = payload.direction ?? payload.dir;
        const parsedRating = parseReviewRating(payload.rating);
        const resolvedDirection = isSwipeDirection(dirCandidate)
          ? dirCandidate
          : parsedRating !== null
            ? getDirectionForRating(parsedRating)
            : null;

        if (resolvedDirection) {
          this.onRequestSwipe?.(resolvedDirection, this);
          this.replyToIframe(requestId, { ok: true }, undefined, source);
        } else {
          this.replyToIframe(requestId, null, 'Invalid swipe direction or rating', source);
        }
        return;
      }

      default:
        if (requestId) {
          this.replyToIframe(
            requestId,
            null,
            `Unsupported card action "${action}"`,
            source,
          );
        }
    }
  }

  attachIframe(iframe: HTMLIFrameElement, side: CardSide = 'front'): void {
    if (side === 'back') {
      this.backFrame = iframe;
    } else {
      this.frontFrame = iframe;
    }

    iframe.contentWindow?.postMessage(
      toPlainClone({
        action: 'state',
        payload: {
          cardId: this.id,
          subjectId: this.subjectId,
          subjectName: this.subjectName,
          side,
          hasBack: this.hasBack,
          isFlipped: this.isFlipped,
          hasFlipped: this.hasFlipped,
          data: this.card.data,
          state: this.card.state,
        },
      }),
      '*',
    );
  }

  pushVolume(payload: VolumeStatePayload = getVolumeState()): void {
    const message = toPlainClone({
      action: 'volume',
      event: 'volume',
      payload: { muted: payload.muted },
    });
    this.frontFrame?.contentWindow?.postMessage(message, '*');
    this.backFrame?.contentWindow?.postMessage(message, '*');
  }

  pushStylesheet(payload: SharedStylesheetPayload = getSharedStylesheetPayload()): void {
    const message = toPlainClone({
      action: 'stylesheet',
      event: 'stylesheet',
      payload,
    });
    this.frontFrame?.contentWindow?.postMessage(message, '*');
    this.backFrame?.contentWindow?.postMessage(message, '*');
  }

  detachIframe(side?: CardSide): void {
    if (!side || side === 'front') {
      this.frontFrame = null;
    }
    if (!side || side === 'back') {
      this.backFrame = null;
    }
  }
}

const queue = shallowRef<CardBridge[]>([]);
const algorithm = shallowRef<ScrollerAlgorithm | null>(null);
const workers = shallowRef<Record<string, AlgorithmBridge>>({});
const testBridge = shallowRef<AlgorithmBridge | null>(null);
const isTestSession = ref<boolean>(false);
const testSessionServerUrl = ref<string | null>(null);
const ready = ref<boolean>(false);
const loading = ref<boolean>(false);
const error = ref<string | null>(null);
const history = shallowRef<ScrollerSortedEntry[]>([]);
const buckets = shallowReactive<Record<SwipeDirection, ScrollerSortedEntry[]>>({
  up: [],
  right: [],
  down: [],
  left: [],
});

const activeCardsById = new Map<string, CardBridge>();
const inFlightReviewKeys = new Set<string>();
const swipeListeners = new Set<(direction: SwipeDirection, cardBridge: CardBridge) => void>();
const dragStartListeners = new Set<(request: CardDragStartRequest) => void>();
const dragMoveListeners = new Set<(request: CardDragMoveRequest) => void>();
const dragEndListeners = new Set<(request: CardDragEndRequest) => void>();

let cardSequenceCounter = 0;
let windowListenerBound = false;
let queueLimitWatcherBound = false;
let initInFlight: Promise<void> | null = null;
let queueInFlight: Promise<void> | null = null;
let refillInFlight: Promise<void> | null = null;
let refillRequestedAgain = false;

function validateMessage(raw: unknown): ValidatedMessage | null {
  if (!isPlainRecord(raw)) return null;

  const action =
    typeof raw.action === 'string'
      ? raw.action
      : typeof raw.event === 'string'
        ? raw.event
        : null;
  if (!action) return null;

  const payload = isPlainRecord(raw.payload) ? raw.payload : {};
  const requestId = typeof raw.requestId === 'string' ? raw.requestId : undefined;
  const bridge = typeof raw.bridge === 'string' ? raw.bridge : undefined;
  const card = typeof raw.card === 'string' ? raw.card : undefined;

  return {
    action,
    payload,
    requestId,
    error: 'error' in raw ? raw.error : undefined,
    bridge,
    card,
  };
}

function findBridgeByKey(key: string): AlgorithmBridge | null {
  if (testBridge.value && (testBridge.value.id === key || testBridge.value.subjectId === key)) {
    return testBridge.value;
  }
  if (workers.value[key]) return workers.value[key];
  for (const bridge of Object.values(workers.value)) {
    if (bridge.id === key || bridge.subjectId === key) {
      return bridge;
    }
  }
  return null;
}

function findCardByWindow(source: MessageEventSource | null): CardBridge | null {
  if (!source) return null;
  for (const card of queue.value) {
    if (card.frontFrame?.contentWindow === source || card.backFrame?.contentWindow === source) {
      return card;
    }
  }
  for (const card of activeCardsById.values()) {
    if (card.frontFrame?.contentWindow === source || card.backFrame?.contentWindow === source) {
      return card;
    }
  }
  return null;
}

export const messageHandler = (event: MessageEvent<unknown>): void => {
  const msg = validateMessage(event.data);
  if (!msg) return;

  if (msg.action === 'response' && msg.requestId) {
    if (msg.error !== undefined && msg.error !== null && msg.error !== false) {
      requestHandler.handle(msg.requestId, msg.error, true);
    } else {
      requestHandler.handle(msg.requestId, msg.payload, false);
    }
    return;
  }

  if (msg.bridge) {
    const targetBridge = findBridgeByKey(msg.bridge);
    if (!targetBridge) return;
    void targetBridge.handleMessage(msg.action, msg.payload, msg.requestId);
    return;
  }

  if (msg.card) {
    const targetCard =
      activeCardsById.get(msg.card) ?? queue.value.find((c) => c.id === msg.card);
    if (!targetCard) return;

    // Verify that window messages claiming to come from a card originate from its front or back iframe
    if (!targetCard.ownsWindow(event.source)) {
      return;
    }

    void targetCard.handleMessage(msg.action, msg.payload, msg.requestId, event.source);
    return;
  }

  // Fallback: allow card iframes to post messages without repeating `card: cardId`
  const ownerCard = findCardByWindow(event.source);
  if (ownerCard) {
    void ownerCard.handleMessage(msg.action, msg.payload, msg.requestId, event.source);
  }
};

function broadcastToMountedCards(fn: (card: CardBridge) => void): void {
  const visited = new Set<CardBridge>();
  for (const card of queue.value) {
    visited.add(card);
    fn(card);
  }
  for (const card of activeCardsById.values()) {
    if (visited.has(card)) continue;
    visited.add(card);
    fn(card);
  }
}

function ensureWindowMessageListener(): void {
  if (windowListenerBound || typeof window === 'undefined') return;
  window.addEventListener('message', messageHandler);
  onVolumeMuteChange((payload) => {
    broadcastToMountedCards((card) => card.pushVolume(payload));
  });
  onThemeStylesheetChange((payload) => {
    broadcastToMountedCards((card) => card.pushStylesheet(payload));
  });
  windowListenerBound = true;
}

function notifyCardSwipeRequest(direction: SwipeDirection, cardBridge: CardBridge): void {
  for (const listener of swipeListeners) {
    listener(direction, cardBridge);
  }
}

function notifyCardDragStartRequest(request: CardDragStartRequest): void {
  for (const listener of dragStartListeners) {
    listener(request);
  }
}

function notifyCardDragMoveRequest(request: CardDragMoveRequest): void {
  for (const listener of dragMoveListeners) {
    listener(request);
  }
}

function notifyCardDragEndRequest(request: CardDragEndRequest): void {
  for (const listener of dragEndListeners) {
    listener(request);
  }
}

async function readWorkerBlob(rootDir: string): Promise<Blob | null> {
  let listing;
  try {
    listing = await Filesystem.readdir({
      directory: Directory.Data,
      path: rootDir,
    });
  } catch {
    return null;
  }

  const algorithmFile = listing.files.find((f) => f.name === 'algorithm.js');
  if (!algorithmFile) return null;

  const content = await Filesystem.readFile({
    directory: Directory.Data,
    path: `${rootDir}/algorithm.js`,
    encoding: Encoding.UTF8,
  });

  const source = content.data instanceof Blob ? await content.data.text() : content.data;
  return new Blob([source], { type: 'text/javascript' });
}

async function openSubjectLocalDatabase(rootDir: string): Promise<LocalDatabase | null> {
  let listing;
  try {
    listing = await Filesystem.readdir({
      directory: Directory.Data,
      path: rootDir,
    });
  } catch {
    return null;
  }

  const dbFile =
    listing.files.find((f) => f.name === 'database.sqlite') ??
    listing.files.find((f) => f.name === 'database.db') ??
    listing.files.find((f) => /\.(sqlite|sqlite3|db)$/i.test(f.name));

  if (!dbFile) return null;

  const localDb = new LocalDatabase({
    directory: Directory.Data,
    path: `${rootDir}/${dbFile.name}`,
  });
  await localDb.load();
  return localDb;
}

async function initializeSubjectRuntime(
  subject: SubjectWithSessions,
): Promise<{ subjectAlgo: SubjectAlgo; bridge: AlgorithmBridge } | null> {
  const rootDir = normalizeRootDir(subject.root);
  if (!rootDir) return null;

  const [workerBlob, localDb] = await Promise.all([
    readWorkerBlob(rootDir),
    openSubjectLocalDatabase(rootDir),
  ]);

  if (!workerBlob) {
    console.warn(`[useScroller] Skipping subject "${subject.id}": missing algorithm.js`);
    await localDb?.close();
    return null;
  }

  const bridge = new AlgorithmBridge(workerBlob, localDb, {
    rootPath: rootDir,
    subjectId: subject.id,
    subjectName: subject.name?.trim() || subject.id,
    initialState: parseJsonObject(subject.stateJson),
    onMessageEvent: messageHandler,
    onWorkerError: (err) => {
      error.value = `Algorithm worker error (${subject.name || subject.id}): ${err.message}`;
    },
  });

  const subjectAlgo: SubjectAlgo = {
    ...subject,
    root: rootDir,
    totalTime: subject.sessions.reduce((acc, s) => acc + s.durationMs, 0),
    totalSession: subject.sessions.length,
    currentDebt: 0,
    bridge,
  };

  return { subjectAlgo, bridge };
}

function disposeTestBridge(): void {
  if (testBridge.value) {
    testBridge.value.dispose();
    testBridge.value = null;
  }
}

function disposeAllWorkers(): void {
  disposeTestBridge();
  for (const bridge of Object.values(workers.value)) {
    bridge.dispose();
  }
  workers.value = {};
  activeCardsById.clear();
  inFlightReviewKeys.clear();
  queue.value = [];
}

export function onCardRequestedSwipe(
  listener: (direction: SwipeDirection, cardBridge: CardBridge) => void,
): () => void {
  swipeListeners.add(listener);
  return () => {
    swipeListeners.delete(listener);
  };
}

export function onCardRequestedDragStart(
  listener: (request: CardDragStartRequest) => void,
): () => void {
  dragStartListeners.add(listener);
  return () => {
    dragStartListeners.delete(listener);
  };
}

export function onCardRequestedDragMove(
  listener: (request: CardDragMoveRequest) => void,
): () => void {
  dragMoveListeners.add(listener);
  return () => {
    dragMoveListeners.delete(listener);
  };
}

export function onCardRequestedDragEnd(
  listener: (request: CardDragEndRequest) => void,
): () => void {
  dragEndListeners.add(listener);
  return () => {
    dragEndListeners.delete(listener);
  };
}

export function useScroller() {
  const { settings } = useSettings();
  const visibleCards = computed(() =>
    queue.value.slice(0, Math.max(1, settings.queueLimit)),
  );
  const topCard = computed<CardBridge | null>(() => queue.value[0] ?? null);
  const currentSubject = computed<SubjectAlgo | null>(() => {
    if (isTestSession.value && testBridge.value) {
      return {
        id: DEV_SERVER_SUBJECT_ID,
        name: testBridge.value.subjectName,
        description: testSessionServerUrl.value ?? 'Pulled from local dev server',
        root: DEV_SERVER_ROOT,
        sessionDurationMs: 15 * 60_000,
        timeProportion: 1,
        sessionProportion: 1,
        lambda: 0.5,
        totalTime: 0,
        totalSession: 0,
        currentDebt: 0,
        bridge: testBridge.value,
      };
    }
    return algorithm.value?.currentSubject ?? null;
  });
  const totalSorted = computed(() => history.value.length);
  const canUndo = computed(() => history.value.length > 0);
  const lastAction = computed<ScrollerSortedEntry | null>(() => history.value[0] ?? null);
  const queueLength = computed(() => queue.value.length);

  async function initSubjects(): Promise<void> {
    if (initInFlight) return initInFlight;

    initInFlight = (async () => {
      loading.value = true;
      error.value = null;
      ready.value = false;

      try {
        ensureWindowMessageListener();
        disposeAllWorkers();

        const subjects = await listActiveSubjectsWithSessions();
        const results = await Promise.allSettled(
          subjects.map((subject) => initializeSubjectRuntime(subject)),
        );

        const algoCandidates: SubjectAlgo[] = [];
        const nextWorkers: Record<string, AlgorithmBridge> = {};

        for (let i = 0; i < results.length; i += 1) {
          const outcome = results[i];
          if (outcome.status === 'rejected') {
            console.error(
              `[useScroller] Failed to initialize subject "${subjects[i]?.id}":`,
              outcome.reason,
            );
            continue;
          }
          if (!outcome.value) continue;

          const { subjectAlgo, bridge } = outcome.value;
          nextWorkers[subjectAlgo.id] = bridge;
          algoCandidates.push(subjectAlgo);
        }

        workers.value = nextWorkers;
        algorithm.value = new ScrollerAlgorithm(algoCandidates);
        ready.value = true;
      } catch (err) {
        error.value =
          err instanceof Error ? err.message : 'Failed to initialize deck subjects.';
        throw err;
      } finally {
        loading.value = false;
        initInFlight = null;
      }
    })();

    return initInFlight;
  }

  function getActiveBridge(): AlgorithmBridge | null {
    return isTestSession.value
      ? testBridge.value
      : (algorithm.value?.currentSubject?.bridge ?? null);
  }

  function createCardBridge(card: Card, bridge: AlgorithmBridge): CardBridge {
    cardSequenceCounter += 1;
    const cardBridge = markRaw(
      new CardBridge(card, bridge, {
        sequence: cardSequenceCounter,
        onRequestSwipe: notifyCardSwipeRequest,
        onRequestDragStart: notifyCardDragStartRequest,
        onRequestDragMove: notifyCardDragMoveRequest,
        onRequestDragEnd: notifyCardDragEndRequest,
      }),
    );
    activeCardsById.set(cardBridge.id, cardBridge);
    return cardBridge;
  }

  /**
   * Replaces the queue cleanly from the active worker using the configured `queueLimit`.
   */
  async function updateQueue(): Promise<CardBridge[]> {
    if (queueInFlight) {
      await queueInFlight;
      return queue.value;
    }

    const currentBridge = getActiveBridge();
    if (!currentBridge) {
      queue.value = [];
      return [];
    }

    const limit = getQueueLimit();

    queueInFlight = (async () => {
      loading.value = true;
      error.value = null;
      try {
        const rawCards = await currentBridge.getQueue(limit);
        activeCardsById.clear();

        const seenKeys = new Set<string>();
        const nextQueue: CardBridge[] = [];

        for (const card of rawCards) {
          if (nextQueue.length >= limit) break;
          const key = deriveCardKey(card, currentBridge.subjectId);
          if (seenKeys.has(key) || inFlightReviewKeys.has(key)) continue;
          seenKeys.add(key);
          nextQueue.push(createCardBridge(card, currentBridge));
        }

        queue.value = nextQueue;
      } catch (err) {
        error.value =
          err instanceof Error ? err.message : 'Failed to fetch card queue from worker.';
        throw err;
      } finally {
        loading.value = false;
        queueInFlight = null;
      }
    })();

    await queueInFlight;
    return queue.value;
  }

  /**
   * Non-destructively tops up the preloaded queue behind the top card as cards are reviewed.
   * Existing prerendered `CardBridge` instances stay mounted untouched so there is zero iframe
   * reload or visual flicker when promoting cards.
   */
  async function replenishQueue(): Promise<void> {
    if (refillInFlight) {
      refillRequestedAgain = true;
      return refillInFlight;
    }

    const runPass = async (): Promise<void> => {
      const currentBridge = getActiveBridge();
      if (!currentBridge) return;

      const limit = getQueueLimit();
      if (queue.value.length >= limit) return;

      try {
        const rawCards = await currentBridge.getQueue(limit);

        // Verify the active bridge did not change while awaiting the worker
        if (getActiveBridge() !== currentBridge) return;

        const existingKeys = new Set(queue.value.map((c) => c.cardKey));
        const additions: CardBridge[] = [];

        for (const card of rawCards) {
          if (queue.value.length + additions.length >= limit) break;
          const key = deriveCardKey(card, currentBridge.subjectId);
          if (existingKeys.has(key) || inFlightReviewKeys.has(key)) continue;
          existingKeys.add(key);
          additions.push(createCardBridge(card, currentBridge));
        }

        if (additions.length > 0) {
          queue.value = [...queue.value, ...additions];
        } else if (queue.value.length === 0 && !isTestSession.value && algorithm.value) {
          // Current subject has no remaining due cards; advance to the next scheduled subject
          await startSessionAndLoadQueue(true);
        }
      } catch (err) {
        console.error('[useScroller] Background queue replenish failed:', err);
      }
    };

    refillInFlight = (async () => {
      do {
        refillRequestedAgain = false;
        await runPass();
      } while (refillRequestedAgain);
    })().finally(() => {
      refillInFlight = null;
    });

    return refillInFlight;
  }

  if (!queueLimitWatcherBound) {
    queueLimitWatcherBound = true;
    watch(
      () => settings.queueLimit,
      (nextLimit) => {
        if (!ready.value || !getActiveBridge()) return;
        if (queue.value.length < nextLimit) {
          void replenishQueue();
        }
      },
    );
  }

  async function startSessionAndLoadQueue(forceNext = false): Promise<void> {
    if (isTestSession.value) {
      await updateQueue();
      return;
    }
    if (!algorithm.value) return;
    if (forceNext && algorithm.value.currentSession) {
      algorithm.value.endSession();
    }
    const selected = await algorithm.value.startSession(forceNext);
    if (!selected) {
      queue.value = [];
      return;
    }
    await updateQueue();
  }

  async function startTestSession(serverUrl?: string): Promise<void> {
    loading.value = true;
    error.value = null;

    try {
      ensureWindowMessageListener();
      disposeTestBridge();

      const [workerBlob, localDb, deckMeta] = await Promise.all([
        readWorkerBlob(DEV_SERVER_ROOT),
        openSubjectLocalDatabase(DEV_SERVER_ROOT),
        readLocalDeckMetadata(DEV_SERVER_ROOT),
      ]);

      if (!workerBlob) {
        await localDb?.close();
        throw new Error(
          'No dev server deck pulled yet. Click "Pull from server" before starting a test session.',
        );
      }

      const bridge = markRaw(
        new AlgorithmBridge(workerBlob, localDb, {
          rootPath: DEV_SERVER_ROOT,
          subjectId: DEV_SERVER_SUBJECT_ID,
          subjectName: deckMeta?.name || 'Server Test Deck',
          initialState: deckMeta?.baseState ?? {},
          onMessageEvent: messageHandler,
          onWorkerError: (err) => {
            error.value = `Test server worker error: ${err.message}`;
          },
        }),
      );

      testBridge.value = bridge;
      isTestSession.value = true;
      testSessionServerUrl.value = serverUrl ?? testSessionServerUrl.value;
      inFlightReviewKeys.clear();
      resetHistory();
      ready.value = true;

      await updateQueue();
    } catch (err) {
      disposeTestBridge();
      isTestSession.value = false;
      error.value = err instanceof Error ? err.message : 'Failed to start test session.';
      throw err;
    } finally {
      loading.value = false;
    }
  }

  async function exitTestSession(): Promise<void> {
    if (!isTestSession.value) return;
    disposeTestBridge();
    isTestSession.value = false;
    testSessionServerUrl.value = null;
    resetHistory();
    activeCardsById.clear();
    inFlightReviewKeys.clear();
    queue.value = [];
    await initSubjects();
    await startSessionAndLoadQueue(true);
  }

  async function swipeTopCard(direction: SwipeDirection): Promise<ScrollerSortedEntry | null> {
    const current = queue.value[0];
    if (!current) return null;

    queue.value = queue.value.slice(1);
    current.detachIframe();

    const rating = getRatingForDirection(direction);

    const entry: ScrollerSortedEntry = markRaw({
      cardBridge: current,
      direction,
      rating,
      sortedAt: Date.now(),
      title: current.title,
      subjectName: current.subjectName,
      sequence: current.sequence,
      summary: current.summary ?? undefined,
    });

    buckets[direction] = [entry, ...buckets[direction]];
    history.value = [entry, ...history.value];

    void triggerSortHaptic(direction);

    // Track this card while its review RPC is in flight, then immediately replenish the preloaded queue
    const reviewKey = current.cardKey;
    inFlightReviewKeys.add(reviewKey);

    void current
      .review(rating)
      .catch((err) => {
        console.error(`[useScroller] Review failed for card "${current.id}":`, err);
      })
      .finally(() => {
        inFlightReviewKeys.delete(reviewKey);
        void replenishQueue();
      });

    return entry;
  }

  function undoLastSwipe(): ScrollerSortedEntry | null {
    const [last, ...rest] = history.value;
    if (!last) return null;

    history.value = rest;
    buckets[last.direction] = buckets[last.direction].filter(
      (item) => item.cardBridge.id !== last.cardBridge.id,
    );

    activeCardsById.set(last.cardBridge.id, last.cardBridge);
    queue.value = [last.cardBridge, ...queue.value];
    void triggerUndoHaptic();
    return last;
  }

  function restoreFromBucket(direction: SwipeDirection, cardId: string): boolean {
    const bucketList = buckets[direction];
    const index = bucketList.findIndex((item) => item.cardBridge.id === cardId);
    if (index === -1) return false;

    const entry = bucketList[index] as ScrollerSortedEntry;
    buckets[direction] = bucketList.filter((_, i) => i !== index);
    history.value = history.value.filter((item) => item.cardBridge.id !== cardId);

    activeCardsById.set(entry.cardBridge.id, entry.cardBridge);
    queue.value = [entry.cardBridge, ...queue.value];
    void triggerUndoHaptic();
    return true;
  }

  async function reloadCurrentWorker(): Promise<void> {
    const bridge = isTestSession.value
      ? testBridge.value
      : (algorithm.value?.currentSubject?.bridge ?? null);
    if (!bridge) return;
    error.value = null;
    await bridge.reload({ resetAttempts: true });
    await updateQueue();
  }

  function resetHistory(): void {
    history.value = [];
    buckets.up = [];
    buckets.right = [];
    buckets.down = [];
    buckets.left = [];
  }

  function dispose(): void {
    disposeAllWorkers();
    algorithm.value = null;
    isTestSession.value = false;
    testSessionServerUrl.value = null;
    ready.value = false;
  }

  return {
    queue,
    visibleCards,
    topCard,
    currentSubject,
    algorithm,
    workers,
    testBridge,
    isTestSession,
    testSessionServerUrl,
    ready,
    loading,
    error,
    history,
    buckets,
    totalSorted,
    queueLength,
    canUndo,
    lastAction,
    initSubjects,
    startSessionAndLoadQueue,
    startTestSession,
    exitTestSession,
    updateQueue,
    replenishQueue,
    swipeTopCard,
    undoLastSwipe,
    restoreFromBucket,
    reloadCurrentWorker,
    resetHistory,
    dispose,
  };
}