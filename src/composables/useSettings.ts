import { computed, reactive, watch } from 'vue';
import { DIRECTION_CONFIG, type DirectionMeta, type SwipeDirection } from '@/types/card';

export type SwipeSensitivity = 'light' | 'balanced' | 'firm';

export interface AppSettings {
  hapticsEnabled: boolean;
  swipeSensitivity: SwipeSensitivity;
  showCompassHints: boolean;
  directionLabels: Record<SwipeDirection, string>;
}

const STORAGE_KEY = 'quadsort:settings:v1';

const DEFAULT_SETTINGS: AppSettings = {
  hapticsEnabled: true,
  swipeSensitivity: 'balanced',
  showCompassHints: true,
  directionLabels: {
    up: DIRECTION_CONFIG.up.label,
    right: DIRECTION_CONFIG.right.label,
    down: DIRECTION_CONFIG.down.label,
    left: DIRECTION_CONFIG.left.label,
  },
};

const SENSITIVITY_THRESHOLDS: Record<SwipeSensitivity, number> = {
  light: 64,
  balanced: 88,
  firm: 120,
};

function loadInitialSettings(): AppSettings {
  if (typeof window === 'undefined') {
    return structuredClone(DEFAULT_SETTINGS);
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw) as Partial<AppSettings>;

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
      directionLabels: {
        up: parsed.directionLabels?.up?.trim() || DEFAULT_SETTINGS.directionLabels.up,
        right: parsed.directionLabels?.right?.trim() || DEFAULT_SETTINGS.directionLabels.right,
        down: parsed.directionLabels?.down?.trim() || DEFAULT_SETTINGS.directionLabels.down,
        left: parsed.directionLabels?.left?.trim() || DEFAULT_SETTINGS.directionLabels.left,
      },
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

const settings = reactive<AppSettings>(loadInitialSettings());

watch(
  settings,
  (next) => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or private browsing errors.
    }
  },
  { deep: true },
);

export function useSettings() {
  const swipeThresholdPx = computed(() => SENSITIVITY_THRESHOLDS[settings.swipeSensitivity]);

  const hasCustomChanges = computed(() => {
    return (
      settings.hapticsEnabled !== DEFAULT_SETTINGS.hapticsEnabled ||
      settings.swipeSensitivity !== DEFAULT_SETTINGS.swipeSensitivity ||
      settings.showCompassHints !== DEFAULT_SETTINGS.showCompassHints ||
      settings.directionLabels.up !== DEFAULT_SETTINGS.directionLabels.up ||
      settings.directionLabels.right !== DEFAULT_SETTINGS.directionLabels.right ||
      settings.directionLabels.down !== DEFAULT_SETTINGS.directionLabels.down ||
      settings.directionLabels.left !== DEFAULT_SETTINGS.directionLabels.left
    );
  });

  function getDirectionMeta(direction: SwipeDirection): DirectionMeta {
    const base = DIRECTION_CONFIG[direction];
    const customLabel = settings.directionLabels[direction]?.trim();
    return {
      ...base,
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

  function resetSettings() {
    settings.hapticsEnabled = DEFAULT_SETTINGS.hapticsEnabled;
    settings.swipeSensitivity = DEFAULT_SETTINGS.swipeSensitivity;
    settings.showCompassHints = DEFAULT_SETTINGS.showCompassHints;
    settings.directionLabels.up = DEFAULT_SETTINGS.directionLabels.up;
    settings.directionLabels.right = DEFAULT_SETTINGS.directionLabels.right;
    settings.directionLabels.down = DEFAULT_SETTINGS.directionLabels.down;
    settings.directionLabels.left = DEFAULT_SETTINGS.directionLabels.left;
  }

  return {
    settings,
    swipeThresholdPx,
    hasCustomChanges,
    getDirectionMeta,
    setDirectionLabel,
    normalizeDirectionLabel,
    resetSettings,
  };
}
