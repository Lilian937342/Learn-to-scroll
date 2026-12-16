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
export declare const SHARED_STYLE_ELEMENT_ID = "quadsort-shared-theme";
export declare const SHARED_THEME_PRESETS: readonly SharedThemePreset[];
export declare const DEFAULT_SHARED_THEME_PRESET: SharedThemePreset;
export declare function buildSharedStylesheetCss(state: SharedThemeState): string;
//# sourceMappingURL=theme.d.ts.map