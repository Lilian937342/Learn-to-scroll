import { Capacitor } from '@capacitor/core';

const SW_SCRIPT_URL = '/sw-data.js';
const CARD_CACHE_NAME = 'quadsort-card-entries-v1';
const CARD_ENTRY_PREFIX = '/__data__/__card__/';

export interface IframeEntryHandle {
  url: string;
  sandbox: string;
  revoke: () => void;
}

let swReadyPromise: Promise<boolean> | null = null;

export function normalizeDataRelativePath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    .join('/');
}

function encodeUrlPath(relativePath: string): string {
  const clean = normalizeDataRelativePath(relativePath);
  if (!clean) return '';
  return clean
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * Builds the browser URL (`<origin>/__data__/<relativePath>/`) intercepted by `sw-data.js`
 * and resolved directly from Capacitor Filesystem's IndexedDB (`Directory.Data`).
 */
export function buildDataBaseUrl(relativePath: string, trailingSlash = true): string {
  const encoded = encodeUrlPath(relativePath);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const suffix = trailingSlash ? '/' : '';
  return encoded ? `${origin}/__data__/${encoded}${suffix}` : `${origin}/__data__/`;
}

function waitForController(timeoutMs = 2500): Promise<boolean> {
  if (navigator.serviceWorker.controller) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', onChange);
      window.clearTimeout(timer);
      resolve(value);
    };

    const onChange = () => finish(Boolean(navigator.serviceWorker.controller));
    const timer = window.setTimeout(() => finish(Boolean(navigator.serviceWorker.controller)), timeoutMs);

    navigator.serviceWorker.addEventListener('controllerchange', onChange, { once: true });
  });
}

/**
 * Registers `/sw-data.js` on browser platforms and waits until it controls this window,
 * allowing `/__data__/*` requests to read straight from Capacitor's IndexedDB `Directory.Data`.
 * Always returns `false` (no-op) on Capacitor native mobile platforms.
 */
export async function ensureDataServiceWorkerReady(): Promise<boolean> {
  if (
    Capacitor.isNativePlatform() ||
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return false;
  }

  if (navigator.serviceWorker.controller) {
    return true;
  }

  if (swReadyPromise) {
    return swReadyPromise;
  }

  swReadyPromise = (async () => {
    try {
      const registration = await navigator.serviceWorker.register(SW_SCRIPT_URL, {
        scope: '/',
        updateViaCache: 'none',
      });

      if (registration.waiting) {
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      }

      await navigator.serviceWorker.ready;
      return await waitForController();
    } catch (error) {
      console.warn('[dataServiceWorker] Could not register /sw-data.js:', error);
      return false;
    } finally {
      if (!navigator.serviceWorker.controller) {
        swReadyPromise = null;
      }
    }
  })();

  return swReadyPromise;
}

function createCardToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Creates a mountable iframe URL for an assembled card HTML `Blob`.
 * - Native mobile: uses a `blob:` URL with strict `sandbox="allow-scripts allow-forms"`
 *   (Capacitor's native WebView layer handles `Capacitor.convertFileSrc()`).
 * - Browser web: registers the HTML entry in Cache API under `/__data__/__card__/<id>.html`
 *   so the iframe is a first-class Service Worker controlled client across Chrome, Firefox,
 *   and Safari and all relative `/__data__/*` media requests read directly from IndexedDB.
 */
export async function createIframeEntryUrl(blob: Blob): Promise<IframeEntryHandle> {
  if (!Capacitor.isNativePlatform() && typeof caches !== 'undefined') {
    const swActive = await ensureDataServiceWorkerReady();
    if (swActive) {
      const entryUrl = `${window.location.origin}${CARD_ENTRY_PREFIX}${createCardToken()}.html`;
      const cache = await caches.open(CARD_CACHE_NAME);
      await cache.put(
        entryUrl,
        new Response(blob, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'private, max-age=60',
          },
        }),
      );

      return {
        url: entryUrl,
        sandbox: 'allow-scripts allow-forms allow-same-origin',
        revoke: () => {
          void caches
            .open(CARD_CACHE_NAME)
            .then((c) => c.delete(entryUrl))
            .catch(() => {});
        },
      };
    }
  }

  const blobUrl = URL.createObjectURL(blob);
  return {
    url: blobUrl,
    sandbox: 'allow-scripts allow-forms',
    revoke: () => {
      URL.revokeObjectURL(blobUrl);
    },
  };
}
