import { computed, reactive, watch } from 'vue';
import { getPreference, setPreference } from '@/services/preferences';
import {
  DEFAULT_DIRECTION_RATINGS,
  DIRECTION_CONFIG,
  DIRECTIONS,
  parseReviewRating,
  type DirectionMeta,
  type ReviewRating,
  type SwipeDirection,
} from '@/types/card';

export type SwipeSensitivity = 'light' | 'balanced' | 'firm';

export interface AppSettings {
  hapticsEnabled: boolean;
  swipeSensitivity: SwipeSensitivity;
  showCompassHints: boolean;
  queueLimit: number;
  directionLabels: Record<SwipeDirection, string>;
  directionRatings: Record<SwipeDirection, ReviewRating>;
  devServerUrl: string;
}

const PREFERENCES_KEY = 'app_settings';
const LEGACY_STORAGE_KEY = 'quadsort:settings:v1';

export const DEFAULT_DEV_SERVER_URL = 'http://10.70.182.55:8081/';
export const DEFAULT_QUEUE_LIMIT = 3;
export const MIN_QUEUE_LIMIT = 1;
export const MAX_QUEUE_LIMIT = 8;

const DEFAULT_SETTINGS: AppSettings = {
  hapticsEnabled: true,
  swipeSensitivity: 'balanced',
  showCompassHints: true,
  queueLimit: DEFAULT_QUEUE_LIMIT,
  directionLabels: {
    up: DIRECTION_CONFIG.up.label,
    right: DIRECTION_CONFIG.right.label,
    down: DIRECTION_CONFIG.down.label,
    left: DIRECTION_CONFIG.left.label,
  },
  directionRatings: {
    up: DEFAULT_DIRECTION_RATINGS.up,
    right: DEFAULT_DIRECTION_RATINGS.right,
    down: DEFAULT_DIRECTION_RATINGS.down,
    left: DEFAULT_DIRECTION_RATINGS.left,
  },
  devServerUrl: DEFAULT_DEV_SERVER_URL,
};

const SENSITIVITY_THRESHOLDS: Record<SwipeSensitivity, number> = {
  light: 64,
  balanced: 88,
  firm: 120,
};

function normalizeDirectionRatings(
  raw?: Partial<Record<SwipeDirection, unknown>>,
): Record<SwipeDirection, ReviewRating> {
  return {
    up: parseReviewRating(raw?.up) ?? DEFAULT_SETTINGS.directionRatings.up,
    right: parseReviewRating(raw?.right) ?? DEFAULT_SETTINGS.directionRatings.right,
    down: parseReviewRating(raw?.down) ?? DEFAULT_SETTINGS.directionRatings.down,
    left: parseReviewRating(raw?.left) ?? DEFAULT_SETTINGS.directionRatings.left,
  };
}

function normalizeQueueLimit(raw: unknown): number {
  const numeric = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(numeric)) return DEFAULT_QUEUE_LIMIT;
  return Math.min(MAX_QUEUE_LIMIT, Math.max(MIN_QUEUE_LIMIT, Math.round(numeric)));
}

function normalizeParsedSettings(parsed: Partial<AppSettings>): AppSettings {
  return {
    hapticsEnabled:
      typeof parsed.hapticsEnabled === 'boolean'
        ? parsed.hapticsEnabled
        : DEFAULT_SETTINGS.hapticsEnabled,
    swipeSensitivity:
      parsed.swipeSensitivity === 'light' ||
      parsed.swipeSensitivity === 'balanced' ||
      parsed.swipeSensitivity === 'firm'
        ? parsed.swipeSensitivity
        : DEFAULT_SETTINGS.swipeSensitivity,
    showCompassHints:
      typeof parsed.showCompassHints === 'boolean'
        ? parsed.showCompassHints
        : DEFAULT_SETTINGS.showCompassHints,
    queueLimit:
      parsed.queueLimit !== undefined
        ? normalizeQueueLimit(parsed.queueLimit)
        : DEFAULT_SETTINGS.queueLimit,
    directionLabels: {
      up: parsed.directionLabels?.up?.trim() || DEFAULT_SETTINGS.directionLabels.up,
      right: parsed.directionLabels?.right?.trim() || DEFAULT_SETTINGS.directionLabels.right,
      down: parsed.directionLabels?.down?.trim() || DEFAULT_SETTINGS.directionLabels.down,
      left: parsed.directionLabels?.left?.trim() || DEFAULT_SETTINGS.directionLabels.left,
    },
    directionRatings: normalizeDirectionRatings(parsed.directionRatings),
    devServerUrl:
      typeof parsed.devServerUrl === 'string' && parsed.devServerUrl.trim()
        ? parsed.devServerUrl.trim()
        : DEFAULT_SETTINGS.devServerUrl,
  };
}

function createSettingsSnapshot(source: AppSettings): AppSettings {
  return {
    hapticsEnabled: source.hapticsEnabled,
    swipeSensitivity: source.swipeSensitivity,
    showCompassHints: source.showCompassHints,
    queueLimit: normalizeQueueLimit(source.queueLimit),
    directionLabels: { ...source.directionLabels },
    directionRatings: { ...source.directionRatings },
    devServerUrl: source.devServerUrl,
  };
}

function applyNormalizedSettings(normalized: AppSettings): void {
  settings.hapticsEnabled = normalized.hapticsEnabled;
  settings.swipeSensitivity = normalized.swipeSensitivity;
  settings.showCompassHints = normalized.showCompassHints;
  settings.queueLimit = normalized.queueLimit;
  settings.directionLabels.up = normalized.directionLabels.up;
  settings.directionLabels.right = normalized.directionLabels.right;
  settings.directionLabels.down = normalized.directionLabels.down;
  settings.directionLabels.left = normalized.directionLabels.left;
  settings.directionRatings.up = normalized.directionRatings.up;
  settings.directionRatings.right = normalized.directionRatings.right;
  settings.directionRatings.down = normalized.directionRatings.down;
  settings.directionRatings.left = normalized.directionRatings.left;
  settings.devServerUrl = normalized.devServerUrl;
}

function readLegacyLocalStorage(): Partial<AppSettings> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<AppSettings>;
  } catch {
    return null;
  }
}

const settings = reactive<AppSettings>(structuredClone(DEFAULT_SETTINGS));
let isHydrating = false;

export async function hydrateSettingsFromPreferences(): Promise<void> {
  try {
    const stored = await getPreference<Partial<AppSettings>>(PREFERENCES_KEY);

    if (stored) {
      const normalized = normalizeParsedSettings(stored);
      isHydrating = true;
      applyNormalizedSettings(normalized);
      isHydrating = false;
      return;
    }

    // One-time migration from legacy localStorage if present
    const legacy = readLegacyLocalStorage();
    const initial = legacy ? normalizeParsedSettings(legacy) : createSettingsSnapshot(settings);

    isHydrating = true;
    applyNormalizedSettings(initial);
    isHydrating = false;

    await setPreference(PREFERENCES_KEY, initial);

    if (legacy && typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // Ignore storage cleanup errors.
      }
    }
  } catch (error) {
    isHydrating = false;
    console.warn('[useSettings] Failed to hydrate preferences:', error);
  }
}

watch(
  settings,
  (next) => {
    if (isHydrating) return;
    const snapshot = createSettingsSnapshot(next);
    void setPreference(PREFERENCES_KEY, snapshot).catch((error) => {
      console.warn('[useSettings] Failed to save preferences:', error);
    });
  },
  { deep: true },
);

export function getRatingForDirection(direction: SwipeDirection): ReviewRating {
  return settings.directionRatings[direction];
}

export function getDirectionForRating(rating: ReviewRating): SwipeDirection {
  for (const dir of DIRECTIONS) {
    if (settings.directionRatings[dir] === rating) {
      return dir;
    }
  }
  return 'right';
}

export function getQueueLimit(): number {
  return normalizeQueueLimit(settings.queueLimit);
}

export function useSettings() {
  const swipeThresholdPx = computed(() => SENSITIVITY_THRESHOLDS[settings.swipeSensitivity]);

  const hasCustomChanges = computed(() => {
    return (
      settings.hapticsEnabled !== DEFAULT_SETTINGS.hapticsEnabled ||
      settings.swipeSensitivity !== DEFAULT_SETTINGS.swipeSensitivity ||
      settings.showCompassHints !== DEFAULT_SETTINGS.showCompassHints ||
      settings.queueLimit !== DEFAULT_SETTINGS.queueLimit ||
      settings.directionLabels.up !== DEFAULT_SETTINGS.directionLabels.up ||
      settings.directionLabels.right !== DEFAULT_SETTINGS.directionLabels.right ||
      settings.directionLabels.down !== DEFAULT_SETTINGS.directionLabels.down ||
      settings.directionLabels.left !== DEFAULT_SETTINGS.directionLabels.left ||
      settings.directionRatings.up !== DEFAULT_SETTINGS.directionRatings.up ||
      settings.directionRatings.right !== DEFAULT_SETTINGS.directionRatings.right ||
      settings.directionRatings.down !== DEFAULT_SETTINGS.directionRatings.down ||
      settings.directionRatings.left !== DEFAULT_SETTINGS.directionRatings.left ||
      settings.devServerUrl !== DEFAULT_SETTINGS.devServerUrl
    );
  });

  function setQueueLimit(value: number) {
    settings.queueLimit = normalizeQueueLimit(value);
  }

  function setDevServerUrl(value: string) {
    settings.devServerUrl = value.trim();
  }

  function getDirectionMeta(direction: SwipeDirection): DirectionMeta {
    const base = DIRECTION_CONFIG[direction];
    const customLabel = settings.directionLabels[direction]?.trim();
    return {
      ...base,
      rating: settings.directionRatings[direction],
      label: customLabel || base.label,
    };
  }

  function setDirectionLabel(direction: SwipeDirection, value: string) {
    settings.directionLabels[direction] = value.slice(0, 18);
  }

  function normalizeDirectionLabel(direction: SwipeDirection) {
    if (!settings.directionLabels[direction].trim()) {
      settings.directionLabels[direction] = DEFAULT_SETTINGS.directionLabels[direction];
    }
  }

  function setDirectionRating(direction: SwipeDirection, rating: ReviewRating) {
    const previousRating = settings.directionRatings[direction];
    if (previousRating === rating) return;

    // Keep the 1-4 mapping clean by swapping with whichever direction previously held this rating.
    const conflictingDirection = DIRECTIONS.find(
      (dir) => dir !== direction && settings.directionRatings[dir] === rating,
    );
    if (conflictingDirection) {
      settings.directionRatings[conflictingDirection] = previousRating;
    }
    settings.directionRatings[direction] = rating;
  }

  function resetSettings() {
    applyNormalizedSettings(structuredClone(DEFAULT_SETTINGS));
  }

  return {
    settings,
    swipeThresholdPx,
    hasCustomChanges,
    getDirectionMeta,
    getRatingForDirection,
    getDirectionForRating,
    getQueueLimit,
    setQueueLimit,
    setDirectionLabel,
    normalizeDirectionLabel,
    setDirectionRating,
    setDevServerUrl,
    resetSettings,
  };
}
