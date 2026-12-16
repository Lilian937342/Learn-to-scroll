import { updateSubjectStateJson } from '@/db/repositories/subjects';
import { LocalDatabase, type LocalSqlMethod } from '@/services/localDatabase';
import { requestHandler, toPlainClone } from '@/services/requestHandler';
import {
  getVolumeState,
  onVolumeMuteChange,
  type VolumeStatePayload,
} from '@/services/volumeState';
import type { ReviewRating } from '@/types/card';

export type { ReviewRating };

export type WorkerBridgeStatus = 'idle' | 'ready' | 'reloading' | 'error' | 'disposed';

export interface Card {
  id?: string;
  title?: string;
  versoPath: string;
  data: Record<string, unknown>;
  state: Record<string, unknown>;
  endState?: Record<string, unknown>;
}

export interface ReviewMetadata {
  flipped: boolean;
  isFlipped: boolean;
  flipCount: number;
  hasBack: boolean;
}

export interface AlgorithmBridgeOptions {
  rootPath?: string | null;
  subjectId?: string;
  subjectName?: string;
  initialState?: Record<string, unknown>;
  workerOptions?: WorkerOptions;
  maxAutoRestarts?: number;
  onMessageEvent?: (event: MessageEvent) => void;
  onWorkerError?: (error: Error, bridge: AlgorithmBridge) => void;
  onStateUpdated?: (subjectId: string, state: Record<string, unknown>) => void;
}

function generateBridgeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `bridge-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `bridge-${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36)}`;
}

function joinNormalizedPath(rootPath: string | null, relativePath: string): string {
  const cleanRel = relativePath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('/');

  if (!rootPath) return cleanRel;

  const cleanRoot = rootPath.replace(/\\/g, '/').replace(/\/+$/, '');
  return cleanRel ? `${cleanRoot}/${cleanRel}` : cleanRoot;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeCard(raw: unknown, rootPath: string | null): Card | null {
  if (!isPlainRecord(raw)) return null;

  const versoCandidate = raw.versoPath ?? raw.subfolder ?? raw.path;
  if (typeof versoCandidate !== 'string' || !versoCandidate.trim()) {
    return null;
  }

  return {
    id: typeof raw.id === 'string' ? raw.id : undefined,
    title: typeof raw.title === 'string' ? raw.title : undefined,
    versoPath: joinNormalizedPath(rootPath, versoCandidate),
    data: isPlainRecord(raw.data) ? raw.data : {},
    state: isPlainRecord(raw.state) ? raw.state : {},
    endState: isPlainRecord(raw.endState) ? raw.endState : undefined,
  };
}

/**
 * Manages an isolated algorithm Web Worker created internally from a `Blob`.
 * Because the bridge owns the `Blob` and Worker lifecycle, crashed workers can be
 * cleanly terminated and reloaded on demand or automatically after an error.
 */
export class AlgorithmBridge {
  readonly id: string;
  readonly subjectId: string;
  readonly subjectName: string;

  private readonly workerBlob: Blob;
  private readonly workerOptions?: WorkerOptions;
  private readonly maxAutoRestarts: number;
  private readonly onMessageEvent?: (event: MessageEvent) => void;
  private readonly onWorkerError?: (error: Error, bridge: AlgorithmBridge) => void;
  private readonly onStateUpdated?: (subjectId: string, state: Record<string, unknown>) => void;

  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private restartCount = 0;
  private reloadPromise: Promise<void> | null = null;
  private stateSnapshot: Record<string, unknown>;
  private unsubscribeVolume: (() => void) | null = null;

  database: LocalDatabase | null = null;
  rootPath: string | null = null;
  queue: Card[] = [];
  status: WorkerBridgeStatus = 'idle';
  lastError: Error | null = null;

  constructor(
    workerBlob: Blob,
    database?: LocalDatabase | null,
    options: AlgorithmBridgeOptions = {},
  ) {
    if (!(workerBlob instanceof Blob)) {
      throw new TypeError('AlgorithmBridge requires a Blob containing the worker script.');
    }

    this.workerBlob = workerBlob;
    this.database = database ?? null;
    this.id = generateBridgeId();
    this.subjectId = options.subjectId ?? this.id;
    this.subjectName = options.subjectName ?? this.subjectId;
    this.rootPath = options.rootPath ?? null;
    this.stateSnapshot = options.initialState ? { ...options.initialState } : {};
    this.workerOptions = options.workerOptions;
    this.maxAutoRestarts = options.maxAutoRestarts ?? 3;
    this.onMessageEvent = options.onMessageEvent;
    this.onWorkerError = options.onWorkerError;
    this.onStateUpdated = options.onStateUpdated;

    this.unsubscribeVolume = onVolumeMuteChange((payload) => {
      this.notifyVolumeChange(payload);
    });

    this.spawnWorker();
  }

  private notifyVolumeChange(payload: VolumeStatePayload): void {
    if (!this.worker || this.status === 'disposed') return;
    this.worker.postMessage(
      toPlainClone({
        action: 'volume',
        event: 'volume',
        payload: { muted: payload.muted },
      }),
    );
  }

  private readonly boundMessageListener = (event: MessageEvent) => {
    this.handleRawWorkerMessage(event);
  };

  private readonly boundErrorListener = (event: ErrorEvent) => {
    event.preventDefault?.();
    const error = new Error(
      event.message || `Worker crashed for subject "${this.subjectName}"`,
    );
    this.handleWorkerCrash(error);
  };

  private readonly boundMessageErrorListener = () => {
    const error = new Error(
      `Worker message deserialization failed for subject "${this.subjectName}"`,
    );
    this.handleWorkerCrash(error);
  };

  private spawnWorker(): Worker {
    this.teardownWorkerInstance();

    const url = URL.createObjectURL(this.workerBlob);
    const worker = new Worker(url, this.workerOptions);

    this.workerUrl = url;
    this.worker = worker;
    this.status = 'ready';
    this.lastError = null;

    worker.addEventListener('message', this.boundMessageListener);
    worker.addEventListener('error', this.boundErrorListener);
    worker.addEventListener('messageerror', this.boundMessageErrorListener);

    worker.postMessage(
      toPlainClone({
        action: 'state',
        payload: {
          bridgeId: this.id,
          subjectId: this.subjectId,
          state: this.stateSnapshot,
        },
      }),
    );

    return worker;
  }

  private teardownWorkerInstance(): void {
    if (this.worker) {
      const deadWorker = this.worker;
      this.worker = null;
      deadWorker.removeEventListener('message', this.boundMessageListener);
      deadWorker.removeEventListener('error', this.boundErrorListener);
      deadWorker.removeEventListener('messageerror', this.boundMessageErrorListener);
      requestHandler.rejectAllForTarget(deadWorker, 'Algorithm worker was reloaded or disposed');
      deadWorker.terminate();
    }

    if (this.workerUrl) {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }
  }

  private handleWorkerCrash(error: Error): void {
    if (this.status === 'disposed') return;

    this.lastError = error;
    this.status = 'error';
    console.error(`[AlgorithmBridge:${this.subjectId}] Worker error:`, error);
    this.onWorkerError?.(error, this);

    this.teardownWorkerInstance();

    if (this.restartCount < this.maxAutoRestarts) {
      this.restartCount += 1;
      void this.reload({ resetAttempts: false }).catch((reloadError) => {
        console.error(
          `[AlgorithmBridge:${this.subjectId}] Automatic worker reload failed:`,
          reloadError,
        );
      });
    }
  }

  /**
   * Terminates any existing worker and creates a fresh Worker instance from the stored Blob.
   */
  async reload(options: { resetAttempts?: boolean } = {}): Promise<void> {
    if (this.status === 'disposed') {
      throw new Error(`Cannot reload disposed AlgorithmBridge "${this.subjectId}".`);
    }

    if (options.resetAttempts !== false) {
      this.restartCount = 0;
    }

    if (this.reloadPromise) {
      return this.reloadPromise;
    }

    this.status = 'reloading';
    this.reloadPromise = Promise.resolve()
      .then(() => {
        this.spawnWorker();
      })
      .finally(() => {
        this.reloadPromise = null;
      });

    return this.reloadPromise;
  }

  private async ensureWorker(): Promise<Worker> {
    if (this.status === 'disposed') {
      throw new Error(`AlgorithmBridge "${this.subjectId}" has been disposed.`);
    }
    if (this.reloadPromise) {
      await this.reloadPromise;
    }
    if (!this.worker) {
      await this.reload({ resetAttempts: false });
    }
    if (!this.worker) {
      throw new Error(`Worker unavailable for subject "${this.subjectId}".`);
    }
    return this.worker;
  }

  private handleRawWorkerMessage(event: MessageEvent): void {
    // Allow centralized messageHandler in useScroller to inspect/route messages if registered.
    if (this.onMessageEvent) {
      this.onMessageEvent(event);
      return;
    }

    const msg = event.data;
    if (!isPlainRecord(msg)) return;

    const action =
      typeof msg.action === 'string'
        ? msg.action
        : typeof msg.event === 'string'
          ? msg.event
          : null;
    if (!action) return;

    const requestId = typeof msg.requestId === 'string' ? msg.requestId : undefined;
    const payload = isPlainRecord(msg.payload) ? msg.payload : {};

    if (action === 'response' && requestId) {
      if (msg.error) {
        requestHandler.handle(requestId, msg.error, true);
      } else {
        requestHandler.handle(requestId, msg.payload, false);
      }
      return;
    }

    void this.handleMessage(action, payload, requestId);
  }

  async sendWorkerRequest<T>(
    action: string,
    payload: Record<string, unknown>,
    timeout = 10000,
  ): Promise<T> {
    const worker = await this.ensureWorker();
    try {
      const result = await requestHandler.sendRequest<T>(action, payload, worker, timeout);
      this.restartCount = 0;
      return result;
    } catch (error) {
      // If the worker crashed mid-request, reload cleanly once so subsequent calls recover.
      if (!this.worker && this.status !== 'disposed' && this.restartCount < this.maxAutoRestarts) {
        this.restartCount += 1;
        await this.reload({ resetAttempts: false });
      }
      throw error;
    }
  }

  private replyToWorker(requestId: string | undefined, payload: unknown, error?: string): void {
    if (!requestId || !this.worker) return;
    this.worker.postMessage(
      toPlainClone({
        requestId,
        action: 'response',
        event: 'response',
        ...(error ? { error } : { payload }),
      }),
    );
  }

  async handleMessage(
    action: string,
    payload: Record<string, unknown>,
    requestId?: string,
  ): Promise<void> {
    switch (action) {
      case 'sql':
      case 'db:query': {
        if (!this.database) {
          this.replyToWorker(requestId, null, 'No local database attached to this subject.');
          return;
        }
        const sql = typeof payload.sql === 'string' ? payload.sql : '';
        const params = Array.isArray(payload.params) ? payload.params : [];
        const method: LocalSqlMethod =
          payload.method === 'run' ||
          payload.method === 'get' ||
          payload.method === 'values'
            ? payload.method
            : 'all';

        try {
          const result = await this.database.execute(sql, params, method);
          this.replyToWorker(requestId, result.rows);
        } catch (err) {
          this.replyToWorker(
            requestId,
            null,
            err instanceof Error ? err.message : 'SQL execution failed',
          );
        }
        return;
      }

      case 'state':
      case 'state:set':
      case 'state:update':
      case 'setState':
      case 'updateState': {
        const nextState = isPlainRecord(payload.state) ? payload.state : payload;
        try {
          await this.applyStateUpdate(nextState, { persist: true, notifyWorker: false });
          this.replyToWorker(requestId, { ok: true, state: this.getState() });
        } catch (err) {
          this.replyToWorker(
            requestId,
            null,
            err instanceof Error ? err.message : 'Failed to persist subject state',
          );
        }
        return;
      }

      case 'state:patch':
      case 'patchState':
      case 'mergeState': {
        const patch = isPlainRecord(payload.patch)
          ? payload.patch
          : isPlainRecord(payload.state)
            ? payload.state
            : payload;
        try {
          await this.applyStateUpdate(
            { ...this.stateSnapshot, ...patch },
            { persist: true, notifyWorker: false },
          );
          this.replyToWorker(requestId, { ok: true, state: this.getState() });
        } catch (err) {
          this.replyToWorker(
            requestId,
            null,
            err instanceof Error ? err.message : 'Failed to patch subject state',
          );
        }
        return;
      }

      case 'volume':
      case 'getVolume':
      case 'volume:get': {
        const volumePayload = getVolumeState();
        if (requestId) {
          this.replyToWorker(requestId, volumePayload);
        } else {
          this.notifyVolumeChange(volumePayload);
        }
        return;
      }

      default:
        if (requestId) {
          this.replyToWorker(requestId, null, `Unsupported bridge action "${action}"`);
        }
    }
  }

  getState(): Record<string, unknown> {
    return { ...this.stateSnapshot };
  }

  /**
   * Updates the in-memory state snapshot, optionally persists it to SQLite,
   * and pushes the refreshed state payload to the running algorithm Web Worker.
   */
  async applyStateUpdate(
    nextState: Record<string, unknown>,
    options: { persist?: boolean; notifyWorker?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    const cloned = toPlainClone(nextState);
    this.stateSnapshot = isPlainRecord(cloned) ? { ...cloned } : {};

    if (options.persist !== false) {
      await updateSubjectStateJson(this.subjectId, this.stateSnapshot);
    }

    if (options.notifyWorker !== false && this.worker && this.status !== 'disposed') {
      this.worker.postMessage(
        toPlainClone({
          action: 'state',
          payload: {
            bridgeId: this.id,
            subjectId: this.subjectId,
            state: this.stateSnapshot,
          },
        }),
      );
    }

    this.onStateUpdated?.(this.subjectId, this.stateSnapshot);
    return this.getState();
  }

  async getQueue(limit?: number): Promise<Card[]> {
    const safeLimit =
      typeof limit === 'number' && Number.isFinite(limit) && limit > 0
        ? Math.floor(limit)
        : undefined;
    const payload = safeLimit !== undefined ? { limit: safeLimit } : {};
    const response = await this.sendWorkerRequest<{ queue?: unknown[] } | unknown[]>(
      'queue',
      payload,
    );
    const rawItems = Array.isArray(response)
      ? response
      : isPlainRecord(response) && Array.isArray(response.queue)
        ? response.queue
        : [];

    const cards = rawItems
      .map((item) => normalizeCard(item, this.rootPath))
      .filter((card): card is Card => card !== null);

    this.queue = safeLimit !== undefined ? cards.slice(0, safeLimit) : cards;
    return this.queue;
  }

  async reviewCard(
    card: Card,
    rating: ReviewRating,
    meta?: Partial<ReviewMetadata>,
  ): Promise<unknown> {
    return this.sendWorkerRequest('review', {
      card,
      rating,
      flipped: meta?.flipped ?? false,
      isFlipped: meta?.isFlipped ?? false,
      flipCount: meta?.flipCount ?? 0,
      hasBack: meta?.hasBack ?? false,
    });
  }

  async getUrgencyCoeff(): Promise<number> {
    try {
      const response = await this.sendWorkerRequest<{ urgency?: number } | number>(
        'urgency',
        {},
        5000,
      );
      const value =
        typeof response === 'number'
          ? response
          : isPlainRecord(response) && typeof response.urgency === 'number'
            ? response.urgency
            : 1;

      return Number.isFinite(value) ? value : 1;
    } catch (error) {
      console.warn(
        `[AlgorithmBridge:${this.subjectId}] Falling back to urgency=1 after error:`,
        error,
      );
      return 1;
    }
  }

  dispose(): void {
    this.status = 'disposed';
    this.unsubscribeVolume?.();
    this.unsubscribeVolume = null;
    this.teardownWorkerInstance();
    void this.database?.close();
  }
}