import { DIRECTIONS, type SwipeDirection } from '@/types/card';

export interface HostInitPayload {
  cardId: string;
  sequence: number;
  title: string;
  directionLabels: Record<SwipeDirection, string>;
  subjectId?: string;
  subjectName?: string;
}

export interface HostContextResponse {
  data: Record<string, unknown>;
  state: Record<string, unknown>;
  subject: { id: string; name: string } | null;
}

export type HostToIframeMessage =
  | { type: 'host:init'; payload: HostInitPayload }
  | { type: 'host:active'; active: boolean }
  | { type: 'host:ping'; nonce: string }
  | { type: 'host:command'; command: 'reset' }
  | {
      type: 'host:context';
      requestId: string;
      data: Record<string, unknown>;
      state: Record<string, unknown>;
      subject: { id: string; name: string } | null;
    }
  | {
      type: 'host:review-ack';
      requestId: string;
      ok: boolean;
      result?: unknown;
      state?: Record<string, unknown>;
      error?: string;
    };

export type IframeToHostMessage =
  | { type: 'app:state'; summary: string; data?: Record<string, unknown> }
  | { type: 'app:haptic'; intensity: 'light' | 'medium' }
  | { type: 'app:pong'; nonce: string; timestamp: number }
  | { type: 'card:request-sort'; direction: SwipeDirection }
  | { type: 'app:request-context'; requestId: string }
  | { type: 'app:review'; requestId: string; payload: Record<string, unknown> };

function isSwipeDirection(value: unknown): value is SwipeDirection {
  return typeof value === 'string' && (DIRECTIONS as string[]).includes(value);
}

/**
 * Strips Vue reactive Proxies (and non-serializable fields) into plain JSON-safe
 * objects so structured cloning inside postMessage / MessagePort never throws DataCloneError.
 */
function toPlainClone<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

function parseIframeMessage(raw: unknown): IframeToHostMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;

  switch (candidate.type) {
    case 'app:state': {
      if (typeof candidate.summary !== 'string') return null;
      const summary = candidate.summary.trim().slice(0, 80);
      const data =
        candidate.data && typeof candidate.data === 'object' && !Array.isArray(candidate.data)
          ? (candidate.data as Record<string, unknown>)
          : undefined;
      return { type: 'app:state', summary, data };
    }
    case 'app:haptic': {
      const intensity = candidate.intensity === 'medium' ? 'medium' : 'light';
      return { type: 'app:haptic', intensity };
    }
    case 'app:pong': {
      if (typeof candidate.nonce !== 'string') return null;
      const timestamp = typeof candidate.timestamp === 'number' ? candidate.timestamp : Date.now();
      return { type: 'app:pong', nonce: candidate.nonce.slice(0, 32), timestamp };
    }
    case 'card:request-sort': {
      if (!isSwipeDirection(candidate.direction)) return null;
      return { type: 'card:request-sort', direction: candidate.direction };
    }
    case 'app:request-context': {
      if (typeof candidate.requestId !== 'string' || !candidate.requestId) return null;
      return {
        type: 'app:request-context',
        requestId: candidate.requestId.slice(0, 64),
      };
    }
    case 'app:review': {
      if (typeof candidate.requestId !== 'string' || !candidate.requestId) return null;
      const payload =
        candidate.payload &&
        typeof candidate.payload === 'object' &&
        !Array.isArray(candidate.payload)
          ? (candidate.payload as Record<string, unknown>)
          : {};
      return {
        type: 'app:review',
        requestId: candidate.requestId.slice(0, 64),
        payload,
      };
    }
    default:
      return null;
  }
}

export interface IframeBridgeCallbacks {
  getInitPayload: () => HostInitPayload;
  onMessage: (message: IframeToHostMessage) => void;
  onConnected?: () => void;
}

/**
 * Establishes a dedicated MessageChannel between the Vue host and a sandboxed local
 * mini-app iframe. All ongoing messages flow exclusively over the private MessagePort.
 */
export function createIframeBridge(callbacks: IframeBridgeCallbacks) {
  let iframeEl: HTMLIFrameElement | null = null;
  let port: MessagePort | null = null;

  function closePort() {
    if (port) {
      port.onmessage = null;
      port.close();
      port = null;
    }
  }

  function connect() {
    if (!iframeEl || !iframeEl.contentWindow) return;

    closePort();
    const channel = new MessageChannel();
    port = channel.port1;

    port.onmessage = (event: MessageEvent) => {
      const parsed = parseIframeMessage(event.data);
      if (parsed) {
        callbacks.onMessage(parsed);
      }
    };

    port.start();

    iframeEl.contentWindow.postMessage(
      {
        type: 'quadsort:connect',
        payload: toPlainClone(callbacks.getInitPayload()),
      },
      '*',
      [channel.port2],
    );

    callbacks.onConnected?.();
  }

  function handleWindowMessage(event: MessageEvent) {
    if (!iframeEl || event.source !== iframeEl.contentWindow) {
      return;
    }
    if (event.data && typeof event.data === 'object' && event.data.type === 'quadsort:ready') {
      connect();
    }
  }

  window.addEventListener('message', handleWindowMessage);

  function attach(element: HTMLIFrameElement | null) {
    iframeEl = element;
    if (!element) {
      closePort();
    }
  }

  function send(message: HostToIframeMessage): boolean {
    if (!port) return false;
    port.postMessage(toPlainClone(message));
    return true;
  }

  function destroy() {
    window.removeEventListener('message', handleWindowMessage);
    closePort();
    iframeEl = null;
  }

  return {
    attach,
    connect,
    send,
    destroy,
  };
}
