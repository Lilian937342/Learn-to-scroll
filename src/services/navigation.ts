import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import type { Router } from 'vue-router';

type BackInterceptor = () => boolean;

const backInterceptors: BackInterceptor[] = [];
let backButtonListener: PluginListenerHandle | null = null;

/**
 * Registers a transient back-button interceptor (e.g. an open bottom sheet or modal).
 * Return `true` from the handler if the back action was consumed.
 * Returns an unsubscribe function to call on unmount.
 */
export function registerBackInterceptor(handler: BackInterceptor): () => void {
  backInterceptors.push(handler);
  return () => {
    const index = backInterceptors.lastIndexOf(handler);
    if (index !== -1) {
      backInterceptors.splice(index, 1);
    }
  };
}

/**
 * Navigates back through the real history stack, falling back to the root deck view
 * if the user landed directly on a nested route.
 */
export function navigateBack(router: Router): void {
  if (router.currentRoute.value.name === 'deck') {
    return;
  }

  const historyState = window.history.state as { back?: string | null } | null;
  if (historyState && typeof historyState.back === 'string') {
    router.back();
  } else {
    void router.replace({ name: 'deck' });
  }
}

/**
 * Binds Capacitor's native hardware/system back button (`@capacitor/app`) to Vue Router
 * and registered overlay interceptors.
 *
 * Priority order on Android hardware Back:
 * 1. Dismiss topmost active overlay/sheet (via `registerBackInterceptor`)
 * 2. Navigate back in Vue Router if not on the root deck screen
 * 3. Exit the native app when already at root
 */
export async function initNavigationHandler(router: Router): Promise<void> {
  if (backButtonListener) {
    return;
  }

  try {
    backButtonListener = await CapacitorApp.addListener('backButton', ({ canGoBack }) => {
      // 1. Let active sheets/modals consume the back button first.
      for (let i = backInterceptors.length - 1; i >= 0; i--) {
        if (backInterceptors[i]()) {
          return;
        }
      }

      // 2. Navigate back inside the app if we are on a child route (e.g. /settings).
      if (router.currentRoute.value.name !== 'deck') {
        if (canGoBack) {
          router.back();
        } else {
          void router.replace({ name: 'deck' });
        }
        return;
      }

      // 3. On root route inside a native shell, exit gracefully.
      if (Capacitor.isNativePlatform()) {
        void CapacitorApp.exitApp();
      }
    });
  } catch {
    // Browser environments that do not implement the native backButton event rely on
    // standard History API popstate, which Vue Router already handles automatically.
  }
}
