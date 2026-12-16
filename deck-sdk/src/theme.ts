/**
 * Quadsort Deck SDK — Canonical Shared Theme Presets & CSS Builder (`theme.ts`)
 *
 * Mirrors Quadsort's runtime shared stylesheet (`#quadsort-shared-theme`) 1-to-1
 * so the dev workbench renders deck iframes with identical tokens, presets, and utility classes.
 */

export interface SharedThemeTokens {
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

export interface SharedThemePreset {
  id: string;
  label: string;
  description: string;
  tokens: SharedThemeTokens;
}

export interface SharedThemeState {
  presetId: string;
  tokens: SharedThemeTokens;
  customCss: string;
}

export const SHARED_STYLE_ELEMENT_ID = 'quadsort-shared-theme';

export const SHARED_THEME_PRESETS: readonly SharedThemePreset[] = [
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

export const DEFAULT_SHARED_THEME_PRESET = SHARED_THEME_PRESETS[0];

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
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45;
}

export function buildSharedStylesheetCss(state: SharedThemeState): string {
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
