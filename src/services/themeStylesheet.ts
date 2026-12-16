import { computed, reactive } from 'vue';
import { getPreference, setPreference } from '@/services/preferences';

const THEME_PREF_KEY = 'app_shared_stylesheet';
const STYLE_ELEMENT_ID = 'quadsort-shared-theme';

export interface ThemeTokens {
  bg: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  accentText: string;
  danger: string;
  warning: string;
  success: string;
  info: string;
  radius: string;
}

export interface SharedStylesheetPreset {
  id: string;
  label: string;
  description: string;
  tokens: ThemeTokens;
}

export interface SharedStylesheetState {
  presetId: string;
  tokens: ThemeTokens;
  customCss: string;
}

export interface SharedStylesheetPayload {
  presetId: string;
  tokens: ThemeTokens;
  customCss: string;
  css: string;
}

type StylesheetListener = (payload: SharedStylesheetPayload) => void;

export const THEME_PRESETS: readonly SharedStylesheetPreset[] = [
  {
    id: 'paper',
    label: 'Paper',
    description: 'Warm archival paper with crisp ink contrast.',
    tokens: {
      bg: '#F7F7F5',
      surface: '#FFFFFF',
      surfaceMuted: '#F1F1ED',
      border: '#E5E5E0',
      text: '#141413',
      textMuted: '#63635E',
      accent: '#141413',
      accentText: '#FFFFFF',
      danger: '#B42318',
      warning: '#B45309',
      success: '#047857',
      info: '#1D4ED8',
      radius: '16px',
    },
  },
  {
    id: 'studio-cool',
    label: 'Cool',
    description: 'Clean daylight slate with cobalt accents.',
    tokens: {
      bg: '#F4F6F8',
      surface: '#FFFFFF',
      surfaceMuted: '#EAF0F6',
      border: '#DCE3EC',
      text: '#0F172A',
      textMuted: '#475569',
      accent: '#1D4ED8',
      accentText: '#FFFFFF',
      danger: '#DC2626',
      warning: '#D97706',
      success: '#059669',
      info: '#2563EB',
      radius: '16px',
    },
  },
  {
    id: 'sepia',
    label: 'Sepia',
    description: 'Soft warm linen tailored for long reading sessions.',
    tokens: {
      bg: '#F5EFE6',
      surface: '#FBF8F3',
      surfaceMuted: '#EBE2D4',
      border: '#DDD1BF',
      text: '#261D15',
      textMuted: '#6B5A49',
      accent: '#7C4A21',
      accentText: '#FFFDF9',
      danger: '#A63022',
      warning: '#A16207',
      success: '#2E6B47',
      info: '#2B5B84',
      radius: '14px',
    },
  },
  {
    id: 'ink-dark',
    label: 'Ink Dark',
    description: 'Low-glare charcoal canvas with high-contrast ink.',
    tokens: {
      bg: '#111214',
      surface: '#1A1C20',
      surfaceMuted: '#24272D',
      border: '#2E323A',
      text: '#F3F4F6',
      textMuted: '#9CA3AF',
      accent: '#F3F4F6',
      accentText: '#111214',
      danger: '#F87171',
      warning: '#FBBF24',
      success: '#34D399',
      info: '#60A5FA',
      radius: '16px',
    },
  },
] as const;

export const DEFAULT_THEME_PRESET = THEME_PRESETS[0];

export function cloneThemeTokens(tokens: ThemeTokens): ThemeTokens {
  return { ...tokens };
}

function sanitizeColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return fallback;
}

function sanitizeRadius(value: unknown, fallback: string): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const clamped = Math.min(32, Math.max(0, Math.round(value)));
    return `${clamped}px`;
  }
  if (typeof value === 'string') {
    const match = value.trim().match(/^(\d+(?:\.\d+)?)px$/i);
    if (match) {
      const clamped = Math.min(32, Math.max(0, Math.round(Number(match[1]))));
      return `${clamped}px`;
    }
  }
  return fallback;
}

export function parseRadiusPx(radius: string): number {
  const match = radius.match(/^(\d+)/);
  return match ? Math.min(32, Math.max(0, Number(match[1]))) : 16;
}

function isDarkHexColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean.slice(0, 6);
  if (full.length !== 6) return false;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < 0.45;
}

function normalizeTokens(raw: unknown): ThemeTokens {
  const defaults = DEFAULT_THEME_PRESET.tokens;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return cloneThemeTokens(defaults);
  }
  const source = raw as Partial<Record<keyof ThemeTokens, unknown>>;
  return {
    bg: sanitizeColor(source.bg, defaults.bg),
    surface: sanitizeColor(source.surface, defaults.surface),
    surfaceMuted: sanitizeColor(source.surfaceMuted, defaults.surfaceMuted),
    border: sanitizeColor(source.border, defaults.border),
    text: sanitizeColor(source.text, defaults.text),
    textMuted: sanitizeColor(source.textMuted, defaults.textMuted),
    accent: sanitizeColor(source.accent, defaults.accent),
    accentText: sanitizeColor(source.accentText, defaults.accentText),
    danger: sanitizeColor(source.danger, defaults.danger),
    warning: sanitizeColor(source.warning, defaults.warning),
    success: sanitizeColor(source.success, defaults.success),
    info: sanitizeColor(source.info, defaults.info),
    radius: sanitizeRadius(source.radius, defaults.radius),
  };
}

/**
 * Generates the canonical shared CSS stylesheet used by BOTH the main Quadsort app
 * and injected into every card & `/settings` iframe.
 */
export function buildSharedStylesheetCss(state: SharedStylesheetState): string {
  const t = state.tokens;
  const dark = isDarkHexColor(t.bg);
  const customBlock = state.customCss.trim();

  const sections: string[] = [
    `/* Quadsort Shared Stylesheet (main app + deck iframes) */`,
    `:root {
  color-scheme: ${dark ? 'dark' : 'light'};
  --qs-bg: ${t.bg};
  --qs-surface: ${t.surface};
  --qs-surface-muted: ${t.surfaceMuted};
  --qs-border: ${t.border};
  --qs-text: ${t.text};
  --qs-text-muted: ${t.textMuted};
  --qs-accent: ${t.accent};
  --qs-accent-text: ${t.accentText};
  --qs-danger: ${t.danger};
  --qs-warning: ${t.warning};
  --qs-success: ${t.success};
  --qs-info: ${t.info};
  --qs-radius: ${t.radius};
  --qs-radius-sm: calc(var(--qs-radius) * 0.625);
  --qs-radius-lg: calc(var(--qs-radius) * 1.5);
  --qs-font-display: "Plus Jakarta Sans", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  --qs-font-sans: "DM Sans", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  --qs-font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}`,
    `/* Default coherent surface & typography for deck iframes */
html[data-qs-context="card"],
html[data-qs-context="card"] body {
  background-color: var(--qs-surface);
  color: var(--qs-text);
  font-family: var(--qs-font-sans);
}

html[data-qs-context="settings"],
html[data-qs-context="settings"] body {
  background-color: var(--qs-bg);
  color: var(--qs-text);
  font-family: var(--qs-font-sans);
}`,
    `/* Optional shared utility classes for deck cards and dashboards */
.qs-surface {
  background-color: var(--qs-surface);
  color: var(--qs-text);
}

.qs-surface-muted {
  background-color: var(--qs-surface-muted);
  color: var(--qs-text);
}

.qs-card,
.qs-panel {
  background-color: var(--qs-surface);
  color: var(--qs-text);
  border: 1px solid var(--qs-border);
  border-radius: var(--qs-radius);
}

.qs-heading {
  font-family: var(--qs-font-display);
  color: var(--qs-text);
  letter-spacing: -0.02em;
}

.qs-muted {
  color: var(--qs-text-muted);
}

.qs-mono {
  font-family: var(--qs-font-mono);
}

.qs-divider {
  border-color: var(--qs-border);
}

.qs-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-height: 44px;
  padding: 0.5rem 1rem;
  border-radius: var(--qs-radius-sm);
  border: 1px solid var(--qs-border);
  background-color: var(--qs-surface);
  color: var(--qs-text);
  font-family: var(--qs-font-sans);
  font-weight: 500;
  cursor: pointer;
  transition: opacity 140ms ease, background-color 140ms ease, border-color 140ms ease;
}

.qs-btn:hover {
  background-color: var(--qs-surface-muted);
}

.qs-btn-primary {
  border-color: var(--qs-accent);
  background-color: var(--qs-accent);
  color: var(--qs-accent-text);
}

.qs-btn-primary:hover {
  background-color: var(--qs-accent);
  opacity: 0.9;
}

.qs-input {
  min-height: 44px;
  padding: 0.5rem 0.75rem;
  border-radius: var(--qs-radius-sm);
  border: 1px solid var(--qs-border);
  background-color: var(--qs-bg);
  color: var(--qs-text);
  font-family: var(--qs-font-sans);
}

.qs-input:focus {
  outline: 2px solid var(--qs-accent);
  outline-offset: 1px;
}`,
  ];

  if (customBlock) {
    sections.push(`/* User Custom CSS */\n${customBlock}`);
  }

  return sections.join('\n\n');
}

const themeState = reactive<SharedStylesheetState>({
  presetId: DEFAULT_THEME_PRESET.id,
  tokens: cloneThemeTokens(DEFAULT_THEME_PRESET.tokens),
  customCss: '',
});

const listeners = new Set<StylesheetListener>();
let hydrated = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

export function getSharedStylesheetPayload(): SharedStylesheetPayload {
  const tokens = cloneThemeTokens(themeState.tokens);
  const snapshot: SharedStylesheetState = {
    presetId: themeState.presetId,
    tokens,
    customCss: themeState.customCss,
  };
  return {
    presetId: snapshot.presetId,
    tokens,
    customCss: snapshot.customCss,
    css: buildSharedStylesheetCss(snapshot),
  };
}

export function getSharedStylesheetCss(): string {
  return buildSharedStylesheetCss(themeState);
}

export function applySharedStylesheetToDocument(css: string = getSharedStylesheetCss()): void {
  if (typeof document === 'undefined') return;
  let styleEl = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = STYLE_ELEMENT_ID;
    document.head.appendChild(styleEl);
  }
  if (styleEl.textContent !== css) {
    styleEl.textContent = css;
  }
  document.documentElement.setAttribute('data-qs-context', 'app');
}

function schedulePersist(): void {
  if (persistTimer) {
    clearTimeout(persistTimer);
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void setPreference<SharedStylesheetState>(THEME_PREF_KEY, {
      presetId: themeState.presetId,
      tokens: cloneThemeTokens(themeState.tokens),
      customCss: themeState.customCss,
    }).catch((error) => {
      console.warn('[themeStylesheet] Failed to persist shared stylesheet:', error);
    });
  }, 150);
}

function broadcastStylesheetUpdate(options: { persist?: boolean } = {}): void {
  const payload = getSharedStylesheetPayload();
  applySharedStylesheetToDocument(payload.css);
  if (options.persist !== false) {
    schedulePersist();
  }
  for (const listener of listeners) {
    try {
      listener(payload);
    } catch (error) {
      console.error('[themeStylesheet] Listener failed:', error);
    }
  }
}

export function applyThemePreset(presetId: string): void {
  const preset = THEME_PRESETS.find((item) => item.id === presetId);
  if (!preset) return;
  themeState.presetId = preset.id;
  themeState.tokens = cloneThemeTokens(preset.tokens);
  broadcastStylesheetUpdate();
}

export function setThemeToken<K extends keyof ThemeTokens>(key: K, value: string): void {
  const current = themeState.tokens[key];
  const next =
    key === 'radius'
      ? sanitizeRadius(value, current)
      : sanitizeColor(value, current);
  if (next === current) return;
  themeState.tokens[key] = next;
  themeState.presetId = 'custom';
  broadcastStylesheetUpdate();
}

export function setCustomStylesheetCss(css: string): void {
  if (css === themeState.customCss) return;
  themeState.customCss = css;
  broadcastStylesheetUpdate();
}

export function resetSharedStylesheet(): void {
  themeState.presetId = DEFAULT_THEME_PRESET.id;
  themeState.tokens = cloneThemeTokens(DEFAULT_THEME_PRESET.tokens);
  themeState.customCss = '';
  broadcastStylesheetUpdate();
}

export function onThemeStylesheetChange(listener: StylesheetListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function hydrateThemeStylesheetFromPreferences(): Promise<void> {
  if (hydrated) {
    applySharedStylesheetToDocument();
    return;
  }
  hydrated = true;

  try {
    const parsed = await getPreference<Partial<SharedStylesheetState>>(THEME_PREF_KEY);
    if (parsed && typeof parsed === 'object') {
      themeState.tokens = normalizeTokens(parsed.tokens);
      themeState.customCss = typeof parsed.customCss === 'string' ? parsed.customCss : '';
      themeState.presetId =
        typeof parsed.presetId === 'string' && parsed.presetId.trim()
          ? parsed.presetId
          : 'custom';
    }
  } catch (error) {
    console.warn('[themeStylesheet] Failed to hydrate shared stylesheet:', error);
  }

  applySharedStylesheetToDocument();
}

export function useThemeStylesheet() {
  const compiledCss = computed(() => buildSharedStylesheetCss(themeState));
  const radiusPx = computed(() => parseRadiusPx(themeState.tokens.radius));
  const isCustomTheme = computed(() => {
    if (themeState.customCss.trim().length > 0) return true;
    if (themeState.presetId !== DEFAULT_THEME_PRESET.id) return true;
    const defaults = DEFAULT_THEME_PRESET.tokens;
    return (Object.keys(defaults) as (keyof ThemeTokens)[]).some(
      (key) => themeState.tokens[key] !== defaults[key],
    );
  });

  return {
    themeState,
    presets: THEME_PRESETS,
    compiledCss,
    radiusPx,
    isCustomTheme,
    applyPreset: applyThemePreset,
    setToken: setThemeToken,
    setCustomCss: setCustomStylesheetCss,
    resetTheme: resetSharedStylesheet,
  };
}

export const SHARED_STYLE_ELEMENT_ID = STYLE_ELEMENT_ID;
