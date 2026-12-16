import { Directory, Filesystem } from '@capacitor/filesystem';
import { updateSubjectStateJson } from '@/db/repositories/subjects';
import type { AlgorithmBridge } from '@/services/algoBridge';
import { triggerHapticFeedback } from '@/services/capacitor';
import { LocalDatabase, type LocalSqlMethod } from '@/services/localDatabase';
import { toPlainClone } from '@/services/requestHandler';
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

export interface DeckSettingsBridgeOptions {
  subjectId: string;
  subjectName: string;
  description: string;
  version: string;
  rootPath: string;
  initialState: Record<string, unknown>;
  /** True when inspecting the isolated dev-server test deck (not stored in SQLite subjects table). */
  isTestDeck?: boolean;
  /** Optional live AlgorithmBridge to keep in sync when state changes and share its LocalDatabase. */
  algorithmBridge?: AlgorithmBridge | null;
  onStateChanged?: (nextState: Record<string, unknown>) => void;
  onRequestReloadQueue?: () => Promise<void> | void;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function generateSettingsBridgeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `settings-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `settings-${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36)}`;
}

async function openFallbackLocalDatabase(rootPath: string): Promise<LocalDatabase | null> {
  const cleanRoot = rootPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleanRoot) return null;

  let listing;
  try {
    listing = await Filesystem.readdir({
      directory: Directory.Data,
      path: cleanRoot,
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
    path: `${cleanRoot}/${dbFile.name}`,
  });
  await localDb.load();
  return localDb;
}

/**
 * Connects a deck's `/settings` dashboard iframe to Quadsort's persisted SQLite `state_json`,
 * its live AlgorithmBridge worker (if active), and the deck's local SQLite database.
 */
export class DeckSettingsBridge {
  readonly id: string;
  readonly subjectId: string;
  readonly subjectName: string;
  readonly description: string;
  readonly version: string;
  readonly rootPath: string;
  readonly isTestDeck: boolean;

  private readonly algorithmBridge: AlgorithmBridge | null;
  private readonly onStateChanged?: (nextState: Record<string, unknown>) => void;
  private readonly onRequestReloadQueue?: () => Promise<void> | void;

  private iframe: HTMLIFrameElement | null = null;
  private stateSnapshot: Record<string, unknown>;
  private ownedLocalDb: LocalDatabase | null = null;
  private dbLoadPromise: Promise<LocalDatabase | null> | null = null;
  private unsubscribeVolume: (() => void) | null = null;
  private unsubscribeStylesheet: (() => void) | null = null;
  private disposed = false;

  constructor(options: DeckSettingsBridgeOptions) {
    this.id = generateSettingsBridgeId();
    this.subjectId = options.subjectId;
    this.subjectName = options.subjectName;
    this.description = options.description;
    this.version = options.version;
    this.rootPath = options.rootPath;
    this.isTestDeck = Boolean(options.isTestDeck);
    this.algorithmBridge = options.algorithmBridge ?? null;
    this.onStateChanged = options.onStateChanged;
    this.onRequestReloadQueue = options.onRequestReloadQueue;
    this.stateSnapshot = isPlainRecord(options.initialState)
      ? { ...toPlainClone(options.initialState) }
      : {};

    this.unsubscribeVolume = onVolumeMuteChange((payload) => {
      this.pushVolumeToIframe(payload);
    });
    this.unsubscribeStylesheet = onThemeStylesheetChange((payload) => {
      this.pushStylesheetToIframe(payload);
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('message', this.boundWindowMessageHandler);
    }
  }

  private readonly boundWindowMessageHandler = (event: MessageEvent<unknown>): void => {
    if (this.disposed) return;
    if (!this.iframe?.contentWindow || event.source !== this.iframe.contentWindow) {
      return;
    }

    const raw = event.data;
    if (!isPlainRecord(raw)) return;

    const action =
      typeof raw.action === 'string'
        ? raw.action
        : typeof raw.event === 'string'
          ? raw.event
          : null;
    if (!action) return;

    const payload = isPlainRecord(raw.payload) ? raw.payload : {};
    const requestId = typeof raw.requestId === 'string' ? raw.requestId : undefined;

    void this.handleMessage(action, payload, requestId);
  };

  getState(): Record<string, unknown> {
    return { ...this.stateSnapshot };
  }

  attachIframe(iframe: HTMLIFrameElement): void {
    this.iframe = iframe;
    this.pushStateToIframe();
  }

  detachIframe(): void {
    this.iframe = null;
  }

  pushStateToIframe(): void {
    if (!this.iframe?.contentWindow || this.disposed) return;
    this.iframe.contentWindow.postMessage(
      toPlainClone({
        action: 'state',
        payload: {
          bridgeId: this.id,
          subjectId: this.subjectId,
          subjectName: this.subjectName,
          description: this.description,
          version: this.version,
          root: this.rootPath,
          isTestDeck: this.isTestDeck,
          state: this.stateSnapshot,
        },
      }),
      '*',
    );
  }

  pushVolumeToIframe(payload: VolumeStatePayload = getVolumeState()): void {
    if (!this.iframe?.contentWindow || this.disposed) return;
    this.iframe.contentWindow.postMessage(
      toPlainClone({
        action: 'volume',
        event: 'volume',
        payload: { muted: payload.muted },
      }),
      '*',
    );
  }

  pushStylesheetToIframe(payload: SharedStylesheetPayload = getSharedStylesheetPayload()): void {
    if (!this.iframe?.contentWindow || this.disposed) return;
    this.iframe.contentWindow.postMessage(
      toPlainClone({
        action: 'stylesheet',
        event: 'stylesheet',
        payload,
      }),
      '*',
    );
  }

  private replyToIframe(
    requestId: string | undefined,
    payload: unknown,
    error?: string,
  ): void {
    if (!requestId || !this.iframe?.contentWindow || this.disposed) return;
    this.iframe.contentWindow.postMessage(
      toPlainClone({
        requestId,
        action: 'response',
        event: 'response',
        ...(error ? { error } : { payload }),
      }),
      '*',
    );
  }

  private async resolveLocalDatabase(): Promise<LocalDatabase | null> {
    if (this.algorithmBridge?.database) {
      return this.algorithmBridge.database;
    }
    if (this.ownedLocalDb) {
      return this.ownedLocalDb;
    }
    if (!this.dbLoadPromise) {
      this.dbLoadPromise = openFallbackLocalDatabase(this.rootPath).then((db) => {
        if (this.disposed) {
          void db?.close();
          return null;
        }
        this.ownedLocalDb = db;
        return db;
      });
    }
    return this.dbLoadPromise;
  }

  async persistState(nextState: Record<string, unknown>): Promise<Record<string, unknown>> {
    const cloned = toPlainClone(nextState);
    const normalized = isPlainRecord(cloned) ? { ...cloned } : {};
    this.stateSnapshot = normalized;

    if (!this.isTestDeck) {
      await updateSubjectStateJson(this.subjectId, normalized);
    }

    if (this.algorithmBridge && this.algorithmBridge.status !== 'disposed') {
      await this.algorithmBridge.applyStateUpdate(normalized, {
        persist: false,
        notifyWorker: true,
      });
    }

    this.onStateChanged?.(this.getState());
    return this.getState();
  }

  private async handleMessage(
    action: string,
    payload: Record<string, unknown>,
    requestId?: string,
  ): Promise<void> {
    switch (action) {
      case 'getState':
      case 'state:get': {
        const snapshot = this.getState();
        this.replyToIframe(requestId, {
          subjectId: this.subjectId,
          subjectName: this.subjectName,
          state: snapshot,
        });
        if (!requestId) {
          this.pushStateToIframe();
        }
        return;
      }

      case 'state':
      case 'setState':
      case 'updateState':
      case 'state:set':
      case 'state:update': {
        const nextState = isPlainRecord(payload.state) ? payload.state : payload;
        try {
          const saved = await this.persistState(nextState);
          this.replyToIframe(requestId, { ok: true, state: saved });
          this.pushStateToIframe();
        } catch (err) {
          this.replyToIframe(
            requestId,
            null,
            err instanceof Error ? err.message : 'Failed to update deck state.',
          );
        }
        return;
      }

      case 'patchState':
      case 'mergeState':
      case 'state:patch': {
        const patch = isPlainRecord(payload.patch)
          ? payload.patch
          : isPlainRecord(payload.state)
            ? payload.state
            : payload;
        try {
          const saved = await this.persistState({ ...this.stateSnapshot, ...patch });
          this.replyToIframe(requestId, { ok: true, state: saved });
          this.pushStateToIframe();
        } catch (err) {
          this.replyToIframe(
            requestId,
            null,
            err instanceof Error ? err.message : 'Failed to patch deck state.',
          );
        }
        return;
      }

      case 'sql':
      case 'db:query': {
        const localDb = await this.resolveLocalDatabase();
        if (!localDb) {
          this.replyToIframe(requestId, null, 'No local database attached to this deck.');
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
          const result = await localDb.execute(sql, params, method);
          this.replyToIframe(requestId, result.rows);
        } catch (err) {
          this.replyToIframe(
            requestId,
            null,
            err instanceof Error ? err.message : 'SQL execution failed.',
          );
        }
        return;
      }

      case 'refreshQueue':
      case 'reloadQueue': {
        try {
          await this.onRequestReloadQueue?.();
          this.replyToIframe(requestId, { ok: true });
        } catch (err) {
          this.replyToIframe(
            requestId,
            null,
            err instanceof Error ? err.message : 'Failed to refresh queue.',
          );
        }
        return;
      }

      case 'haptic':
      case 'haptics':
      case 'vibrate': {
        const triggered = await triggerHapticFeedback(payload);
        this.replyToIframe(requestId, { ok: triggered });
        return;
      }

      case 'volume':
      case 'getVolume':
      case 'volume:get': {
        const volumePayload = getVolumeState();
        if (requestId) {
          this.replyToIframe(requestId, volumePayload);
        } else {
          this.pushVolumeToIframe(volumePayload);
        }
        return;
      }

      case 'stylesheet':
      case 'getStylesheet':
      case 'theme':
      case 'getTheme': {
        const sheetPayload = getSharedStylesheetPayload();
        if (requestId) {
          this.replyToIframe(requestId, sheetPayload);
        } else {
          this.pushStylesheetToIframe(sheetPayload);
        }
        return;
      }

      default:
        if (requestId) {
          this.replyToIframe(requestId, null, `Unsupported deck settings action "${action}"`);
        }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.iframe = null;
    this.unsubscribeVolume?.();
    this.unsubscribeVolume = null;
    this.unsubscribeStylesheet?.();
    this.unsubscribeStylesheet = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('message', this.boundWindowMessageHandler);
    }
    if (this.ownedLocalDb) {
      const dbToClose = this.ownedLocalDb;
      this.ownedLocalDb = null;
      void dbToClose.close();
    }
  }
}
