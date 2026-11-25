import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import { useSettings } from '@/composables/useSettings';
import type { SwipeDirection } from '@/types/card';

export function getPlatformLabel(): string {
  const platform = Capacitor.getPlatform();
  if (platform === 'ios') return 'iOS';
  if (platform === 'android') return 'Android';
  return 'Web';
}

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export async function initNativeShell(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    return;
  }

  try {
    await StatusBar.setStyle({ style: Style.Light });
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setBackgroundColor({ color: '#F7F7F5' });
    }
  } catch {
    // StatusBar plugin is unavailable in browser previews or unsupported environments.
  }
}

export async function triggerSortHaptic(direction: SwipeDirection): Promise<void> {
  const { settings } = useSettings();
  if (!settings.hapticsEnabled) return;

  const style = direction === 'up' || direction === 'right' ? ImpactStyle.Medium : ImpactStyle.Light;

  if (Capacitor.isNativePlatform()) {
    try {
      await Haptics.impact({ style });
      return;
    } catch {
      // Fall through silently if native haptics are disabled.
    }
  }

  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(style === ImpactStyle.Medium ? 14 : 8);
    } catch {
      // Ignore vibration permission blocks on web.
    }
  }
}

export async function triggerUndoHaptic(): Promise<void> {
  const { settings } = useSettings();
  if (!settings.hapticsEnabled) return;

  if (Capacitor.isNativePlatform()) {
    try {
      await Haptics.impact({ style: ImpactStyle.Light });
      return;
    } catch {
      // Ignore unavailable haptics.
    }
  }

  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(6);
    } catch {
      // Ignore vibration errors.
    }
  }
}
