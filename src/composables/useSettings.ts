import { computed, reactive, watch } from 'vue';
import { getAppStateValue, setAppStateValue } from '@/db/repositories/cardRepository';
import { DIRECTION_CONFIG, type DirectionMeta, type SwipeDirection } from '@/types/card';

export type SwipeSensitivity = 'light' | 'balanced' | 'firm';

export interface AppSettings {
  hapticsEnabled: boolean;
  swipeSensitivity: SwipeSensitivity;
  showCompassHints: boolean;
  directionLabels: Record<SwipeDirection, string>;
}

const STORAGE_KEY = 'quadsort:settings:v1';
const DB_STATE_KEY = 'app:settings';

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
    directionLabels: {
      up: parsed.directionLabels?.up?.trim() || DEFAULT_SETTINGS.directionLabels.up,
      right: parsed.directionLabels?.right?.trim() || DEFAULT_SETTINGS.directionLabels.right,
      down: parsed.directionLabels?.down?.trim() || DEFAULT_SETTINGS.directionLabels.down,
      left: parsed.directionLabels?.left?.trim() || DEFAULT_SETTINGS.directionLabels.left,
    },
  };
}

function loadInitialSettings(): AppSettings {
  if (typeof window === 'undefined') {
    return structuredClone(DEFAULT_SETTINGS);
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    return normalizeParsedSettings(JSON.parse(raw) as Partial<AppSettings>);
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

const settings = reactive<AppSettings>(loadInitialSettings());
let isHydratingFromDb = false;

export async function hydrateSettingsFromDb(): Promise<void> {
  try {
    const stored = await getAppStateValue<Partial<AppSettings>>(DB_STATE_KEY);
    if (!stored) {
      await setAppStateValue(DB_STATE_KEY, {
        hapticsEnabled: settings.hapticsEnabled,
        swipeSensitivity: settings.swipeSensitivity,
        showCompassHints: settings.showCompassHints,
        directionLabels: { ...settings.directionLabels },
      });
      return;
    }

    const normalized = normalizeParsedSettings(stored);
    isHydratingFromDb = true;
    settings.hapticsEnabled = normalized.hapticsEnabled;
    settings.swipeSensitivity = normalized.swipeSensitivity;
    settings.showCompassHints = normalized.showCompassHints;
    settings.directionLabels.up = normalized.directionLabels.up;
    settings.directionLabels.right = normalized.directionLabels.right;
    settings.directionLabels.down = normalized.directionLabels.down;
    settings.directionLabels.left = normalized.directionLabels.left;
    isHydratingFromDb = false;
  } catch {
    isHydratingFromDb = false;
  }
}

watch(
  settings,
  (next) => {
    const snapshot: AppSettings = {
      hapticsEnabled: next.hapticsEnabled,
      swipeSensitivity: next.swipeSensitivity,
      showCompassHints: next.showCompassHints,
      directionLabels: { ...next.directionLabels },
    };

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
      } catch {
        // Ignore storage quota or private browsing errors.
      }
    }

    if (!isHydratingFromDb) {
      void setAppStateValue(DB_STATE_KEY, snapshot).catch(() => {
        // Ignore transient write failures.
      });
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
