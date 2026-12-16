import { readonly, ref } from 'vue';
import { getPreference, setPreference } from '@/services/preferences';

const VOLUME_MUTED_PREF_KEY = 'app_audio_muted';

export interface VolumeStatePayload {
  /** True when audio is muted; false when sound is enabled. Exact volume level is intentionally omitted. */
  muted: boolean;
}

type VolumeMuteListener = (payload: VolumeStatePayload) => void;

const mutedState = ref<boolean>(false);
const listeners = new Set<VolumeMuteListener>();

let hydrated = false;
let nativeBridgeBound = false;

function notifyListeners(muted: boolean): void {
  const payload: VolumeStatePayload = { muted };
  for (const listener of listeners) {
    try {
      listener(payload);
    } catch (error) {
      console.error('[volumeState] Listener failed:', error);
    }
  }
}

async function persistMutedState(muted: boolean): Promise<void> {
  try {
    await setPreference<boolean>(VOLUME_MUTED_PREF_KEY, muted);
  } catch (error) {
    console.warn('[volumeState] Failed to persist mute preference:', error);
  }
}

/**
 * Updates the muted state. Only notifies subscribers when transitioning
 * between muted (`true`) and unmuted/sound (`false`).
 */
export function setAudioMuted(nextMuted: boolean, options: { persist?: boolean } = {}): boolean {
  const normalized = Boolean(nextMuted);
  if (normalized === mutedState.value) {
    return false;
  }

  mutedState.value = normalized;

  if (options.persist !== false) {
    void persistMutedState(normalized);
  }

  notifyListeners(normalized);
  return true;
}

/**
 * Convenience helper for external/native volume integrations that report a numeric volume (0..1 or 0..100).
 * Converts the numeric level strictly into a boolean muted state and only broadcasts when muted <-> sound flips.
 */
export function reportDeviceVolumeLevel(level: number, options: { persist?: boolean } = {}): boolean {
  if (!Number.isFinite(level)) return false;
  return setAudioMuted(level <= 0, options);
}

export function toggleAudioMuted(): boolean {
  const next = !mutedState.value;
  setAudioMuted(next);
  return next;
}

export function isAudioMuted(): boolean {
  return mutedState.value;
}

export function getVolumeState(): VolumeStatePayload {
  return { muted: mutedState.value };
}

/**
 * Subscribes to mute state transitions.
 * Fires ONLY when transitioning between muted (`true`) and sound (`false`).
 */
export function onVolumeMuteChange(listener: VolumeMuteListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function bindNativeVolumeEventBridge(): void {
  if (nativeBridgeBound || typeof window === 'undefined') return;
  nativeBridgeBound = true;

  // Allows native Capacitor wrappers or platform scripts to forward hardware volume/mute changes
  // via `window.dispatchEvent(new CustomEvent('quadsort:volume', { detail: { muted } | { volume } }))`.
  window.addEventListener('quadsort:volume', (event: Event) => {
    const detail = (event as CustomEvent<Record<string, unknown> | undefined>).detail;
    if (!detail || typeof detail !== 'object') return;
    if (typeof detail.muted === 'boolean') {
      setAudioMuted(detail.muted, { persist: false });
    } else if (typeof detail.volume === 'number') {
      reportDeviceVolumeLevel(detail.volume, { persist: false });
    }
  });
}

export async function hydrateVolumeStateFromPreferences(): Promise<void> {
  bindNativeVolumeEventBridge();
  if (hydrated) return;
  hydrated = true;

  try {
    const raw = await getPreference<boolean | string>(VOLUME_MUTED_PREF_KEY);
    if (raw === true || raw === '1' || raw === 'true') {
      mutedState.value = true;
    } else if (raw === false || raw === '0' || raw === 'false') {
      mutedState.value = false;
    }
  } catch (error) {
    console.warn('[volumeState] Failed to hydrate mute preference:', error);
  }
}

export function useVolume() {
  return {
    isMuted: readonly(mutedState),
    getVolumeState,
    setMuted: setAudioMuted,
    toggleMuted: toggleAudioMuted,
    onVolumeMuteChange,
  };
}
