import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import { useSettings } from '@/composables/useSettings';
import type { SwipeDirection } from '@/types/card';

export type HapticImpactLevel = 'light' | 'medium' | 'heavy';
export type HapticNotificationLevel = 'success' | 'warning' | 'error';

export interface HapticFeedbackPayload {
  type?:
    | 'impact'
    | 'notification'
    | 'selection'
    | 'selectionStart'
    | 'selectionChanged'
    | 'selectionEnd'
    | 'vibrate'
    | HapticImpactLevel
    | HapticNotificationLevel;
  style?: HapticImpactLevel;
  notificationType?: HapticNotificationLevel;
  duration?: number;
}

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

function resolveImpactStyle(level: unknown): ImpactStyle {
  const normalized = typeof level === 'string' ? level.toLowerCase() : 'light';
  if (normalized === 'heavy') return ImpactStyle.Heavy;
  if (normalized === 'medium') return ImpactStyle.Medium;
  return ImpactStyle.Light;
}

function resolveNotificationType(level: unknown): NotificationType {
  const normalized = typeof level === 'string' ? level.toLowerCase() : 'success';
  if (normalized === 'error') return NotificationType.Error;
  if (normalized === 'warning') return NotificationType.Warning;
  return NotificationType.Success;
}

function webVibrate(pattern: number | number[]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore vibration permission blocks on web.
    }
  }
}

/**
 * Triggers native Capacitor Haptics (or a subtle web `navigator.vibrate` fallback)
 * while respecting the user's `hapticsEnabled` preference.
 */
export async function triggerHapticFeedback(
  payload: HapticFeedbackPayload | Record<string, unknown> = {},
): Promise<boolean> {
  const { settings } = useSettings();
  if (!settings.hapticsEnabled) return false;

  const rawType = typeof payload.type === 'string' ? payload.type.toLowerCase() : '';
  const rawStyle = typeof payload.style === 'string' ? payload.style.toLowerCase() : '';
  const rawNotif =
    typeof payload.notificationType === 'string' ? payload.notificationType.toLowerCase() : '';

  const isNative = Capacitor.isNativePlatform();

  // Notification feedback
  if (
    rawType === 'notification' ||
    rawType === 'success' ||
    rawType === 'warning' ||
    rawType === 'error'
  ) {
    const notifType = resolveNotificationType(
      rawType === 'notification' ? rawNotif || rawStyle || 'success' : rawType,
    );
    if (isNative) {
      try {
        await Haptics.notification({ type: notifType });
        return true;
      } catch {
        // Fall through to web vibrate fallback
      }
    }
    webVibrate(
      notifType === NotificationType.Error
        ? [18, 30, 18]
        : notifType === NotificationType.Warning
          ? [14, 24, 10]
          : [10, 20, 12],
    );
    return true;
  }

  // Selection feedback
  if (
    rawType === 'selection' ||
    rawType === 'selectionstart' ||
    rawType === 'selectionchanged' ||
    rawType === 'selectionend'
  ) {
    if (isNative) {
      try {
        if (rawType === 'selectionstart') {
          await Haptics.selectionStart();
        } else if (rawType === 'selectionend') {
          await Haptics.selectionEnd();
        } else if (rawType === 'selectionchanged') {
          await Haptics.selectionChanged();
        } else {
          await Haptics.selectionStart();
          await Haptics.selectionChanged();
          await Haptics.selectionEnd();
        }
        return true;
      } catch {
        // Fall through to web vibrate fallback
      }
    }
    webVibrate(5);
    return true;
  }

  // Timed vibration feedback
  if (rawType === 'vibrate') {
    const requested = Number(payload.duration);
    const duration = Number.isFinite(requested)
      ? Math.max(10, Math.min(1000, Math.round(requested)))
      : 40;
    if (isNative) {
      try {
        await Haptics.vibrate({ duration });
        return true;
      } catch {
        // Fall through to web vibrate fallback
      }
    }
    webVibrate(duration);
    return true;
  }

  // Default: impact feedback ('light' | 'medium' | 'heavy')
  const impactLevel =
    rawType === 'light' || rawType === 'medium' || rawType === 'heavy'
      ? rawType
      : rawStyle || 'light';
  const style = resolveImpactStyle(impactLevel);

  if (isNative) {
    try {
      await Haptics.impact({ style });
      return true;
    } catch {
      // Fall through to web vibrate fallback
    }
  }

  webVibrate(style === ImpactStyle.Heavy ? 22 : style === ImpactStyle.Medium ? 14 : 7);
  return true;
}

export async function triggerSortHaptic(direction: SwipeDirection): Promise<void> {
  const style: HapticImpactLevel =
    direction === 'up' || direction === 'right' ? 'medium' : 'light';
  await triggerHapticFeedback({ type: 'impact', style });
}

export async function triggerUndoHaptic(): Promise<void> {
  await triggerBridgeHaptic('light');
}

export async function triggerBridgeHaptic(intensity: HapticImpactLevel): Promise<void> {
  await triggerHapticFeedback({ type: 'impact', style: intensity });
}
