/**
 * Quadsort Deck SDK — Interactive Dev Workbench UI (`dev-ui.ts`)
 *
 * Self-contained 3-tab developer workbench served at `/` by `quadsort-deck dev`:
 *  1. Cards        — Live iframe host for `models/**` fed either directly from the
 *                    deck's real `algorithm.ts` Web Worker + SQLite DB OR from
 *                    editable per-model Test Data JSON, with 3D flip, drag-out
 *                    physics, side-by-side inspection, and live review execution.
 *  2. Dashboard    — Live iframe host for `settings/` backed by real SQLite or Mock SQL.
 *  3. Host & Theme — Live shared stylesheet editor (presets, 12 tokens, radius, CSS)
 *                    and configurable host/bridge parameters (volume, haptics, SQL
 *                    backend, queue limit, latency, deck state, SQL mock rules, viewport).
 * Plus a docked real-time Bridge Event Console (Cards, Dashboard, Worker, Errors).
 */
import { buildSharedStylesheetCss, DEFAULT_SHARED_THEME_PRESET, SHARED_STYLE_ELEMENT_ID, SHARED_THEME_PRESETS, } from './theme.js';
function safeJsonForHtml(value) {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}
export function renderWorkbenchHtml() {
    const presetsJson = safeJsonForHtml(SHARED_THEME_PRESETS);
    const initialSharedCss = buildSharedStylesheetCss({
        presetId: DEFAULT_SHARED_THEME_PRESET.id,
        tokens: DEFAULT_SHARED_THEME_PRESET.tokens,
        customCss: '',
    }).replace(/<\/style>/gi, '<\\/style>');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Quadsort Deck Dev Workbench</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400..600&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@500;600;700&display=swap" rel="stylesheet" />
  <style id="${SHARED_STYLE_ELEMENT_ID}">${initialSharedCss}</style>
  <style>
    :root {
      --wb-bg: var(--qs-bg, #F7F7F5);
      --wb-surface: var(--qs-surface, #FFFFFF);
      --wb-surface-subtle: var(--qs-surface-muted, #F1F1ED);
      --wb-border: var(--qs-border, #E5E5E0);
      --wb-border-strong: color-mix(in srgb, var(--qs-border, #E5E5E0) 68%, var(--qs-text, #141413));
      --wb-text: var(--qs-text, #141413);
      --wb-text-muted: var(--qs-text-muted, #63635E);
      --wb-accent: var(--qs-accent, #141413);
      --wb-accent-text: var(--qs-accent-text, #FFFFFF);
      --wb-blue: var(--qs-info, #1D4ED8);
      --wb-green: var(--qs-success, #047857);
      --wb-amber: var(--qs-warning, #B45309);
      --wb-red: var(--qs-danger, #B42318);
      --wb-font-display: var(--qs-font-display, "Plus Jakarta Sans", ui-sans-serif, system-ui, -apple-system, sans-serif);
      --wb-font-sans: var(--qs-font-sans, "DM Sans", ui-sans-serif, system-ui, -apple-system, sans-serif);
      --wb-font-mono: var(--qs-font-mono, "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace);
      --wb-radius: min(var(--qs-radius, 16px), 18px);
      --wb-radius-sm: min(var(--qs-radius-sm, 10px), 10px);
    }

    *, *::before, *::after { box-sizing: border-box; }

    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      background: var(--wb-bg);
      color: var(--wb-text);
      font-family: var(--wb-font-sans);
      font-size: 14px;
      line-height: 1.45;
      -webkit-font-smoothing: antialiased;
    }

    body.is-resizing-card {
      user-select: none;
      -webkit-user-select: none;
    }

    body.is-resizing-card .wb-card-iframe {
      pointer-events: none;
    }

    button, input, select, textarea {
      font: inherit;
      color: inherit;
    }

    button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
      outline: 2px solid var(--wb-blue);
      outline-offset: 1px;
    }

    .wb-shell {
      display: flex;
      flex-direction: column;
      height: 100vh;
      overflow: hidden;
    }

    /* Top Bar (3 clean zones) */
    .wb-topbar {
      height: 54px;
      flex: 0 0 54px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 24px;
      padding: 0 20px;
      background: var(--wb-surface);
      border-bottom: 1px solid var(--wb-border);
    }

    .wb-brand {
      display: flex;
      align-items: baseline;
      gap: 10px;
      min-width: 0;
      white-space: nowrap;
    }

    .wb-wordmark {
      font-family: var(--wb-font-display);
      font-weight: 700;
      font-size: 15px;
      letter-spacing: -0.02em;
      color: var(--wb-text);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .wb-deck-meta {
      font-size: 12.5px;
      color: var(--wb-text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .wb-tabs {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 3px;
      background: var(--wb-surface-subtle);
      border: 1px solid var(--wb-border);
      border-radius: var(--wb-radius-sm);
      flex-shrink: 0;
    }

    .wb-tab {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--wb-text-muted);
      padding: 6px 14px;
      border-radius: max(2px, calc(var(--wb-radius-sm) - 2px));
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background-color 140ms ease, color 140ms ease;
    }

    .wb-tab:hover { color: var(--wb-text); }

    .wb-tab[aria-selected="true"] {
      background: var(--wb-surface);
      color: var(--wb-text);
      font-weight: 600;
      box-shadow: 0 1px 2px color-mix(in srgb, var(--wb-text) 10%, transparent);
    }

    .wb-tab-count {
      margin-left: 5px;
      font-family: var(--wb-font-mono);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      color: var(--wb-text-muted);
    }

    .wb-top-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }

    /* Buttons & Inputs */
    .wb-btn {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 32px;
      padding: 0 11px;
      border-radius: var(--wb-radius-sm);
      border: 1px solid var(--wb-border);
      background: var(--wb-surface);
      color: var(--wb-text);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background-color 140ms ease, border-color 140ms ease, opacity 140ms ease;
    }

    .wb-btn:hover:not(:disabled) {
      background: var(--wb-surface-subtle);
      border-color: var(--wb-border-strong);
    }

    .wb-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .wb-btn-primary {
      background: var(--wb-accent);
      border-color: var(--wb-accent);
      color: var(--wb-accent-text);
    }

    .wb-btn-primary:hover:not(:disabled) {
      background: var(--wb-accent);
      border-color: var(--wb-accent);
      opacity: 0.88;
    }

    .wb-btn-active {
      background: color-mix(in srgb, var(--wb-blue) 12%, var(--wb-surface));
      border-color: color-mix(in srgb, var(--wb-blue) 45%, var(--wb-border));
      color: var(--wb-blue);
    }

    .wb-btn-muted-warn {
      background: color-mix(in srgb, var(--wb-amber) 14%, var(--wb-surface));
      border-color: color-mix(in srgb, var(--wb-amber) 45%, var(--wb-border));
      color: var(--wb-amber);
    }

    .wb-select, .wb-input {
      height: 32px;
      padding: 0 9px;
      border-radius: var(--wb-radius-sm);
      border: 1px solid var(--wb-border);
      background: var(--wb-surface);
      color: var(--wb-text);
      font-size: 12.5px;
    }

    .wb-textarea {
      width: 100%;
      padding: 10px 12px;
      border-radius: var(--wb-radius-sm);
      border: 1px solid var(--wb-border);
      background: var(--wb-bg);
      color: var(--wb-text);
      font-family: var(--wb-font-mono);
      font-size: 12px;
      line-height: 1.5;
      resize: vertical;
    }

    .wb-segmented {
      display: inline-flex;
      padding: 2px;
      background: var(--wb-surface-subtle);
      border: 1px solid var(--wb-border);
      border-radius: var(--wb-radius-sm);
      gap: 2px;
    }

    .wb-segmented button {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--wb-text-muted);
      padding: 4px 10px;
      border-radius: max(2px, calc(var(--wb-radius-sm) - 2px));
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
    }

    .wb-segmented button:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }

    .wb-segmented button[data-active="true"] {
      background: var(--wb-surface);
      color: var(--wb-text);
      font-weight: 600;
      box-shadow: 0 1px 2px color-mix(in srgb, var(--wb-text) 10%, transparent);
    }

    /* Main Split Body */
    .wb-body {
      flex: 1;
      min-height: 0;
      display: flex;
      overflow: hidden;
    }

    .wb-main {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .wb-panel-view {
      flex: 1;
      min-height: 0;
      display: none;
      flex-direction: column;
      overflow: hidden;
    }

    .wb-panel-view[data-active="true"] {
      display: flex;
    }

    /* Sub-toolbar inside tab views */
    .wb-subbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px 12px;
      padding: 9px 18px;
      background: var(--wb-surface);
      border-bottom: 1px solid var(--wb-border);
      flex-shrink: 0;
    }

    .wb-algobar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px 12px;
      padding: 7px 18px;
      background: var(--wb-surface-subtle);
      border-bottom: 1px solid var(--wb-border);
      flex-shrink: 0;
    }

    .wb-subbar-group {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex-wrap: wrap;
    }

    .wb-meta-line {
      font-size: 12px;
      color: var(--wb-text-muted);
      font-family: var(--wb-font-mono);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .wb-size-group {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    .wb-size-input {
      width: 58px;
      height: 30px;
      padding: 0 6px;
      border-radius: var(--wb-radius-sm);
      border: 1px solid var(--wb-border);
      background: var(--wb-bg);
      color: var(--wb-text);
      font-family: var(--wb-font-mono);
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
      text-align: center;
    }

    .wb-error-banner {
      padding: 8px 18px;
      background: color-mix(in srgb, var(--wb-red) 12%, var(--wb-surface));
      border-bottom: 1px solid color-mix(in srgb, var(--wb-red) 36%, var(--wb-border));
      color: var(--wb-red);
      font-family: var(--wb-font-mono);
      font-size: 12px;
      display: none;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .wb-error-banner[data-visible="true"] {
      display: flex;
    }

    /* Card Stage */
    .wb-card-stage {
      flex: 1;
      min-height: 0;
      overflow: auto;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      padding: 28px 34px 28px;
      gap: 20px;
      position: relative;
      background-color: var(--wb-bg);
      background-image:
        radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--wb-text) 11%, transparent) 1px, transparent 0);
      background-size: 20px 20px;
    }

    .wb-stage-notice {
      position: fixed;
      top: 66px;
      left: 50%;
      transform: translateX(-50%);
      padding: 6px 14px;
      border-radius: var(--wb-radius-sm);
      background: var(--wb-accent);
      color: var(--wb-accent-text);
      border: 1px solid var(--wb-border);
      font-size: 12px;
      font-family: var(--wb-font-mono);
      font-variant-numeric: tabular-nums;
      pointer-events: none;
      opacity: 0;
      transition: opacity 160ms ease, transform 160ms ease;
      z-index: 40;
      white-space: nowrap;
      box-shadow: 0 6px 18px color-mix(in srgb, var(--wb-text) 16%, transparent);
    }

    .wb-stage-notice[data-visible="true"] { opacity: 1; }

    /* Resizable Card Wrapper & Handles */
    .wb-resizable-card {
      position: relative;
      display: inline-flex;
      align-items: stretch;
      justify-content: stretch;
    }

    .wb-resize-handle {
      position: absolute;
      z-index: 16;
      display: flex;
      align-items: center;
      justify-content: center;
      touch-action: none;
      user-select: none;
      opacity: 0.65;
      transition: opacity 140ms ease;
    }

    .wb-resizable-card:hover .wb-resize-handle,
    .wb-resizable-card.is-resizing .wb-resize-handle,
    .wb-resize-handle:hover {
      opacity: 1;
    }

    .wb-resize-handle::after {
      content: "";
      display: block;
      border-radius: 3px;
      background: var(--wb-border-strong);
      transition: background-color 140ms ease, transform 140ms ease;
    }

    .wb-resize-handle:hover::after,
    .wb-resizable-card.is-resizing .wb-resize-handle[data-active-handle="true"]::after {
      background: var(--wb-accent);
    }

    .wb-resize-e {
      top: 14px;
      bottom: 14px;
      right: -18px;
      width: 16px;
      cursor: ew-resize;
    }

    .wb-resize-e::after {
      width: 4px;
      height: 44px;
    }

    .wb-resize-w {
      top: 14px;
      bottom: 14px;
      left: -18px;
      width: 16px;
      cursor: ew-resize;
    }

    .wb-resize-w::after {
      width: 4px;
      height: 44px;
    }

    .wb-resize-s {
      left: 14px;
      right: 14px;
      bottom: -18px;
      height: 16px;
      cursor: ns-resize;
    }

    .wb-resize-s::after {
      width: 48px;
      height: 4px;
    }

    .wb-resize-se {
      right: -18px;
      bottom: -18px;
      width: 18px;
      height: 18px;
      cursor: nwse-resize;
    }

    .wb-resize-se::after {
      width: 10px;
      height: 10px;
      border-radius: 2px;
      background: transparent;
      border-right: 2.5px solid var(--wb-border-strong);
      border-bottom: 2.5px solid var(--wb-border-strong);
    }

    .wb-resize-se:hover::after,
    .wb-resizable-card.is-resizing .wb-resize-se[data-active-handle="true"]::after {
      background: transparent;
      border-right-color: var(--wb-accent);
      border-bottom-color: var(--wb-accent);
    }

    .wb-resize-readout {
      position: absolute;
      top: -24px;
      right: 0;
      font-family: var(--wb-font-mono);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      color: var(--wb-text-muted);
      pointer-events: none;
      opacity: 0;
      transition: opacity 140ms ease;
      white-space: nowrap;
    }

    .wb-resizable-card:hover .wb-resize-readout,
    .wb-resizable-card.is-resizing .wb-resize-readout {
      opacity: 1;
    }

    .wb-resizable-card.is-resizing .wb-resize-readout {
      color: var(--wb-text);
      font-weight: 600;
    }

    .wb-card-perspective {
      perspective: 1400px;
      position: relative;
      user-select: none;
    }

    .wb-card-drag-layer {
      position: relative;
      will-change: transform, opacity;
      transition: transform 240ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease;
    }

    .wb-card-drag-layer.is-dragging {
      transition: none;
      cursor: grabbing;
    }

    .wb-drag-overlay {
      position: absolute;
      inset: 0;
      pointer-events: none;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: var(--qs-radius, 16px);
      opacity: 0;
      transition: opacity 120ms ease;
      font-family: var(--wb-font-display);
      font-size: 18px;
      font-weight: 700;
      letter-spacing: 0.02em;
    }

    .wb-card-flipper {
      position: relative;
      width: 100%;
      height: 100%;
      transform-style: preserve-3d;
      transition: transform 420ms cubic-bezier(0.16, 1, 0.3, 1);
    }

    .wb-card-flipper[data-flipped="true"] {
      transform: rotateY(180deg);
    }

    .wb-card-face {
      position: absolute;
      inset: 0;
      backface-visibility: hidden;
      -webkit-backface-visibility: hidden;
      border-radius: var(--qs-radius, 16px);
      overflow: hidden;
      background: var(--wb-surface);
      border: 1px solid var(--wb-border-strong);
      box-shadow: 0 12px 32px color-mix(in srgb, var(--wb-text) 10%, transparent), 0 2px 6px color-mix(in srgb, var(--wb-text) 5%, transparent);
      display: flex;
      flex-direction: column;
    }

    .wb-card-face-back { transform: rotateY(180deg); }

    .wb-card-grip {
      height: 18px;
      flex: 0 0 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: color-mix(in srgb, var(--wb-text) 4%, transparent);
      border-bottom: 1px solid color-mix(in srgb, var(--wb-border) 75%, transparent);
      cursor: grab;
      touch-action: none;
    }

    .wb-card-grip::after {
      content: "";
      width: 34px;
      height: 3px;
      border-radius: 2px;
      background: color-mix(in srgb, var(--wb-text) 24%, transparent);
    }

    .wb-card-iframe {
      width: 100%;
      flex: 1;
      border: 0;
      display: block;
      background: transparent;
    }

    .wb-card-drag-layer.is-dragging .wb-card-iframe { pointer-events: none; }

    /* Side-by-side mode */
    .wb-side-by-side {
      display: flex;
      align-items: flex-start;
      justify-content: center;
      gap: 36px;
      flex-wrap: wrap;
    }

    .wb-face-column {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .wb-face-caption {
      font-size: 12px;
      font-weight: 600;
      color: var(--wb-text-muted);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .wb-face-frame-static {
      border-radius: var(--qs-radius, 16px);
      overflow: hidden;
      background: var(--wb-surface);
      border: 1px solid var(--wb-border-strong);
      box-shadow: 0 8px 24px color-mix(in srgb, var(--wb-text) 9%, transparent);
      display: flex;
      flex-direction: column;
    }

    .wb-rating-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-top: 6px;
    }

    .wb-rate-btn {
      appearance: none;
      height: 34px;
      padding: 0 12px;
      border-radius: var(--wb-radius-sm);
      border: 1px solid var(--wb-border);
      background: var(--wb-surface);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
      transition: background-color 140ms ease, border-color 140ms ease;
    }

    .wb-rate-btn:hover { background: var(--wb-surface-subtle); }
    .wb-rate-btn[data-rating="1"] { color: var(--wb-red); }
    .wb-rate-btn[data-rating="2"] { color: var(--wb-amber); }
    .wb-rate-btn[data-rating="3"] { color: var(--wb-green); }
    .wb-rate-btn[data-rating="4"] { color: var(--wb-blue); }

    /* Inline Card Payload Drawer */
    .wb-payload-drawer {
      border-top: 1px solid var(--wb-border);
      background: var(--wb-surface);
      padding: 12px 18px;
      display: none;
      flex-direction: column;
      gap: 10px;
      flex-shrink: 0;
    }

    .wb-payload-drawer[data-open="true"] { display: flex; }

    .wb-payload-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }

    .wb-field-label {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      font-weight: 600;
      color: var(--wb-text);
      margin-bottom: 5px;
    }

    .wb-field-hint {
      font-weight: 400;
      font-size: 11.5px;
      color: var(--wb-text-muted);
    }

    .wb-error-text {
      font-size: 12px;
      color: var(--wb-red);
      font-family: var(--wb-font-mono);
    }

    /* Dashboard iframe tab */
    .wb-dashboard-frame-wrap {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: var(--wb-bg);
    }

    .wb-dashboard-iframe {
      width: 100%;
      flex: 1;
      border: 0;
      display: block;
    }

    /* Empty states */
    .wb-empty {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 40px 24px;
      text-align: center;
      max-width: 480px;
      margin: 0 auto;
      gap: 10px;
    }

    .wb-empty h3 {
      margin: 0;
      font-family: var(--wb-font-display);
      font-size: 17px;
      font-weight: 600;
    }

    .wb-empty p {
      margin: 0;
      font-size: 13.5px;
      color: var(--wb-text-muted);
    }

    .wb-empty code {
      font-family: var(--wb-font-mono);
      font-size: 12px;
      padding: 2px 6px;
      border-radius: 4px;
      background: var(--wb-surface-subtle);
      border: 1px solid var(--wb-border);
    }

    /* Tab 3: Host & Theme Settings */
    .wb-settings-scroll {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 24px;
    }

    .wb-settings-grid {
      max-width: 1280px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 24px;
      align-items: start;
    }

    @media (max-width: 1020px) {
      .wb-settings-grid { grid-template-columns: 1fr; }
    }

    .wb-section {
      background: var(--wb-surface);
      border: 1px solid var(--wb-border);
      border-radius: var(--wb-radius);
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }

    .wb-section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--wb-border);
    }

    .wb-section-title {
      margin: 0;
      font-family: var(--wb-font-display);
      font-size: 15px;
      font-weight: 600;
    }

    .wb-section-sub {
      margin: 2px 0 0;
      font-size: 12.5px;
      color: var(--wb-text-muted);
    }

    .wb-preset-row {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }

    .wb-preset-btn {
      appearance: none;
      border: 1px solid var(--wb-border);
      background: var(--wb-surface);
      border-radius: 8px;
      padding: 10px;
      text-align: left;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 6px;
      transition: border-color 140ms ease, background-color 140ms ease;
    }

    .wb-preset-btn:hover { border-color: var(--wb-border-strong); }
    .wb-preset-btn[data-active="true"] {
      border-color: var(--wb-accent);
      background: var(--wb-surface-subtle);
    }

    .wb-preset-swatches { display: flex; gap: 4px; }

    .wb-preset-swatch {
      width: 14px;
      height: 14px;
      border-radius: 3px;
      border: 1px solid color-mix(in srgb, var(--wb-text) 18%, transparent);
    }

    .wb-preset-label { font-size: 12.5px; font-weight: 600; }

    .wb-token-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px 14px;
    }

    .wb-token-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .wb-token-name {
      font-family: var(--wb-font-mono);
      font-size: 11.5px;
      color: var(--wb-text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .wb-color-pair {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .wb-color-swatch {
      width: 28px;
      height: 28px;
      padding: 2px;
      border: 1px solid var(--wb-border);
      border-radius: 5px;
      background: var(--wb-surface);
      cursor: pointer;
    }

    .wb-color-hex {
      width: 78px;
      height: 28px;
      padding: 0 7px;
      border: 1px solid var(--wb-border);
      border-radius: 5px;
      font-family: var(--wb-font-mono);
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
      background: var(--wb-bg);
      color: var(--wb-text);
    }

    .wb-row-between {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .wb-range { flex: 1; accent-color: var(--wb-accent); }

    .wb-inline-fields {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .wb-divider { height: 1px; background: var(--wb-border); border: 0; margin: 0; }

    /* Docked Bridge Event Console */
    .wb-console {
      width: 410px;
      flex: 0 0 410px;
      display: flex;
      flex-direction: column;
      background: var(--wb-surface);
      border-left: 1px solid var(--wb-border);
      min-height: 0;
    }

    .wb-console[data-hidden="true"] { display: none; }

    @media (max-width: 960px) {
      .wb-console { width: 320px; flex-basis: 320px; }
    }

    .wb-console-head {
      padding: 10px 14px;
      border-bottom: 1px solid var(--wb-border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-shrink: 0;
    }

    .wb-console-title {
      font-family: var(--wb-font-display);
      font-size: 13.5px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 8px;
      white-space: nowrap;
    }

    .wb-console-count {
      font-family: var(--wb-font-mono);
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
      color: var(--wb-text-muted);
      font-weight: 500;
    }

    .wb-console-filters {
      padding: 8px 14px;
      border-bottom: 1px solid var(--wb-border);
      display: flex;
      flex-direction: column;
      gap: 8px;
      flex-shrink: 0;
    }

    .wb-console-search {
      width: 100%;
      height: 30px;
      padding: 0 9px;
      border: 1px solid var(--wb-border);
      border-radius: 5px;
      font-size: 12px;
      background: var(--wb-bg);
    }

    .wb-console-composer {
      padding: 10px 14px;
      border-bottom: 1px solid var(--wb-border);
      background: var(--wb-surface-subtle);
      display: none;
      flex-direction: column;
      gap: 8px;
      flex-shrink: 0;
    }

    .wb-console-composer[data-open="true"] { display: flex; }

    .wb-console-list {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      font-family: var(--wb-font-mono);
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
    }

    .wb-console-empty {
      padding: 32px 16px;
      text-align: center;
      color: var(--wb-text-muted);
      font-family: var(--wb-font-sans);
      font-size: 12.5px;
    }

    .wb-event-row { border-bottom: 1px solid var(--wb-border); cursor: pointer; }
    .wb-event-row:hover { background: var(--wb-bg); }

    .wb-event-summary {
      display: grid;
      grid-template-columns: 74px 32px 66px 1fr;
      gap: 6px;
      align-items: baseline;
      padding: 7px 14px;
    }

    .wb-ev-time { color: var(--wb-text-muted); font-size: 11px; }
    .wb-ev-dir { font-weight: 600; font-size: 10.5px; }
    .wb-ev-dir[data-dir="IN"] { color: var(--wb-blue); }
    .wb-ev-dir[data-dir="OUT"] { color: var(--wb-green); }
    .wb-ev-dir[data-dir="RES"] { color: var(--wb-text-muted); }
    .wb-ev-dir[data-dir="ERR"] { color: var(--wb-red); }

    .wb-ev-source {
      color: var(--wb-text-muted);
      font-size: 11px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .wb-ev-action {
      color: var(--wb-text);
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .wb-ev-preview {
      font-weight: 400;
      color: var(--wb-text-muted);
      margin-left: 6px;
    }

    .wb-event-detail {
      display: none;
      margin: 0 14px 10px;
      padding: 8px 10px;
      background: var(--wb-bg);
      border: 1px solid var(--wb-border);
      border-radius: 5px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 11px;
      line-height: 1.45;
      color: var(--wb-text);
    }

    .wb-event-row[data-expanded="true"] .wb-event-detail { display: block; }

    .wb-toggle-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 6px 0;
    }

    .wb-toggle-label { font-size: 13px; font-weight: 500; }
    .wb-toggle-desc { font-size: 12px; color: var(--wb-text-muted); }
  </style>
</head>
<body>
  <div class="wb-shell">
    <header class="wb-topbar">
      <div class="wb-brand">
        <span class="wb-wordmark">Quadsort Dev</span>
        <span id="deckMetaText" class="wb-deck-meta">Loading deck…</span>
      </div>

      <nav class="wb-tabs" role="tablist" aria-label="Workbench Views">
        <button class="wb-tab" role="tab" data-tab="cards" aria-selected="true">
          Cards<span id="tabCardsCount" class="wb-tab-count"></span>
        </button>
        <button class="wb-tab" role="tab" data-tab="dashboard" aria-selected="false">
          Dashboard
        </button>
        <button class="wb-tab" role="tab" data-tab="settings" aria-selected="false">
          Host &amp; Theme
        </button>
      </nav>

      <div class="wb-top-actions">
        <button id="topMuteBtn" class="wb-btn" type="button" title="Toggle host mute state (pushes volume event)">
          Sound: On
        </button>
        <button id="topReloadBtn" class="wb-btn" type="button" title="Reload active view">
          Reload
        </button>
      </div>
    </header>

    <div class="wb-body">
      <main class="wb-main">
        <!-- TAB 1: CARDS -->
        <section id="tabPanelCards" class="wb-panel-view" data-active="true">
          <div class="wb-subbar">
            <div class="wb-subbar-group">
              <div id="cardSourceSwitch" class="wb-segmented" aria-label="Card data source">
                <button type="button" data-source-mode="algorithm" data-active="true">Algorithm</button>
                <button type="button" data-source-mode="mock" data-active="false">Test Data</button>
              </div>
              <select id="modelSelect" class="wb-select" aria-label="Select card model"></select>
              <span id="modelModeText" class="wb-meta-line"></span>
            </div>
            <div class="wb-subbar-group">
              <div class="wb-size-group" title="Card dimensions in px (or drag the card edges to resize)">
                <input id="stageWidthInput" class="wb-size-input" type="number" min="220" max="1100" step="10" value="390" aria-label="Card width (px)" />
                <span class="wb-meta-line">×</span>
                <input id="stageHeightInput" class="wb-size-input" type="number" min="220" max="1100" step="10" value="620" aria-label="Card height (px)" />
                <button id="swapCardDimsBtn" class="wb-btn" type="button" style="height:30px;padding:0 8px;font-size:12px;" title="Swap width and height (Portrait / Landscape)">Swap</button>
              </div>
              <div id="viewModeSwitch" class="wb-segmented" style="display:none">
                <button type="button" data-view-mode="interactive" data-active="true">3D Card</button>
                <button type="button" data-view-mode="split" data-active="false">Front + Back</button>
              </div>
              <button id="flipCardBtn" class="wb-btn" type="button" disabled>Flip</button>
              <button id="pushCardStateBtn" class="wb-btn" type="button">Push State</button>
              <button id="togglePayloadDrawerBtn" class="wb-btn" type="button">Card JSON</button>
            </div>
          </div>

          <!-- Algorithm Queue Subbar (visible in Algorithm mode) -->
          <div id="algoBar" class="wb-algobar" style="display:none">
            <div class="wb-subbar-group">
              <button id="prevQueueCardBtn" class="wb-btn" type="button" disabled>Prev</button>
              <select id="queueCardSelect" class="wb-select" aria-label="Queued card" style="max-width:260px;"></select>
              <button id="nextQueueCardBtn" class="wb-btn" type="button" disabled>Next</button>
              <span id="algoStatusText" class="wb-meta-line"></span>
            </div>
            <div class="wb-subbar-group">
              <button id="fetchQueueBtn" class="wb-btn" type="button">Fetch Queue</button>
              <button id="checkUrgencyBtn" class="wb-btn" type="button">Urgency</button>
              <button id="copyToTestDataBtn" class="wb-btn" type="button" title="Copy current algorithm card payload into Test Data for this model">Save to Test Data</button>
              <button id="restartWorkerBtn" class="wb-btn" type="button">Restart Worker</button>
            </div>
          </div>

          <div id="algoErrorBanner" class="wb-error-banner" data-visible="false">
            <span id="algoErrorText"></span>
            <button id="switchToTestDataBtn" class="wb-btn" type="button" style="height:26px;font-size:11.5px;">Switch to Test Data</button>
          </div>

          <div id="cardStage" class="wb-card-stage">
            <div id="stageNotice" class="wb-stage-notice" data-visible="false"></div>
            <div id="cardStageContent"></div>
            <div id="cardRatingBar" class="wb-rating-bar" style="display:none">
              <span id="ratingBarLabel" class="wb-meta-line">Rate card:</span>
              <button class="wb-rate-btn" type="button" data-rating="1">1 · Again (Left)</button>
              <button class="wb-rate-btn" type="button" data-rating="2">2 · Hard (Down)</button>
              <button class="wb-rate-btn" type="button" data-rating="3">3 · Good (Right)</button>
              <button class="wb-rate-btn" type="button" data-rating="4">4 · Easy (Up)</button>
            </div>
          </div>

          <div id="cardPayloadDrawer" class="wb-payload-drawer" data-open="false">
            <div class="wb-row-between">
              <span style="font-weight:600;font-size:13px;">Card Payload · <span id="payloadModelLabel" class="wb-meta-line"></span></span>
              <div class="wb-subbar-group">
                <span id="cardPayloadError" class="wb-error-text"></span>
                <button id="applyCardPayloadBtn" class="wb-btn wb-btn-primary" type="button">Apply &amp; Push State</button>
              </div>
            </div>
            <div class="wb-payload-grid">
              <div>
                <div class="wb-field-label">
                  <span>card.data (JSON)</span>
                  <span class="wb-field-hint">Passed to front &amp; back iframes</span>
                </div>
                <textarea id="quickCardDataInput" class="wb-textarea" rows="5"></textarea>
              </div>
              <div>
                <div class="wb-field-label">
                  <span>card.state (JSON)</span>
                  <span class="wb-field-hint">Per-card scheduling / UI state</span>
                </div>
                <textarea id="quickCardStateInput" class="wb-textarea" rows="5"></textarea>
              </div>
            </div>
          </div>
        </section>

        <!-- TAB 2: DASHBOARD -->
        <section id="tabPanelDashboard" class="wb-panel-view" data-active="false">
          <div class="wb-subbar">
            <div class="wb-subbar-group">
              <span id="dashboardSourceText" class="wb-meta-line">settings/</span>
              <span id="dashboardStateKeysText" class="wb-meta-line"></span>
            </div>
            <div class="wb-subbar-group">
              <button id="pushDashboardStateBtn" class="wb-btn" type="button">Push State</button>
              <button id="reloadDashboardBtn" class="wb-btn" type="button">Reload Dashboard</button>
            </div>
          </div>
          <div id="dashboardContainer" class="wb-dashboard-frame-wrap"></div>
        </section>

        <!-- TAB 3: HOST & THEME SETTINGS -->
        <section id="tabPanelSettings" class="wb-panel-view" data-active="false">
          <div class="wb-settings-scroll">
            <div class="wb-settings-grid">
              <!-- Left Column: Shared Stylesheet -->
              <div class="wb-section">
                <div class="wb-section-head">
                  <div>
                    <h2 class="wb-section-title">Shared Stylesheet</h2>
                    <p class="wb-section-sub">Applied live to this workbench and synced as #quadsort-shared-theme to all iframes.</p>
                  </div>
                  <button id="resetThemeBtn" class="wb-btn" type="button">Reset Theme</button>
                </div>

                <div>
                  <div class="wb-field-label"><span>Presets</span></div>
                  <div id="presetRow" class="wb-preset-row"></div>
                </div>

                <div>
                  <div class="wb-field-label"><span>Design Tokens (--qs-*)</span></div>
                  <div id="tokenGrid" class="wb-token-grid"></div>
                </div>

                <div>
                  <div class="wb-field-label">
                    <span>Corner Radius (--qs-radius)</span>
                    <span id="radiusValueText" class="wb-meta-line">16px</span>
                  </div>
                  <div class="wb-row-between">
                    <input id="radiusRange" class="wb-range" type="range" min="0" max="32" step="1" value="16" />
                  </div>
                </div>

                <div>
                  <div class="wb-field-label">
                    <span>Custom CSS</span>
                    <span class="wb-field-hint">Appended inside #quadsort-shared-theme</span>
                  </div>
                  <textarea id="customCssInput" class="wb-textarea" rows="5" placeholder="/* Optional custom rules applied to main app &amp; iframes */"></textarea>
                </div>
              </div>

              <!-- Right Column: Bridge Mocks & Host Simulation -->
              <div class="wb-section">
                <div class="wb-section-head">
                  <div>
                    <h2 class="wb-section-title">Host Runtime &amp; Bridge Mocks</h2>
                    <p class="wb-section-sub">Control SQLite execution, algorithm queue, volume, haptics, and mocks.</p>
                  </div>
                  <button id="resetMocksBtn" class="wb-btn" type="button">Reset All</button>
                </div>

                <div class="wb-toggle-row">
                  <div>
                    <div class="wb-toggle-label">SQL Backend (Algorithm &amp; Dashboard)</div>
                    <div id="sqlBackendDesc" class="wb-toggle-desc">Checking deck SQLite database…</div>
                  </div>
                  <div class="wb-subbar-group">
                    <div id="sqlModeSwitch" class="wb-segmented">
                      <button type="button" data-sql-mode="sqlite" data-active="true">Real SQLite</button>
                      <button type="button" data-sql-mode="mock" data-active="false">Mock Rules</button>
                    </div>
                    <button id="resetSqliteBtn" class="wb-btn" type="button" title="Discard temporary DB edits and reload source .sqlite">Reset DB</button>
                  </div>
                </div>

                <div class="wb-toggle-row">
                  <div>
                    <div class="wb-toggle-label">Host Audio Mute State</div>
                    <div class="wb-toggle-desc">Emits volume transition events to worker &amp; iframes</div>
                  </div>
                  <button id="settingsMuteBtn" class="wb-btn" type="button">Sound: On</button>
                </div>

                <div class="wb-toggle-row">
                  <div>
                    <div class="wb-toggle-label">Haptics Preference</div>
                    <div class="wb-toggle-desc">Controls whether haptic events pulse the stage</div>
                  </div>
                  <button id="settingsHapticsBtn" class="wb-btn" type="button">Haptics: On</button>
                </div>

                <div class="wb-inline-fields">
                  <div>
                    <div class="wb-field-label"><span>Card Viewport Preset</span></div>
                    <select id="viewportPresetSelect" class="wb-select" style="width:100%">
                      <option value="390x620">Standard Phone (390 × 620)</option>
                      <option value="360x560">Compact Phone (360 × 560)</option>
                      <option value="430x700">Large Phone (430 × 700)</option>
                      <option value="480x660">Tablet Card (480 × 660)</option>
                      <option value="custom">Custom Dimensions</option>
                    </select>
                  </div>
                  <div>
                    <div class="wb-field-label">
                      <span>Algorithm Queue Limit</span>
                      <span id="queueLimitText" class="wb-meta-line">5</span>
                    </div>
                    <input id="queueLimitInput" class="wb-input" type="number" min="1" max="50" step="1" value="5" style="width:100%" />
                  </div>
                </div>

                <div class="wb-inline-fields">
                  <div>
                    <div class="wb-field-label">
                      <span>Simulated RPC Latency</span>
                      <span id="latencyValueText" class="wb-meta-line">0ms</span>
                    </div>
                    <input id="latencyInput" class="wb-input" type="number" min="0" max="2000" step="25" value="0" style="width:100%" />
                  </div>
                  <div></div>
                </div>

                <div id="customViewportRow" class="wb-inline-fields" style="display:none">
                  <div>
                    <div class="wb-field-label"><span>Card Width (px)</span></div>
                    <input id="cardWidthInput" class="wb-input" type="number" min="220" max="1100" value="390" style="width:100%" />
                  </div>
                  <div>
                    <div class="wb-field-label"><span>Card Height (px)</span></div>
                    <input id="cardHeightInput" class="wb-input" type="number" min="220" max="1100" value="620" style="width:100%" />
                  </div>
                </div>

                <hr class="wb-divider" />

                <div>
                  <div class="wb-field-label">
                    <span>Persisted Deck State (metadata.baseState)</span>
                    <button id="resetDeckStateBtn" class="wb-btn" type="button" style="height:26px;padding:0 8px;font-size:11.5px;">Reset to baseState</button>
                  </div>
                  <textarea id="deckStateInput" class="wb-textarea" rows="5"></textarea>
                  <div class="wb-row-between" style="margin-top:6px;">
                    <span id="deckStateError" class="wb-error-text"></span>
                    <button id="applyDeckStateBtn" class="wb-btn wb-btn-primary" type="button">Save &amp; Push State</button>
                  </div>
                </div>

                <hr class="wb-divider" />

                <div>
                  <div class="wb-field-label">
                    <span>Mock SQL Responder Rules (used in Mock Rules mode)</span>
                    <span class="wb-field-hint">Array of { match, method?, rows?, error? }</span>
                  </div>
                  <textarea id="sqlRulesInput" class="wb-textarea" rows="6"></textarea>
                  <div class="wb-row-between" style="margin-top:6px;">
                    <span id="sqlRulesError" class="wb-error-text"></span>
                    <button id="applySqlRulesBtn" class="wb-btn" type="button">Apply SQL Rules</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <!-- DOCKED BRIDGE EVENT CONSOLE -->
      <aside id="bridgeConsole" class="wb-console" data-hidden="false" aria-label="Bridge Event Console">
        <div class="wb-console-head">
          <div class="wb-console-title">
            <span>Bridge Console</span>
            <span id="consoleCount" class="wb-console-count">0</span>
          </div>
          <div class="wb-subbar-group">
            <button id="toggleComposerBtn" class="wb-btn" type="button" style="height:28px;padding:0 9px;font-size:12px;">Send</button>
            <button id="clearConsoleBtn" class="wb-btn" type="button" style="height:28px;padding:0 9px;font-size:12px;">Clear</button>
          </div>
        </div>

        <div class="wb-console-filters">
          <input id="consoleSearchInput" class="wb-console-search" type="search" placeholder="Filter action, source, or payload…" />
          <div id="consoleChannelTabs" class="wb-segmented" style="width:100%;justify-content:space-between;">
            <button type="button" data-channel="all" data-active="true" style="flex:1">All</button>
            <button type="button" data-channel="card" data-active="false" style="flex:1">Card</button>
            <button type="button" data-channel="worker" data-active="false" style="flex:1">Worker</button>
            <button type="button" data-channel="settings" data-active="false" style="flex:1">Dash</button>
            <button type="button" data-channel="err" data-active="false" style="flex:1">Err</button>
          </div>
        </div>

        <div id="consoleComposer" class="wb-console-composer" data-open="false">
          <div class="wb-inline-fields" style="gap:8px;">
            <select id="composerTargetSelect" class="wb-select" style="height:30px;font-size:12px;">
              <option value="all">Target: All Iframes</option>
              <option value="front">Target: Card Front</option>
              <option value="back">Target: Card Back</option>
              <option value="settings">Target: Dashboard</option>
            </select>
            <input id="composerActionInput" class="wb-input" style="height:30px;font-size:12px;" value="state" placeholder="action name" />
          </div>
          <textarea id="composerPayloadInput" class="wb-textarea" rows="3">{}</textarea>
          <div class="wb-row-between">
            <span id="composerError" class="wb-error-text"></span>
            <button id="composerSendBtn" class="wb-btn wb-btn-primary" type="button" style="height:28px;padding:0 10px;font-size:12px;">Post Message</button>
          </div>
        </div>

        <div id="consoleList" class="wb-console-list">
          <div class="wb-console-empty">Bridge messages between host, algorithm worker, and iframes will appear here.</div>
        </div>
      </aside>
    </div>
  </div>

  <script>
    (function () {
      const PRESETS = ${presetsJson};
      const TOKEN_FIELDS = [
        { key: 'bg', label: '--qs-bg' },
        { key: 'surface', label: '--qs-surface' },
        { key: 'surfaceMuted', label: '--qs-surface-muted' },
        { key: 'border', label: '--qs-border' },
        { key: 'text', label: '--qs-text' },
        { key: 'textMuted', label: '--qs-text-muted' },
        { key: 'accent', label: '--qs-accent' },
        { key: 'accentText', label: '--qs-accent-text' },
        { key: 'danger', label: '--qs-danger' },
        { key: 'warning', label: '--qs-warning' },
        { key: 'success', label: '--qs-success' },
        { key: 'info', label: '--qs-info' }
      ];

      const DEFAULT_SQL_RULES = [
        { match: 'COUNT\\\\(', method: 'get', rows: [42, 128] },
        { match: 'SELECT', method: 'all', rows: [[1, 'Sample Front', 'Sample Back', 0]] },
        { match: '.*', method: 'run', rows: [] }
      ];

      const DEFAULT_CARD_DATA = {
        id: 'dev-card-1',
        front: 'Sample Prompt',
        back: 'Sample Answer'
      };

      const DEFAULT_CARD_STATE = {
        reps: 0,
        intervalDays: 1,
        autoPlayAudio: false
      };

      const DIRECTION_TO_RATING = { left: 1, down: 2, right: 3, up: 4 };
      const RATING_TO_DIRECTION = { 1: 'left', 2: 'down', 3: 'right', 4: 'up' };
      const RATING_LABELS = {
        1: { label: 'AGAIN', color: 'color-mix(in srgb, var(--qs-danger, #B42318) 18%, transparent)', text: 'var(--qs-danger, #B42318)' },
        2: { label: 'HARD', color: 'color-mix(in srgb, var(--qs-warning, #B45309) 18%, transparent)', text: 'var(--qs-warning, #B45309)' },
        3: { label: 'GOOD', color: 'color-mix(in srgb, var(--qs-success, #047857) 18%, transparent)', text: 'var(--qs-success, #047857)' },
        4: { label: 'EASY', color: 'color-mix(in srgb, var(--qs-info, #1D4ED8) 18%, transparent)', text: 'var(--qs-info, #1D4ED8)' }
      };

      // Application state
      let manifest = null;
      let storageKey = 'quadsort_dev_state_default';
      let activeTab = 'cards';
      let cardSourceMode = 'algorithm'; // 'algorithm' | 'mock'
      let selectedModelPath = null;
      let cardViewMode = 'interactive'; // 'interactive' | 'split'
      let cardIdCounter = 1;
      let currentCardId = 'dev-card-1';
      let isFlipped = false;
      let hasFlipped = false;
      let flipCount = 0;
      let cardEndState = {};
      let cardSummary = '';

      // Live Algorithm Worker state
      let algoWorker = null;
      let algoBridgeId = 'dev-worker-1';
      let algoPendingRpcs = new Map();
      let algoQueue = [];
      let algoQueueIndex = 0;
      let algoLastUrgency = null;
      let algoError = null;
      let algoLoading = false;

      let hostConfig = {
        muted: false,
        hapticsEnabled: true,
        sqlMode: 'sqlite', // 'sqlite' | 'mock'
        queueLimit: 5,
        rpcLatencyMs: 0,
        cardWidth: 390,
        cardHeight: 620,
        theme: {
          presetId: PRESETS[0].id,
          tokens: Object.assign({}, PRESETS[0].tokens),
          customCss: ''
        },
        deckState: {},
        cardPayloadsByModel: {},
        sqlRules: DEFAULT_SQL_RULES
      };

      const mountedFrames = { front: null, back: null, settings: null };
      const eventLogs = [];
      let consoleFilterChannel = 'all';
      let consoleFilterQuery = '';
      let noticeTimer = null;
      let dragSession = null;
      let resizeSession = null;

      // DOM refs
      const deckMetaText = document.getElementById('deckMetaText');
      const tabCardsCount = document.getElementById('tabCardsCount');
      const topMuteBtn = document.getElementById('topMuteBtn');
      const topReloadBtn = document.getElementById('topReloadBtn');
      const cardSourceSwitch = document.getElementById('cardSourceSwitch');
      const modelSelect = document.getElementById('modelSelect');
      const modelModeText = document.getElementById('modelModeText');
      const stageWidthInput = document.getElementById('stageWidthInput');
      const stageHeightInput = document.getElementById('stageHeightInput');
      const swapCardDimsBtn = document.getElementById('swapCardDimsBtn');
      const viewModeSwitch = document.getElementById('viewModeSwitch');
      const flipCardBtn = document.getElementById('flipCardBtn');
      const pushCardStateBtn = document.getElementById('pushCardStateBtn');
      const togglePayloadDrawerBtn = document.getElementById('togglePayloadDrawerBtn');
      const algoBar = document.getElementById('algoBar');
      const prevQueueCardBtn = document.getElementById('prevQueueCardBtn');
      const queueCardSelect = document.getElementById('queueCardSelect');
      const nextQueueCardBtn = document.getElementById('nextQueueCardBtn');
      const algoStatusText = document.getElementById('algoStatusText');
      const fetchQueueBtn = document.getElementById('fetchQueueBtn');
      const checkUrgencyBtn = document.getElementById('checkUrgencyBtn');
      const copyToTestDataBtn = document.getElementById('copyToTestDataBtn');
      const restartWorkerBtn = document.getElementById('restartWorkerBtn');
      const algoErrorBanner = document.getElementById('algoErrorBanner');
      const algoErrorText = document.getElementById('algoErrorText');
      const switchToTestDataBtn = document.getElementById('switchToTestDataBtn');
      const cardStageContent = document.getElementById('cardStageContent');
      const cardRatingBar = document.getElementById('cardRatingBar');
      const ratingBarLabel = document.getElementById('ratingBarLabel');
      const stageNotice = document.getElementById('stageNotice');
      const cardPayloadDrawer = document.getElementById('cardPayloadDrawer');
      const payloadModelLabel = document.getElementById('payloadModelLabel');
      const quickCardDataInput = document.getElementById('quickCardDataInput');
      const quickCardStateInput = document.getElementById('quickCardStateInput');
      const cardPayloadError = document.getElementById('cardPayloadError');
      const applyCardPayloadBtn = document.getElementById('applyCardPayloadBtn');
      const dashboardSourceText = document.getElementById('dashboardSourceText');
      const dashboardStateKeysText = document.getElementById('dashboardStateKeysText');
      const dashboardContainer = document.getElementById('dashboardContainer');
      const pushDashboardStateBtn = document.getElementById('pushDashboardStateBtn');
      const reloadDashboardBtn = document.getElementById('reloadDashboardBtn');
      const bridgeConsole = document.getElementById('bridgeConsole');
      const consoleCount = document.getElementById('consoleCount');
      const consoleList = document.getElementById('consoleList');
      const consoleSearchInput = document.getElementById('consoleSearchInput');
      const consoleChannelTabs = document.getElementById('consoleChannelTabs');
      const clearConsoleBtn = document.getElementById('clearConsoleBtn');
      const toggleComposerBtn = document.getElementById('toggleComposerBtn');
      const consoleComposer = document.getElementById('consoleComposer');
      const composerTargetSelect = document.getElementById('composerTargetSelect');
      const composerActionInput = document.getElementById('composerActionInput');
      const composerPayloadInput = document.getElementById('composerPayloadInput');
      const composerError = document.getElementById('composerError');
      const composerSendBtn = document.getElementById('composerSendBtn');

      // Settings tab DOM refs
      const presetRow = document.getElementById('presetRow');
      const tokenGrid = document.getElementById('tokenGrid');
      const radiusRange = document.getElementById('radiusRange');
      const radiusValueText = document.getElementById('radiusValueText');
      const customCssInput = document.getElementById('customCssInput');
      const resetThemeBtn = document.getElementById('resetThemeBtn');
      const resetMocksBtn = document.getElementById('resetMocksBtn');
      const sqlModeSwitch = document.getElementById('sqlModeSwitch');
      const sqlBackendDesc = document.getElementById('sqlBackendDesc');
      const resetSqliteBtn = document.getElementById('resetSqliteBtn');
      const settingsMuteBtn = document.getElementById('settingsMuteBtn');
      const settingsHapticsBtn = document.getElementById('settingsHapticsBtn');
      const viewportPresetSelect = document.getElementById('viewportPresetSelect');
      const customViewportRow = document.getElementById('customViewportRow');
      const cardWidthInput = document.getElementById('cardWidthInput');
      const cardHeightInput = document.getElementById('cardHeightInput');
      const queueLimitInput = document.getElementById('queueLimitInput');
      const queueLimitText = document.getElementById('queueLimitText');
      const latencyInput = document.getElementById('latencyInput');
      const latencyValueText = document.getElementById('latencyValueText');
      const deckStateInput = document.getElementById('deckStateInput');
      const deckStateError = document.getElementById('deckStateError');
      const applyDeckStateBtn = document.getElementById('applyDeckStateBtn');
      const resetDeckStateBtn = document.getElementById('resetDeckStateBtn');
      const sqlRulesInput = document.getElementById('sqlRulesInput');
      const sqlRulesError = document.getElementById('sqlRulesError');
      const applySqlRulesBtn = document.getElementById('applySqlRulesBtn');

      function isDarkHex(hex) {
        const clean = String(hex || '').replace('#', '');
        const full = clean.length === 3
          ? clean.split('').map((c) => c + c).join('')
          : clean.slice(0, 6);
        if (full.length !== 6) return false;
        const r = parseInt(full.slice(0, 2), 16) / 255;
        const g = parseInt(full.slice(2, 4), 16) / 255;
        const b = parseInt(full.slice(4, 6), 16) / 255;
        return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45;
      }

      function compileSharedCss() {
        const t = hostConfig.theme.tokens;
        const dark = isDarkHex(t.bg);
        const custom = (hostConfig.theme.customCss || '').trim();
        const parts = [
          '/* Quadsort Shared Stylesheet (dev workbench) */',
          ':root {\\n' +
            '  color-scheme: ' + (dark ? 'dark' : 'light') + ';\\n' +
            '  --qs-bg: ' + t.bg + ';\\n' +
            '  --qs-surface: ' + t.surface + ';\\n' +
            '  --qs-surface-muted: ' + t.surfaceMuted + ';\\n' +
            '  --qs-border: ' + t.border + ';\\n' +
            '  --qs-text: ' + t.text + ';\\n' +
            '  --qs-text-muted: ' + t.textMuted + ';\\n' +
            '  --qs-accent: ' + t.accent + ';\\n' +
            '  --qs-accent-text: ' + t.accentText + ';\\n' +
            '  --qs-danger: ' + t.danger + ';\\n' +
            '  --qs-warning: ' + t.warning + ';\\n' +
            '  --qs-success: ' + t.success + ';\\n' +
            '  --qs-info: ' + t.info + ';\\n' +
            '  --qs-radius: ' + t.radius + ';\\n' +
            '  --qs-radius-sm: calc(var(--qs-radius) * 0.625);\\n' +
            '  --qs-radius-lg: calc(var(--qs-radius) * 1.5);\\n' +
            '  --qs-font-display: "Plus Jakarta Sans", ui-sans-serif, system-ui, -apple-system, sans-serif;\\n' +
            '  --qs-font-sans: "DM Sans", ui-sans-serif, system-ui, -apple-system, sans-serif;\\n' +
            '  --qs-font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;\\n' +
          '}',
          'html[data-qs-context="card"], html[data-qs-context="card"] body { background-color: var(--qs-surface); color: var(--qs-text); font-family: var(--qs-font-sans); }\\n' +
          'html[data-qs-context="settings"], html[data-qs-context="settings"] body { background-color: var(--qs-bg); color: var(--qs-text); font-family: var(--qs-font-sans); }',
          '.qs-surface { background-color: var(--qs-surface); color: var(--qs-text); }\\n' +
          '.qs-surface-muted { background-color: var(--qs-surface-muted); color: var(--qs-text); }\\n' +
          '.qs-card, .qs-panel { background-color: var(--qs-surface); color: var(--qs-text); border: 1px solid var(--qs-border); border-radius: var(--qs-radius); }\\n' +
          '.qs-heading { font-family: var(--qs-font-display); color: var(--qs-text); letter-spacing: -0.02em; }\\n' +
          '.qs-muted { color: var(--qs-text-muted); }\\n' +
          '.qs-mono { font-family: var(--qs-font-mono); }\\n' +
          '.qs-divider { border-color: var(--qs-border); }\\n' +
          '.qs-btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.5rem; min-height: 44px; padding: 0.5rem 1rem; border-radius: var(--qs-radius-sm); border: 1px solid var(--qs-border); background-color: var(--qs-surface); color: var(--qs-text); font-family: var(--qs-font-sans); font-weight: 500; cursor: pointer; }\\n' +
          '.qs-btn:hover { background-color: var(--qs-surface-muted); }\\n' +
          '.qs-btn-primary { border-color: var(--qs-accent); background-color: var(--qs-accent); color: var(--qs-accent-text); }\\n' +
          '.qs-input { min-height: 44px; padding: 0.5rem 0.75rem; border-radius: var(--qs-radius-sm); border: 1px solid var(--qs-border); background-color: var(--qs-bg); color: var(--qs-text); font-family: var(--qs-font-sans); }'
        ];
        if (custom) parts.push('/* User Custom CSS */\\n' + custom);
        return parts.join('\\n\\n');
      }

      function getStylesheetPayload() {
        return {
          presetId: hostConfig.theme.presetId,
          tokens: Object.assign({}, hostConfig.theme.tokens),
          customCss: hostConfig.theme.customCss || '',
          css: compileSharedCss()
        };
      }

      function showStageNotice(text) {
        stageNotice.textContent = text;
        stageNotice.setAttribute('data-visible', 'true');
        if (noticeTimer) clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => {
          stageNotice.setAttribute('data-visible', 'false');
        }, 1900);
      }

      function formatTime(ts) {
        const d = new Date(ts);
        return (
          String(d.getHours()).padStart(2, '0') + ':' +
          String(d.getMinutes()).padStart(2, '0') + ':' +
          String(d.getSeconds()).padStart(2, '0') + '.' +
          String(d.getMilliseconds()).padStart(3, '0')
        );
      }

      function compactPreview(payload) {
        if (payload === undefined || payload === null) return '';
        try {
          const text = JSON.stringify(payload);
          return text.length > 64 ? text.slice(0, 64) + '…' : text;
        } catch {
          return String(payload);
        }
      }

      function safePrettyJson(val) {
        try { return JSON.stringify(val, null, 2); } catch { return String(val); }
      }

      function escapeHtml(str) {
        return String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      }

      function logBridgeEvent(entry) {
        const record = {
          id: 'ev-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          ts: Date.now(),
          dir: entry.dir,
          channel: entry.channel, // 'card' | 'settings' | 'worker' | 'host'
          source: entry.source,
          action: entry.action,
          payload: entry.payload
        };
        eventLogs.unshift(record);
        if (eventLogs.length > 400) eventLogs.length = 400;
        renderConsole();
      }

      function renderConsole() {
        const q = consoleFilterQuery.trim().toLowerCase();
        const filtered = eventLogs.filter((ev) => {
          if (consoleFilterChannel === 'card' && ev.channel !== 'card') return false;
          if (consoleFilterChannel === 'worker' && ev.channel !== 'worker') return false;
          if (consoleFilterChannel === 'settings' && ev.channel !== 'settings') return false;
          if (consoleFilterChannel === 'err' && ev.dir !== 'ERR') return false;
          if (!q) return true;
          const haystack = (
            ev.action + ' ' + ev.source + ' ' + ev.dir + ' ' + compactPreview(ev.payload)
          ).toLowerCase();
          return haystack.includes(q);
        });

        consoleCount.textContent = String(filtered.length) + (filtered.length !== eventLogs.length ? '/' + eventLogs.length : '');

        if (filtered.length === 0) {
          consoleList.innerHTML = '<div class="wb-console-empty">No matching bridge events yet.</div>';
          return;
        }

        consoleList.innerHTML = filtered.map((ev) => {
          const detailJson = escapeHtml(safePrettyJson(ev.payload));
          const preview = escapeHtml(compactPreview(ev.payload));
          return (
            '<div class="wb-event-row" data-ev-id="' + ev.id + '" data-expanded="false">' +
              '<div class="wb-event-summary">' +
                '<span class="wb-ev-time">' + formatTime(ev.ts) + '</span>' +
                '<span class="wb-ev-dir" data-dir="' + ev.dir + '">' + ev.dir + '</span>' +
                '<span class="wb-ev-source">' + escapeHtml(ev.source) + '</span>' +
                '<span class="wb-ev-action">' + escapeHtml(ev.action) + '<span class="wb-ev-preview">' + preview + '</span></span>' +
              '</div>' +
              '<pre class="wb-event-detail">' + detailJson + '</pre>' +
            '</div>'
          );
        }).join('');
      }

      function persistConfig() {
        try { localStorage.setItem(storageKey, JSON.stringify(hostConfig)); } catch {}
      }

      function hydrateConfig(baseState) {
        try {
          const raw = localStorage.getItem(storageKey);
          if (raw) {
            const saved = JSON.parse(raw);
            if (saved && typeof saved === 'object') {
              hostConfig = Object.assign({}, hostConfig, saved);
              if (saved.theme && saved.theme.tokens) {
                hostConfig.theme = {
                  presetId: saved.theme.presetId || PRESETS[0].id,
                  tokens: Object.assign({}, PRESETS[0].tokens, saved.theme.tokens),
                  customCss: typeof saved.theme.customCss === 'string' ? saved.theme.customCss : ''
                };
              }
              if (!hostConfig.deckState || typeof hostConfig.deckState !== 'object' || Object.keys(hostConfig.deckState).length === 0) {
                hostConfig.deckState = Object.assign({}, baseState || {});
              }
              if (!Array.isArray(hostConfig.sqlRules)) hostConfig.sqlRules = DEFAULT_SQL_RULES;
              if (!hostConfig.cardPayloadsByModel || typeof hostConfig.cardPayloadsByModel !== 'object') {
                hostConfig.cardPayloadsByModel = {};
              }
              if (!hostConfig.queueLimit || hostConfig.queueLimit < 1) hostConfig.queueLimit = 5;
              return;
            }
          }
        } catch {}
        hostConfig.deckState = Object.assign({}, baseState || {});
      }

      function isRealSqliteActive() {
        return Boolean(manifest && manifest.sqliteEngine && hostConfig.sqlMode === 'sqlite');
      }

      async function executeSql(sql, params, method) {
        if (isRealSqliteActive()) {
          const res = await fetch('/__quadsort_dev__/sql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sql: sql, params: params || [], method: method || 'all' })
          });
          const body = await res.json();
          if (!res.ok || body.error) {
            throw new Error(body.error || ('SQL HTTP ' + res.status));
          }
          return body.rows;
        }

        // Mock SQL rules fallback
        const query = String(sql || '');
        const rules = Array.isArray(hostConfig.sqlRules) ? hostConfig.sqlRules : [];
        for (const rule of rules) {
          if (!rule || typeof rule !== 'object') continue;
          if (rule.method && rule.method !== method) continue;
          let matched = false;
          try { matched = new RegExp(rule.match || '.*', 'i').test(query); }
          catch { matched = query.toLowerCase().includes(String(rule.match || '').toLowerCase()); }
          if (matched) {
            if (rule.error) throw new Error(String(rule.error));
            return rule.rows !== undefined ? rule.rows : (method === 'get' ? undefined : []);
          }
        }
        return method === 'get' ? undefined : [];
      }

      // ============================================================
      // Real Algorithm Web Worker Host
      // ============================================================
      function stopAlgorithmWorker() {
        if (algoWorker) {
          try { algoWorker.terminate(); } catch {}
          algoWorker = null;
        }
        for (const [, pending] of algoPendingRpcs) {
          clearTimeout(pending.timer);
          pending.reject(new Error('Algorithm worker restarted'));
        }
        algoPendingRpcs.clear();
      }

      function setAlgoError(message) {
        algoError = message || null;
        if (algoError && cardSourceMode === 'algorithm') {
          algoErrorText.textContent = 'Algorithm error: ' + algoError;
          algoErrorBanner.setAttribute('data-visible', 'true');
        } else {
          algoErrorBanner.setAttribute('data-visible', 'false');
        }
      }

      function requestAlgorithmWorker(action, payload, timeoutMs) {
        if (!algoWorker) {
          return Promise.reject(new Error('Algorithm worker is not running.'));
        }
        const requestId = 'wreq-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
        logBridgeEvent({
          dir: 'OUT',
          channel: 'worker',
          source: 'host -> worker',
          action: action,
          payload: payload || {}
        });

        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            algoPendingRpcs.delete(requestId);
            const err = new Error('Algorithm worker timed out on "' + action + '"');
            logBridgeEvent({ dir: 'ERR', channel: 'worker', source: 'worker', action: action, payload: { error: err.message } });
            reject(err);
          }, timeoutMs || 10000);

          algoPendingRpcs.set(requestId, { resolve, reject, timer, action });
          algoWorker.postMessage({ action: action, requestId: requestId, payload: payload || {} });
        });
      }

      function pushStateToAlgorithmWorker() {
        if (!algoWorker) return;
        const payload = {
          bridgeId: algoBridgeId,
          subjectId: manifest ? manifest.deckSlug : 'dev-deck',
          state: hostConfig.deckState || {}
        };
        logBridgeEvent({ dir: 'OUT', channel: 'worker', source: 'host -> worker', action: 'state', payload: payload });
        algoWorker.postMessage({ action: 'state', payload: payload });
      }

      function startAlgorithmWorker() {
        stopAlgorithmWorker();
        setAlgoError(null);

        if (!manifest || !manifest.algorithmUrl) {
          return false;
        }

        algoBridgeId = 'dev-worker-' + Date.now().toString(36);
        const workerUrl = manifest.algorithmUrl + '?t=' + Date.now();
        try {
          algoWorker = new Worker(workerUrl, { type: 'module' });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setAlgoError('Failed to start algorithm worker: ' + msg);
          logBridgeEvent({ dir: 'ERR', channel: 'worker', source: 'worker', action: 'spawn', payload: { error: msg } });
          return false;
        }

        algoWorker.onerror = (ev) => {
          const msg = ev.message || 'Unhandled error inside algorithm worker';
          setAlgoError(msg);
          logBridgeEvent({
            dir: 'ERR',
            channel: 'worker',
            source: 'worker',
            action: 'onerror',
            payload: { message: msg, filename: ev.filename, lineno: ev.lineno }
          });
        };

        algoWorker.onmessage = (event) => {
          const msg = event.data;
          if (!msg || typeof msg !== 'object') return;
          const action = typeof msg.action === 'string' ? msg.action : (typeof msg.event === 'string' ? msg.event : '');
          const requestId = typeof msg.requestId === 'string' ? msg.requestId : null;
          const payload = msg.payload !== undefined ? msg.payload : {};

          // Response to host -> worker RPC
          if (action === 'response' && requestId) {
            const waiter = algoPendingRpcs.get(requestId);
            if (!waiter) return;
            clearTimeout(waiter.timer);
            algoPendingRpcs.delete(requestId);

            if (msg.error !== undefined && msg.error !== null && msg.error !== false) {
              const errMsg = typeof msg.error === 'string' ? msg.error : JSON.stringify(msg.error);
              logBridgeEvent({ dir: 'ERR', channel: 'worker', source: 'worker -> host', action: waiter.action, payload: { error: errMsg } });
              waiter.reject(new Error(errMsg));
            } else {
              logBridgeEvent({ dir: 'RES', channel: 'worker', source: 'worker -> host', action: waiter.action, payload: payload });
              waiter.resolve(payload);
            }
            return;
          }

          if (!action) return;

          logBridgeEvent({ dir: 'IN', channel: 'worker', source: 'worker', action: action, payload: payload });

          const replyWorker = (resPayload, errMsg) => {
            if (!algoWorker || !requestId) return;
            const envelope = errMsg
              ? { action: 'response', requestId: requestId, error: errMsg }
              : { action: 'response', requestId: requestId, payload: resPayload };
            logBridgeEvent({
              dir: errMsg ? 'ERR' : 'RES',
              channel: 'worker',
              source: 'host -> worker',
              action: action,
              payload: errMsg ? { error: errMsg } : resPayload
            });
            algoWorker.postMessage(envelope);
          };

          if (action === 'sql') {
            void executeSql(payload.sql, payload.params || [], payload.method || 'all')
              .then((rows) => replyWorker(rows))
              .catch((err) => replyWorker(null, err instanceof Error ? err.message : String(err)));
            return;
          }

          if (action === 'volume' || action === 'getVolume') {
            replyWorker({ muted: hostConfig.muted });
            return;
          }

          if (action === 'updateState' || action === 'setState') {
            const nextState = payload.state && typeof payload.state === 'object' ? payload.state : {};
            hostConfig.deckState = nextState;
            persistConfig();
            syncDeckStateEditor();
            replyWorker({ ok: true, state: hostConfig.deckState });
            if (mountedFrames.settings) {
              postToFrame('settings', { action: 'state', payload: buildSettingsStatePayload() });
            }
            return;
          }

          if (action === 'patchState') {
            const patch = payload.patch && typeof payload.patch === 'object' ? payload.patch : {};
            hostConfig.deckState = Object.assign({}, hostConfig.deckState, patch);
            persistConfig();
            syncDeckStateEditor();
            replyWorker({ ok: true, state: hostConfig.deckState });
            if (mountedFrames.settings) {
              postToFrame('settings', { action: 'state', payload: buildSettingsStatePayload() });
            }
            return;
          }

          if (requestId) {
            replyWorker(null, 'Unsupported dev worker action: ' + action);
          }
        };

        // Initial handshake matching Quadsort runtime
        pushStateToAlgorithmWorker();
        algoWorker.postMessage({ action: 'volume', payload: { muted: hostConfig.muted } });
        return true;
      }

      function resolveModelForVersoPath(versoPath) {
        if (!manifest || !manifest.models.length) return null;
        if (!versoPath) return manifest.models[0];
        const clean = String(versoPath).replace(/^\\/+|\\/+$/g, '');
        const exact = manifest.models.find((m) => m.versoPath === clean || m.name === clean);
        if (exact) return exact;
        const prefixed = clean.startsWith('models/') ? clean : 'models/' + clean;
        return manifest.models.find((m) => m.versoPath === prefixed) || null;
      }

      function getActiveAlgorithmCard() {
        if (!algoQueue.length) return null;
        return algoQueue[Math.min(algoQueueIndex, algoQueue.length - 1)] || null;
      }

      function renderAlgorithmBar() {
        const showAlgo = cardSourceMode === 'algorithm' && Boolean(manifest && manifest.algorithmUrl);
        algoBar.style.display = showAlgo ? 'flex' : 'none';
        if (!showAlgo) return;

        queueCardSelect.innerHTML = '';
        if (algoQueue.length === 0) {
          const opt = document.createElement('option');
          opt.value = '';
          opt.textContent = algoLoading ? 'Loading queue…' : 'Queue empty (0 cards)';
          queueCardSelect.appendChild(opt);
          queueCardSelect.disabled = true;
        } else {
          queueCardSelect.disabled = false;
          algoQueue.forEach((card, idx) => {
            const opt = document.createElement('option');
            opt.value = String(idx);
            const label = card.title || card.id || ('Card #' + (idx + 1));
            opt.textContent = '#' + (idx + 1) + '/' + algoQueue.length + ' · ' + label;
            queueCardSelect.appendChild(opt);
          });
          queueCardSelect.value = String(Math.min(algoQueueIndex, algoQueue.length - 1));
        }

        prevQueueCardBtn.disabled = algoQueueIndex <= 0;
        nextQueueCardBtn.disabled = algoQueueIndex >= algoQueue.length - 1;
        copyToTestDataBtn.disabled = algoQueue.length === 0;

        const parts = [];
        if (algoLoading) parts.push('Fetching queue…');
        else parts.push(algoQueue.length + ' queued');
        if (algoLastUrgency !== null) parts.push('urgency ' + algoLastUrgency);
        algoStatusText.textContent = parts.join(' · ');
      }

      async function fetchAlgorithmQueue(keepIndex) {
        if (!manifest || !manifest.algorithmUrl) return;
        if (!algoWorker) startAlgorithmWorker();
        if (!algoWorker) return;

        algoLoading = true;
        setAlgoError(null);
        renderAlgorithmBar();

        try {
          const raw = await requestAlgorithmWorker('queue', { limit: Number(hostConfig.queueLimit) || 5 });
          const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.queue) ? raw.queue : []);
          algoQueue = list.filter((item) => item && typeof item === 'object');
          if (!keepIndex || algoQueueIndex >= algoQueue.length) {
            algoQueueIndex = 0;
          }

          if (algoQueue.length > 0) {
            const active = getActiveAlgorithmCard();
            currentCardId = (active && active.id) ? String(active.id) : ('algo-card-' + (++cardIdCounter));
            const matchedModel = resolveModelForVersoPath(active && active.versoPath);
            if (matchedModel) {
              selectedModelPath = matchedModel.versoPath;
              modelSelect.value = selectedModelPath;
            }
          }
        } catch (err) {
          setAlgoError(err instanceof Error ? err.message : String(err));
        } finally {
          algoLoading = false;
          renderAlgorithmBar();
          if (cardSourceMode === 'algorithm') {
            isFlipped = false;
            hasFlipped = false;
            flipCount = 0;
            cardEndState = {};
            cardSummary = '';
            renderCardStage();
          }
        }
      }

      // ============================================================
      // Model & Card State Helpers
      // ============================================================
      function getCurrentModel() {
        if (!manifest || !manifest.models.length) return null;
        if (cardSourceMode === 'algorithm') {
          const activeCard = getActiveAlgorithmCard();
          if (activeCard && activeCard.versoPath) {
            const resolved = resolveModelForVersoPath(activeCard.versoPath);
            if (resolved) return resolved;
          }
        }
        return manifest.models.find((m) => m.versoPath === selectedModelPath) || manifest.models[0];
      }

      function getModelPayload(versoPath) {
        const stored = hostConfig.cardPayloadsByModel[versoPath];
        if (stored && typeof stored === 'object') {
          return {
            data: stored.data && typeof stored.data === 'object' ? stored.data : Object.assign({}, DEFAULT_CARD_DATA),
            state: stored.state && typeof stored.state === 'object' ? stored.state : Object.assign({}, DEFAULT_CARD_STATE)
          };
        }
        return {
          data: Object.assign({}, DEFAULT_CARD_DATA),
          state: Object.assign({}, DEFAULT_CARD_STATE)
        };
      }

      function getActiveCardDataAndState() {
        if (cardSourceMode === 'algorithm') {
          const active = getActiveAlgorithmCard();
          if (active) {
            return {
              data: active.data && typeof active.data === 'object' ? active.data : {},
              state: active.state && typeof active.state === 'object' ? active.state : {}
            };
          }
        }
        const model = getCurrentModel();
        return getModelPayload(model ? model.versoPath : 'models/default');
      }

      function postToFrame(targetKey, msg, silentLog) {
        const frame = mountedFrames[targetKey];
        if (!frame || !frame.contentWindow) return false;
        try {
          frame.contentWindow.postMessage(msg, '*');
          if (!silentLog) {
            logBridgeEvent({
              dir: msg.action === 'response' ? 'RES' : 'OUT',
              channel: targetKey === 'settings' ? 'settings' : 'card',
              source: 'host -> ' + targetKey,
              action: msg.action,
              payload: msg.error ? { error: msg.error } : msg.payload
            });
          }
          return true;
        } catch (err) {
          logBridgeEvent({
            dir: 'ERR',
            channel: targetKey === 'settings' ? 'settings' : 'card',
            source: 'host -> ' + targetKey,
            action: msg.action,
            payload: { error: String(err) }
          });
          return false;
        }
      }

      function buildCardStatePayload(side) {
        const model = getCurrentModel();
        const active = getActiveCardDataAndState();
        return {
          cardId: currentCardId,
          subjectId: manifest ? manifest.deckSlug : 'dev-deck',
          subjectName: (manifest && manifest.metadata && manifest.metadata.name) || 'Dev Deck',
          side: side,
          hasBack: Boolean(model && model.mode === 'flip'),
          isFlipped: isFlipped,
          hasFlipped: hasFlipped,
          data: active.data,
          state: active.state
        };
      }

      function buildSettingsStatePayload() {
        const meta = (manifest && manifest.metadata) || {
          name: 'Dev Deck',
          description: '',
          version: '0.0.0'
        };
        return {
          subjectId: manifest ? manifest.deckSlug : 'dev-deck',
          subjectName: meta.name,
          description: meta.description || '',
          version: meta.version || '0.0.0',
          root: 'subjects/' + (manifest ? manifest.deckSlug : 'dev-deck'),
          isTestDeck: true,
          state: hostConfig.deckState || {}
        };
      }

      function pushCardStateToSide(side) {
        postToFrame(side, { action: 'state', payload: buildCardStatePayload(side) });
      }

      function applySharedThemeToWorkbench(css) {
        let styleEl = document.getElementById('${SHARED_STYLE_ELEMENT_ID}');
        if (!styleEl) {
          styleEl = document.createElement('style');
          styleEl.id = '${SHARED_STYLE_ELEMENT_ID}';
          document.head.insertBefore(styleEl, document.head.firstChild);
        }
        styleEl.textContent = css;
      }

      function pushStylesheetToServerAndFrames() {
        const payload = getStylesheetPayload();
        applySharedThemeToWorkbench(payload.css);

        fetch('/__quadsort_dev__/theme', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ css: payload.css })
        }).catch(() => {});

        ['front', 'back', 'settings'].forEach((key) => {
          if (mountedFrames[key]) {
            postToFrame(key, { action: 'stylesheet', payload: payload });
          }
        });
      }

      function toggleMuteState() {
        hostConfig.muted = !hostConfig.muted;
        persistConfig();
        syncMuteButtons();
        const payload = { muted: hostConfig.muted };
        ['front', 'back', 'settings'].forEach((key) => {
          if (mountedFrames[key]) {
            postToFrame(key, { action: 'volume', payload: payload });
          }
        });
        if (algoWorker) {
          logBridgeEvent({ dir: 'OUT', channel: 'worker', source: 'host -> worker', action: 'volume', payload: payload });
          algoWorker.postMessage({ action: 'volume', payload: payload });
        }
        showStageNotice(hostConfig.muted ? 'Host Audio: Muted' : 'Host Audio: Sound On');
      }

      function syncMuteButtons() {
        const label = hostConfig.muted ? 'Sound: Muted' : 'Sound: On';
        topMuteBtn.textContent = label;
        settingsMuteBtn.textContent = label;
        topMuteBtn.classList.toggle('wb-btn-muted-warn', hostConfig.muted);
        settingsMuteBtn.classList.toggle('wb-btn-muted-warn', hostConfig.muted);
      }

      function syncHapticsButton() {
        settingsHapticsBtn.textContent = hostConfig.hapticsEnabled ? 'Haptics: On' : 'Haptics: Off';
        settingsHapticsBtn.classList.toggle('wb-btn-active', hostConfig.hapticsEnabled);
      }

      function syncSqlModeControls() {
        const hasSqlite = Boolean(manifest && manifest.sqliteEngine);
        const sqliteBtn = sqlModeSwitch.querySelector('[data-sql-mode="sqlite"]');
        const mockBtn = sqlModeSwitch.querySelector('[data-sql-mode="mock"]');
        if (sqliteBtn) sqliteBtn.disabled = !hasSqlite;
        if (!hasSqlite && hostConfig.sqlMode === 'sqlite') {
          hostConfig.sqlMode = 'mock';
        }
        if (sqliteBtn) sqliteBtn.setAttribute('data-active', hostConfig.sqlMode === 'sqlite' ? 'true' : 'false');
        if (mockBtn) mockBtn.setAttribute('data-active', hostConfig.sqlMode === 'mock' ? 'true' : 'false');
        resetSqliteBtn.disabled = !hasSqlite;

        if (hasSqlite) {
          sqlBackendDesc.textContent =
            hostConfig.sqlMode === 'sqlite'
              ? 'Running real queries on temp copy of ' + manifest.databaseName + ' (' + manifest.sqliteEngine + ')'
              : 'Using Mock SQL Rules below (' + manifest.databaseName + ' available)';
        } else if (manifest && manifest.databaseName) {
          sqlBackendDesc.textContent = 'Found ' + manifest.databaseName + ' but Node SQLite driver unavailable (using Mock Rules)';
        } else {
          sqlBackendDesc.textContent = 'No .sqlite file found in project root (using Mock Rules)';
        }
      }

      function flipActiveCard(force) {
        const model = getCurrentModel();
        if (!model || model.mode !== 'flip') {
          return { ok: false, hasBack: false, isFlipped: false, hasFlipped: false, flipCount: 0 };
        }

        let nextFlipped = !isFlipped;
        if (typeof force === 'boolean') nextFlipped = force;
        else if (force === 'back') nextFlipped = true;
        else if (force === 'front') nextFlipped = false;

        if (nextFlipped !== isFlipped) {
          isFlipped = nextFlipped;
          hasFlipped = true;
          flipCount += 1;
        }

        const flipper = document.getElementById('interactiveCardFlipper');
        if (flipper) flipper.setAttribute('data-flipped', isFlipped ? 'true' : 'false');

        ['front', 'back'].forEach((side) => {
          if (mountedFrames[side]) {
            postToFrame(side, {
              action: 'flipped',
              payload: { isFlipped: isFlipped, hasFlipped: hasFlipped, flipCount: flipCount, side: side }
            });
          }
        });

        return { ok: true, hasBack: true, isFlipped: isFlipped, hasFlipped: hasFlipped, flipCount: flipCount };
      }

      function simulateCardSort(rating, direction, extraEndState) {
        const dir = direction || RATING_TO_DIRECTION[rating] || 'right';
        const resolvedRating = rating || DIRECTION_TO_RATING[dir] || 3;
        const info = RATING_LABELS[resolvedRating] || RATING_LABELS[3];
        const model = getCurrentModel();
        const hasBack = Boolean(model && model.mode === 'flip');

        if (extraEndState && typeof extraEndState === 'object') {
          cardEndState = Object.assign({}, cardEndState, extraEndState);
        }

        const activeAlgoCard = cardSourceMode === 'algorithm' ? getActiveAlgorithmCard() : null;
        if (activeAlgoCard && algoWorker) {
          const reviewedCard = Object.assign({}, activeAlgoCard, {
            endState: Object.assign({}, activeAlgoCard.endState || {}, cardEndState)
          });
          void requestAlgorithmWorker('review', {
            card: reviewedCard,
            rating: resolvedRating,
            flipped: hasFlipped,
            isFlipped: isFlipped,
            flipCount: flipCount,
            hasBack: hasBack
          }).then(() => {
            showStageNotice('Reviewed ' + resolvedRating + ' (' + info.label + ') via algorithm');
          }).catch((err) => {
            setAlgoError(err instanceof Error ? err.message : String(err));
          });
        } else {
          logBridgeEvent({
            dir: 'OUT',
            channel: 'card',
            source: 'sim-review',
            action: 'review (mock)',
            payload: {
              cardId: currentCardId,
              rating: resolvedRating,
              direction: dir,
              flipped: hasFlipped,
              isFlipped: isFlipped,
              flipCount: flipCount,
              hasBack: hasBack,
              endState: cardEndState,
              summary: cardSummary || undefined
            }
          });
          showStageNotice('Rated ' + resolvedRating + ' (' + info.label + ' · ' + dir + ')');
        }

        const dragLayer = document.getElementById('interactiveCardDragLayer');
        const finishTransition = () => {
          if (cardSourceMode === 'algorithm' && algoWorker) {
            if (algoQueueIndex + 1 < algoQueue.length) {
              algoQueueIndex += 1;
              const nextCard = getActiveAlgorithmCard();
              currentCardId = (nextCard && nextCard.id) ? String(nextCard.id) : ('algo-card-' + (++cardIdCounter));
              isFlipped = false;
              hasFlipped = false;
              flipCount = 0;
              cardEndState = {};
              cardSummary = '';
              renderAlgorithmBar();
              renderCardStage();
            } else {
              void fetchAlgorithmQueue(false);
            }
            return;
          }

          cardIdCounter += 1;
          currentCardId = 'dev-card-' + cardIdCounter;
          isFlipped = false;
          hasFlipped = false;
          flipCount = 0;
          cardEndState = {};
          cardSummary = '';

          const flipper = document.getElementById('interactiveCardFlipper');
          if (flipper) flipper.setAttribute('data-flipped', 'false');

          if (dragLayer) {
            dragLayer.style.transition = 'none';
            dragLayer.style.transform = 'translate3d(0, 12px, 0) scale(0.97)';
            dragLayer.style.opacity = '0';
            void dragLayer.offsetWidth;
            dragLayer.style.transition = '';
            dragLayer.style.transform = '';
            dragLayer.style.opacity = '1';
          }

          if (mountedFrames.front) pushCardStateToSide('front');
          if (mountedFrames.back) pushCardStateToSide('back');
        };

        if (dragLayer) {
          const fly = {
            left: 'translate3d(-380px, 24px, 0) rotate(-14deg)',
            right: 'translate3d(380px, 24px, 0) rotate(14deg)',
            up: 'translate3d(0, -320px, 0) scale(0.95)',
            down: 'translate3d(0, 320px, 0) scale(0.95)'
          };
          dragLayer.classList.remove('is-dragging');
          dragLayer.style.transform = fly[dir] || fly.right;
          dragLayer.style.opacity = '0';
          setTimeout(finishTransition, 260);
        } else {
          finishTransition();
        }
      }

      function respondToIframe(targetKey, requestId, payload, errorMsg) {
        const send = () => {
          const msg = errorMsg
            ? { action: 'response', requestId: requestId, error: errorMsg }
            : { action: 'response', requestId: requestId, payload: payload };
          postToFrame(targetKey, msg);
        };
        const delay = Number(hostConfig.rpcLatencyMs) || 0;
        if (delay > 0) setTimeout(send, delay);
        else send();
      }

      // Pointer drag-out handling
      function beginCardDrag(startX, startY, sourceKey, pointerId) {
        const dragLayer = document.getElementById('interactiveCardDragLayer');
        if (!dragLayer) return;
        dragLayer.classList.add('is-dragging');
        dragSession = {
          startX: startX,
          startY: startY,
          dx: 0,
          dy: 0,
          sourceKey: sourceKey,
          pointerId: pointerId
        };
        if (sourceKey === 'front' || sourceKey === 'back') {
          postToFrame(sourceKey, {
            action: 'dragTrack',
            payload: { active: true, cardId: currentCardId, pointerId: pointerId }
          }, true);
        }
      }

      function updateCardDragVisual(dx, dy) {
        const dragLayer = document.getElementById('interactiveCardDragLayer');
        const overlay = document.getElementById('interactiveDragOverlay');
        if (!dragLayer || !dragSession) return;
        dragSession.dx = dx;
        dragSession.dy = dy;
        const rot = Math.max(-16, Math.min(16, dx * 0.045));
        dragLayer.style.transform = 'translate3d(' + dx + 'px, ' + dy + 'px, 0) rotate(' + rot + 'deg)';

        if (overlay) {
          const dist = Math.hypot(dx, dy);
          if (dist > 36) {
            const dir = Math.abs(dx) >= Math.abs(dy)
              ? (dx < 0 ? 'left' : 'right')
              : (dy < 0 ? 'up' : 'down');
            const rating = DIRECTION_TO_RATING[dir];
            const info = RATING_LABELS[rating];
            overlay.textContent = info.label + ' (' + rating + ')';
            overlay.style.background = info.color;
            overlay.style.color = info.text;
            overlay.style.opacity = String(Math.min(1, (dist - 30) / 80));
          } else {
            overlay.style.opacity = '0';
          }
        }
      }

      function finishCardDrag(cancelled) {
        if (!dragSession) return;
        const session = dragSession;
        dragSession = null;

        const dragLayer = document.getElementById('interactiveCardDragLayer');
        const overlay = document.getElementById('interactiveDragOverlay');
        if (overlay) overlay.style.opacity = '0';

        if (session.sourceKey === 'front' || session.sourceKey === 'back') {
          postToFrame(session.sourceKey, {
            action: 'dragTrack',
            payload: { active: false, cardId: currentCardId }
          }, true);
        }

        const dist = Math.hypot(session.dx, session.dy);
        if (!cancelled && dist > 95) {
          const dir = Math.abs(session.dx) >= Math.abs(session.dy)
            ? (session.dx < 0 ? 'left' : 'right')
            : (session.dy < 0 ? 'up' : 'down');
          simulateCardSort(DIRECTION_TO_RATING[dir], dir);
        } else if (dragLayer) {
          dragLayer.classList.remove('is-dragging');
          dragLayer.style.transform = '';
        }
      }

      // Card Viewport Resizing (smooth, zero iframe reload)
      function clampCardWidth(w) {
        return Math.max(220, Math.min(1100, Math.round(Number(w) || 390)));
      }

      function clampCardHeight(h) {
        return Math.max(220, Math.min(1100, Math.round(Number(h) || 620)));
      }

      function syncCardSizeControls() {
        const w = clampCardWidth(hostConfig.cardWidth);
        const h = clampCardHeight(hostConfig.cardHeight);
        hostConfig.cardWidth = w;
        hostConfig.cardHeight = h;

        if (stageWidthInput) stageWidthInput.value = String(w);
        if (stageHeightInput) stageHeightInput.value = String(h);
        if (cardWidthInput) cardWidthInput.value = String(w);
        if (cardHeightInput) cardHeightInput.value = String(h);

        const dimKey = w + 'x' + h;
        const hasPreset = Array.from(viewportPresetSelect.options).some((opt) => opt.value === dimKey);
        viewportPresetSelect.value = hasPreset ? dimKey : 'custom';
        customViewportRow.style.display = hasPreset ? 'none' : 'grid';
      }

      function applyCardDimensionsToStage(w, h, shouldPersist) {
        const nextW = clampCardWidth(w);
        const nextH = clampCardHeight(h);
        hostConfig.cardWidth = nextW;
        hostConfig.cardHeight = nextH;

        document.querySelectorAll('[data-card-viewport="true"]').forEach((el) => {
          el.style.width = nextW + 'px';
          el.style.height = nextH + 'px';
        });
        document.querySelectorAll('.wb-resize-readout').forEach((el) => {
          el.textContent = nextW + ' × ' + nextH + ' px';
        });

        syncCardSizeControls();
        if (shouldPersist) persistConfig();
      }

      function beginCardResize(ev, edge, containerEl, symmetricHorizontal) {
        if (ev.button !== 0 && ev.pointerType === 'mouse') return;
        ev.preventDefault();
        ev.stopPropagation();

        const handleEl = ev.currentTarget;
        if (handleEl && handleEl.setAttribute) {
          handleEl.setAttribute('data-active-handle', 'true');
        }
        containerEl.classList.add('is-resizing');
        document.body.classList.add('is-resizing-card');
        document.body.style.cursor =
          edge === 'se' ? 'nwse-resize' : (edge === 's' ? 'ns-resize' : 'ew-resize');

        resizeSession = {
          edge: edge,
          startX: ev.clientX,
          startY: ev.clientY,
          startW: hostConfig.cardWidth,
          startH: hostConfig.cardHeight,
          symmetricHorizontal: Boolean(symmetricHorizontal),
          containerEl: containerEl,
          handleEl: handleEl
        };
      }

      function finishCardResize() {
        if (!resizeSession) return;
        const session = resizeSession;
        resizeSession = null;

        if (session.containerEl) session.containerEl.classList.remove('is-resizing');
        if (session.handleEl && session.handleEl.removeAttribute) {
          session.handleEl.removeAttribute('data-active-handle');
        }
        document.body.classList.remove('is-resizing-card');
        document.body.style.cursor = '';
        persistConfig();
      }

      function wrapWithResizeHandles(viewportEl, symmetricHorizontal) {
        const wrapper = document.createElement('div');
        wrapper.className = 'wb-resizable-card';
        wrapper.appendChild(viewportEl);

        const readout = document.createElement('div');
        readout.className = 'wb-resize-readout';
        readout.textContent = hostConfig.cardWidth + ' × ' + hostConfig.cardHeight + ' px';
        wrapper.appendChild(readout);

        const handles = [
          { edge: 'e', cls: 'wb-resize-handle wb-resize-e', title: 'Drag to resize width (double-click to reset)' },
          { edge: 'w', cls: 'wb-resize-handle wb-resize-w', title: 'Drag to resize width (double-click to reset)' },
          { edge: 's', cls: 'wb-resize-handle wb-resize-s', title: 'Drag to resize height (double-click to reset)' },
          { edge: 'se', cls: 'wb-resize-handle wb-resize-se', title: 'Drag to resize width & height (double-click to reset)' }
        ];

        handles.forEach((h) => {
          const el = document.createElement('div');
          el.className = h.cls;
          el.title = h.title;
          el.addEventListener('pointerdown', (ev) => beginCardResize(ev, h.edge, wrapper, symmetricHorizontal));
          el.addEventListener('dblclick', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            applyCardDimensionsToStage(390, 620, true);
            showStageNotice('Reset card size to 390 × 620');
          });
          wrapper.appendChild(el);
        });

        return wrapper;
      }

      window.addEventListener('pointermove', (ev) => {
        if (resizeSession) {
          const dx = ev.clientX - resizeSession.startX;
          const dy = ev.clientY - resizeSession.startY;
          const xMult = resizeSession.symmetricHorizontal ? 2 : 1;
          let nextW = resizeSession.startW;
          let nextH = resizeSession.startH;

          if (resizeSession.edge === 'e' || resizeSession.edge === 'se') {
            nextW = resizeSession.startW + dx * xMult;
          } else if (resizeSession.edge === 'w') {
            nextW = resizeSession.startW - dx * xMult;
          }
          if (resizeSession.edge === 's' || resizeSession.edge === 'se') {
            nextH = resizeSession.startH + dy;
          }
          applyCardDimensionsToStage(nextW, nextH, false);
          return;
        }
        if (!dragSession) return;
        updateCardDragVisual(ev.clientX - dragSession.startX, ev.clientY - dragSession.startY);
      });
      window.addEventListener('pointerup', () => {
        if (resizeSession) finishCardResize();
        finishCardDrag(false);
      });
      window.addEventListener('pointercancel', () => {
        if (resizeSession) finishCardResize();
        finishCardDrag(true);
      });

      function pushInitialContextToFrame(frameKey) {
        if (frameKey === 'settings') {
          postToFrame('settings', { action: 'state', payload: buildSettingsStatePayload() });
        } else {
          pushCardStateToSide(frameKey);
        }
        postToFrame(frameKey, { action: 'volume', payload: { muted: hostConfig.muted } }, true);
        postToFrame(frameKey, { action: 'stylesheet', payload: getStylesheetPayload() }, true);
      }

      // Global iframe bridge message handler
      window.addEventListener('message', (event) => {
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;

        let sourceKey = null;
        if (mountedFrames.front && event.source === mountedFrames.front.contentWindow) sourceKey = 'front';
        else if (mountedFrames.back && event.source === mountedFrames.back.contentWindow) sourceKey = 'back';
        else if (mountedFrames.settings && event.source === mountedFrames.settings.contentWindow) sourceKey = 'settings';
        if (!sourceKey) return;

        const action = typeof msg.action === 'string' ? msg.action : (typeof msg.event === 'string' ? msg.event : '');
        if (!action) return;
        const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
        const requestId = typeof msg.requestId === 'string' ? msg.requestId : null;
        const channel = sourceKey === 'settings' ? 'settings' : 'card';

        // Zero-race handshake when React/Vue/Svelte mounts createCardBridge/createSettingsBridge
        if (action === 'bridgeReady') {
          pushInitialContextToFrame(sourceKey);
          return;
        }

        if (action !== 'dragMove') {
          logBridgeEvent({ dir: 'IN', channel: channel, source: sourceKey, action: action, payload: payload });
        }

        if (action === 'haptic' || action === 'haptics' || action === 'vibrate') {
          if (hostConfig.hapticsEnabled) {
            const label = payload.style || payload.notificationType || payload.type || 'light';
            showStageNotice('Haptic: ' + label);
          }
          if (requestId) respondToIframe(sourceKey, requestId, { ok: true, enabled: hostConfig.hapticsEnabled });
          return;
        }

        if (action === 'volume' || action === 'getVolume') {
          if (requestId) respondToIframe(sourceKey, requestId, { muted: hostConfig.muted });
          return;
        }

        if (action === 'stylesheet' || action === 'getStylesheet') {
          if (requestId) respondToIframe(sourceKey, requestId, getStylesheetPayload());
          return;
        }

        // Settings-specific actions
        if (sourceKey === 'settings') {
          if (action === 'getState') {
            if (requestId) respondToIframe('settings', requestId, { state: hostConfig.deckState });
            return;
          }
          if (action === 'updateState' || action === 'setState') {
            hostConfig.deckState = payload.state && typeof payload.state === 'object' ? payload.state : {};
            persistConfig();
            syncDeckStateEditor();
            pushStateToAlgorithmWorker();
            if (requestId) respondToIframe('settings', requestId, { ok: true, state: hostConfig.deckState });
            postToFrame('settings', { action: 'state', payload: buildSettingsStatePayload() });
            return;
          }
          if (action === 'patchState') {
            const patch = payload.patch && typeof payload.patch === 'object' ? payload.patch : {};
            hostConfig.deckState = Object.assign({}, hostConfig.deckState, patch);
            persistConfig();
            syncDeckStateEditor();
            pushStateToAlgorithmWorker();
            if (requestId) respondToIframe('settings', requestId, { ok: true, state: hostConfig.deckState });
            postToFrame('settings', { action: 'state', payload: buildSettingsStatePayload() });
            return;
          }
          if (action === 'refreshQueue') {
            showStageNotice('Dashboard requested refreshQueue()');
            if (manifest && manifest.algorithmUrl) void fetchAlgorithmQueue(false);
            if (requestId) respondToIframe('settings', requestId, { ok: true });
            return;
          }
          if (action === 'sql') {
            void executeSql(payload.sql, payload.params || [], payload.method || 'all')
              .then((rows) => {
                if (requestId) respondToIframe('settings', requestId, rows);
              })
              .catch((err) => {
                const errMsg = err instanceof Error ? err.message : String(err);
                logBridgeEvent({ dir: 'ERR', channel: 'settings', source: 'sql', action: 'sql', payload: { error: errMsg, sql: payload.sql } });
                if (requestId) respondToIframe('settings', requestId, null, errMsg);
              });
            return;
          }
          if (requestId) respondToIframe('settings', requestId, null, 'Unsupported dev settings action: ' + action);
          return;
        }

        // Card-specific actions
        if (action === 'getState') {
          if (requestId) respondToIframe(sourceKey, requestId, buildCardStatePayload(sourceKey));
          return;
        }

        if (action === 'flip' || action === 'card:flip') {
          let force;
          if (typeof payload.flipped === 'boolean') force = payload.flipped;
          else if (payload.toSide === 'front' || payload.toSide === 'back') force = payload.toSide;
          const result = flipActiveCard(force);
          if (requestId) respondToIframe(sourceKey, requestId, result);
          return;
        }

        if (action === 'dragStart' || action === 'drag:start') {
          const frameEl = mountedFrames[sourceKey];
          const rect = frameEl ? frameEl.getBoundingClientRect() : { left: 0, top: 0 };
          const rawX = typeof payload.x === 'number' ? payload.x : 0;
          const rawY = typeof payload.y === 'number' ? payload.y : 0;
          const hostX = payload.coordinateSpace === 'host' ? rawX : rect.left + rawX;
          const hostY = payload.coordinateSpace === 'host' ? rawY : rect.top + rawY;
          beginCardDrag(hostX, hostY, sourceKey, typeof payload.pointerId === 'number' ? payload.pointerId : null);
          if (requestId) respondToIframe(sourceKey, requestId, { ok: true });
          return;
        }

        if (action === 'dragMove') {
          if (dragSession && typeof payload.dx === 'number' && typeof payload.dy === 'number') {
            updateCardDragVisual(payload.dx, payload.dy);
          }
          return;
        }

        if (action === 'dragEnd') {
          finishCardDrag(Boolean(payload.cancelled));
          return;
        }

        if (action === 'updateState') {
          if (payload.endState && typeof payload.endState === 'object') {
            cardEndState = Object.assign({}, cardEndState, payload.endState);
          }
          if (typeof payload.summary === 'string') cardSummary = payload.summary;
          if (requestId) respondToIframe(sourceKey, requestId, { ok: true });
          return;
        }

        if (action === 'sort') {
          const dir = typeof payload.direction === 'string' ? payload.direction : undefined;
          const rating = typeof payload.rating === 'number' ? payload.rating : (dir ? DIRECTION_TO_RATING[dir] : 3);
          simulateCardSort(rating, dir);
          if (requestId) respondToIframe(sourceKey, requestId, { ok: true, rating: rating });
          return;
        }

        if (action === 'review') {
          const dir = typeof payload.direction === 'string' ? payload.direction : undefined;
          const rating = typeof payload.rating === 'number' ? payload.rating : (dir ? DIRECTION_TO_RATING[dir] : 3);
          if (payload.autoSwipe) simulateCardSort(rating, dir, payload.endState);
          else showStageNotice('Review received: rating ' + rating);
          if (requestId) respondToIframe(sourceKey, requestId, { ok: true, rating: rating });
          return;
        }

        if (requestId) respondToIframe(sourceKey, requestId, { ok: true });
      });

      function createSandboxedIframe(src, className, frameKey) {
        const iframe = document.createElement('iframe');
        iframe.className = className;
        iframe.setAttribute('sandbox', 'allow-scripts allow-forms allow-same-origin');
        iframe.src = src;
        // Register early so bridgeReady messages fired before window.onload are accepted immediately
        mountedFrames[frameKey] = iframe;
        iframe.addEventListener('load', () => {
          mountedFrames[frameKey] = iframe;
          pushInitialContextToFrame(frameKey);
        });
        return iframe;
      }

      function renderCardStage() {
        mountedFrames.front = null;
        mountedFrames.back = null;
        cardStageContent.innerHTML = '';

        renderAlgorithmBar();

        if (cardSourceMode === 'algorithm' && algoQueue.length === 0) {
          cardRatingBar.style.display = 'none';
          viewModeSwitch.style.display = 'none';
          flipCardBtn.disabled = true;
          modelModeText.textContent = '';
          cardStageContent.innerHTML =
            '<div class="wb-empty">' +
              '<h3>' + (algoLoading ? 'Fetching queue from algorithm…' : 'Algorithm queue is empty') + '</h3>' +
              '<p>' + (algoLoading
                ? 'Running your deck&#39;s <code>algorithm</code> worker and querying the database.'
                : 'Your algorithm returned 0 cards for <code>queue({ limit })</code>. Click <strong>Fetch Queue</strong>, check the <strong>Bridge Console</strong> for errors, or switch to <strong>Test Data</strong> to inspect templates directly.') +
              '</p>' +
            '</div>';
          return;
        }

        const model = getCurrentModel();
        if (!model) {
          cardRatingBar.style.display = 'none';
          viewModeSwitch.style.display = 'none';
          flipCardBtn.disabled = true;
          modelModeText.textContent = '';
          const activeCard = cardSourceMode === 'algorithm' ? getActiveAlgorithmCard() : null;
          cardStageContent.innerHTML =
            '<div class="wb-empty">' +
              '<h3>' + (activeCard ? 'Model not found: ' + escapeHtml(activeCard.versoPath || '(empty)') : 'No card models found') + '</h3>' +
              '<p>Add a card template under <code>src/models/&lt;model&gt;/front.html</code> (or <code>app.html</code> / <code>index.html</code>) matching <code>card.versoPath</code>.</p>' +
            '</div>';
          return;
        }

        const isFlipModel = model.mode === 'flip' && Boolean(model.backUrl);
        modelModeText.textContent = model.versoPath + ' · ' + (isFlipModel ? '2-sided' : '1-sided');
        viewModeSwitch.style.display = isFlipModel ? 'inline-flex' : 'none';
        flipCardBtn.disabled = !isFlipModel || cardViewMode === 'split';
        cardRatingBar.style.display = 'flex';
        ratingBarLabel.textContent = cardSourceMode === 'algorithm' ? 'Review via algorithm:' : 'Simulate swipe:';

        syncCardPayloadEditor();

        const w = hostConfig.cardWidth;
        const h = hostConfig.cardHeight;

        if (isFlipModel && cardViewMode === 'split') {
          const row = document.createElement('div');
          row.className = 'wb-side-by-side';

          const frontCol = document.createElement('div');
          frontCol.className = 'wb-face-column';
          frontCol.innerHTML = '<div class="wb-face-caption"><span>Front Face</span><span class="wb-meta-line">' + escapeHtml(model.frontSource) + '</span></div>';
          const frontFrameWrap = document.createElement('div');
          frontFrameWrap.className = 'wb-face-frame-static';
          frontFrameWrap.setAttribute('data-card-viewport', 'true');
          frontFrameWrap.style.width = w + 'px';
          frontFrameWrap.style.height = h + 'px';
          frontFrameWrap.appendChild(createSandboxedIframe(model.frontUrl, 'wb-card-iframe', 'front'));
          frontCol.appendChild(wrapWithResizeHandles(frontFrameWrap, false));

          const backCol = document.createElement('div');
          backCol.className = 'wb-face-column';
          backCol.innerHTML = '<div class="wb-face-caption"><span>Back Face</span><span class="wb-meta-line">' + escapeHtml(model.backSource || '') + '</span></div>';
          const backFrameWrap = document.createElement('div');
          backFrameWrap.className = 'wb-face-frame-static';
          backFrameWrap.setAttribute('data-card-viewport', 'true');
          backFrameWrap.style.width = w + 'px';
          backFrameWrap.style.height = h + 'px';
          backFrameWrap.appendChild(createSandboxedIframe(model.backUrl, 'wb-card-iframe', 'back'));
          backCol.appendChild(wrapWithResizeHandles(backFrameWrap, false));

          row.appendChild(frontCol);
          row.appendChild(backCol);
          cardStageContent.appendChild(row);
          return;
        }

        const perspective = document.createElement('div');
        perspective.className = 'wb-card-perspective';
        perspective.setAttribute('data-card-viewport', 'true');
        perspective.style.width = w + 'px';
        perspective.style.height = h + 'px';

        const dragLayer = document.createElement('div');
        dragLayer.id = 'interactiveCardDragLayer';
        dragLayer.className = 'wb-card-drag-layer';
        dragLayer.style.width = '100%';
        dragLayer.style.height = '100%';

        const overlay = document.createElement('div');
        overlay.id = 'interactiveDragOverlay';
        overlay.className = 'wb-drag-overlay';
        dragLayer.appendChild(overlay);

        const flipper = document.createElement('div');
        flipper.id = 'interactiveCardFlipper';
        flipper.className = 'wb-card-flipper';
        flipper.setAttribute('data-flipped', isFlipped ? 'true' : 'false');

        const createFaceEl = (side, url) => {
          const face = document.createElement('div');
          face.className = 'wb-card-face' + (side === 'back' ? ' wb-card-face-back' : '');

          const grip = document.createElement('div');
          grip.className = 'wb-card-grip';
          grip.title = 'Drag to swipe card out';
          grip.addEventListener('pointerdown', (ev) => {
            if (ev.button !== 0 && ev.pointerType === 'mouse') return;
            ev.preventDefault();
            beginCardDrag(ev.clientX, ev.clientY, 'grip', ev.pointerId);
          });
          face.appendChild(grip);
          face.appendChild(createSandboxedIframe(url, 'wb-card-iframe', side));
          return face;
        };

        flipper.appendChild(createFaceEl('front', model.frontUrl));
        if (isFlipModel && model.backUrl) {
          flipper.appendChild(createFaceEl('back', model.backUrl));
        }

        dragLayer.appendChild(flipper);
        perspective.appendChild(dragLayer);
        cardStageContent.appendChild(wrapWithResizeHandles(perspective, true));
      }

      function renderDashboardView() {
        mountedFrames.settings = null;
        dashboardContainer.innerHTML = '';

        if (!manifest || !manifest.settings) {
          dashboardSourceText.textContent = 'No settings/ entry detected';
          pushDashboardStateBtn.disabled = true;
          reloadDashboardBtn.disabled = true;
          dashboardContainer.innerHTML =
            '<div class="wb-empty">' +
              '<h3>No deck dashboard found</h3>' +
              '<p>Create <code>src/settings/index.html</code> (or <code>settings/index.html</code>) using <code>createSettingsBridge()</code> to debug your deck dashboard here.</p>' +
            '</div>';
          return;
        }

        dashboardSourceText.textContent = manifest.settings.source;
        pushDashboardStateBtn.disabled = false;
        reloadDashboardBtn.disabled = false;
        syncDeckStateKeysSummary();
        dashboardContainer.appendChild(
          createSandboxedIframe(manifest.settings.url, 'wb-dashboard-iframe', 'settings')
        );
      }

      function syncDeckStateKeysSummary() {
        const keys = Object.keys(hostConfig.deckState || {});
        dashboardStateKeysText.textContent = keys.length + ' state key' + (keys.length === 1 ? '' : 's');
      }

      function syncCardPayloadEditor() {
        const model = getCurrentModel();
        const active = getActiveCardDataAndState();
        payloadModelLabel.textContent = (model ? model.versoPath : '') + (cardSourceMode === 'algorithm' ? ' (live algorithm card)' : ' (test data)');
        quickCardDataInput.value = JSON.stringify(active.data, null, 2);
        quickCardStateInput.value = JSON.stringify(active.state, null, 2);
        cardPayloadError.textContent = '';
      }

      function syncDeckStateEditor() {
        deckStateInput.value = JSON.stringify(hostConfig.deckState || {}, null, 2);
        deckStateError.textContent = '';
        syncDeckStateKeysSummary();
      }

      function syncCardSourceControls() {
        const hasAlgo = Boolean(manifest && manifest.algorithmUrl);
        const algoBtn = cardSourceSwitch.querySelector('[data-source-mode="algorithm"]');
        const mockBtn = cardSourceSwitch.querySelector('[data-source-mode="mock"]');
        if (algoBtn) algoBtn.disabled = !hasAlgo;
        if (!hasAlgo) cardSourceMode = 'mock';
        if (algoBtn) algoBtn.setAttribute('data-active', cardSourceMode === 'algorithm' ? 'true' : 'false');
        if (mockBtn) mockBtn.setAttribute('data-active', cardSourceMode === 'mock' ? 'true' : 'false');
        modelSelect.style.display = cardSourceMode === 'mock' ? '' : 'none';
        setAlgoError(algoError);
      }

      function renderThemeControls() {
        presetRow.innerHTML = '';
        PRESETS.forEach((preset) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'wb-preset-btn';
          btn.setAttribute('data-active', hostConfig.theme.presetId === preset.id ? 'true' : 'false');
          btn.innerHTML =
            '<div class="wb-preset-swatches">' +
              '<span class="wb-preset-swatch" style="background:' + preset.tokens.bg + '"></span>' +
              '<span class="wb-preset-swatch" style="background:' + preset.tokens.surface + '"></span>' +
              '<span class="wb-preset-swatch" style="background:' + preset.tokens.accent + '"></span>' +
              '<span class="wb-preset-swatch" style="background:' + preset.tokens.success + '"></span>' +
            '</div>' +
            '<span class="wb-preset-label">' + escapeHtml(preset.label) + '</span>';
          btn.addEventListener('click', () => {
            hostConfig.theme.presetId = preset.id;
            hostConfig.theme.tokens = Object.assign({}, preset.tokens);
            persistConfig();
            renderThemeControls();
            pushStylesheetToServerAndFrames();
          });
          presetRow.appendChild(btn);
        });

        tokenGrid.innerHTML = '';
        TOKEN_FIELDS.forEach((field) => {
          const row = document.createElement('div');
          row.className = 'wb-token-row';

          const label = document.createElement('span');
          label.className = 'wb-token-name';
          label.textContent = field.label;

          const pair = document.createElement('div');
          pair.className = 'wb-color-pair';

          const colorInput = document.createElement('input');
          colorInput.type = 'color';
          colorInput.className = 'wb-color-swatch';
          colorInput.value = normalizeHex6(hostConfig.theme.tokens[field.key]);

          const hexInput = document.createElement('input');
          hexInput.type = 'text';
          hexInput.className = 'wb-color-hex';
          hexInput.value = hostConfig.theme.tokens[field.key];

          const applyColor = (val) => {
            const clean = val.trim();
            if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(clean)) return;
            hostConfig.theme.tokens[field.key] = clean.toUpperCase();
            hostConfig.theme.presetId = 'custom';
            colorInput.value = normalizeHex6(clean);
            hexInput.value = clean.toUpperCase();
            persistConfig();
            presetRow.querySelectorAll('.wb-preset-btn').forEach((el) => el.setAttribute('data-active', 'false'));
            pushStylesheetToServerAndFrames();
          };

          colorInput.addEventListener('input', () => applyColor(colorInput.value));
          hexInput.addEventListener('change', () => applyColor(hexInput.value));

          pair.appendChild(colorInput);
          pair.appendChild(hexInput);
          row.appendChild(label);
          row.appendChild(pair);
          tokenGrid.appendChild(row);
        });

        const radPx = parseInt(String(hostConfig.theme.tokens.radius || '16'), 10) || 16;
        radiusRange.value = String(radPx);
        radiusValueText.textContent = radPx + 'px';
        customCssInput.value = hostConfig.theme.customCss || '';
      }

      function normalizeHex6(hex) {
        const clean = String(hex || '#000000').replace('#', '');
        if (clean.length === 3) return '#' + clean.split('').map((c) => c + c).join('');
        return '#' + clean.slice(0, 6).padEnd(6, '0');
      }

      function syncSettingsTabInputs() {
        syncMuteButtons();
        syncHapticsButton();
        syncSqlModeControls();
        renderThemeControls();
        syncDeckStateEditor();
        sqlRulesInput.value = JSON.stringify(hostConfig.sqlRules || DEFAULT_SQL_RULES, null, 2);
        queueLimitInput.value = String(hostConfig.queueLimit || 5);
        queueLimitText.textContent = String(hostConfig.queueLimit || 5);
        latencyInput.value = String(hostConfig.rpcLatencyMs || 0);
        latencyValueText.textContent = (hostConfig.rpcLatencyMs || 0) + 'ms';
        syncCardSizeControls();
      }

      function switchTab(nextTab) {
        activeTab = nextTab;
        document.querySelectorAll('.wb-tab').forEach((btn) => {
          btn.setAttribute('aria-selected', btn.getAttribute('data-tab') === nextTab ? 'true' : 'false');
        });
        document.getElementById('tabPanelCards').setAttribute('data-active', nextTab === 'cards' ? 'true' : 'false');
        document.getElementById('tabPanelDashboard').setAttribute('data-active', nextTab === 'dashboard' ? 'true' : 'false');
        document.getElementById('tabPanelSettings').setAttribute('data-active', nextTab === 'settings' ? 'true' : 'false');
        bridgeConsole.setAttribute('data-hidden', nextTab === 'settings' ? 'true' : 'false');

        if (nextTab === 'dashboard' && !mountedFrames.settings) {
          renderDashboardView();
        }
      }

      function renderModelSelector() {
        modelSelect.innerHTML = '';
        if (!manifest || manifest.models.length === 0) {
          const opt = document.createElement('option');
          opt.value = '';
          opt.textContent = 'No models discovered';
          modelSelect.appendChild(opt);
          modelSelect.disabled = true;
          return;
        }
        modelSelect.disabled = false;
        manifest.models.forEach((m) => {
          const opt = document.createElement('option');
          opt.value = m.versoPath;
          opt.textContent = m.name + (m.mode === 'flip' ? ' (2-sided)' : ' (1-sided)');
          modelSelect.appendChild(opt);
        });
        if (!selectedModelPath || !manifest.models.some((m) => m.versoPath === selectedModelPath)) {
          selectedModelPath = manifest.models[0].versoPath;
        }
        modelSelect.value = selectedModelPath;
      }

      async function loadManifest(isRefresh) {
        const res = await fetch('/__quadsort_dev__/manifest');
        manifest = await res.json();

        const metaName = (manifest.metadata && manifest.metadata.name) || manifest.deckSlug;
        const metaVer = (manifest.metadata && manifest.metadata.version) ? 'v' + manifest.metadata.version : 'draft';
        const extras = [];
        if (manifest.hasAlgorithm) extras.push('algorithm');
        if (manifest.databaseName) extras.push(manifest.databaseName);
        if (manifest.mediaFiles.length) extras.push(manifest.mediaFiles.length + ' media');
        deckMetaText.textContent = metaName + ' · ' + metaVer + (extras.length ? ' · ' + extras.join(' · ') : '');
        tabCardsCount.textContent = manifest.models.length ? String(manifest.models.length) : '';

        if (!isRefresh) {
          storageKey = 'quadsort_dev_state_' + manifest.deckSlug;
          hydrateConfig((manifest.metadata && manifest.metadata.baseState) || {});
          cardSourceMode = manifest.algorithmUrl ? 'algorithm' : 'mock';
          syncSettingsTabInputs();
          pushStylesheetToServerAndFrames();
        } else {
          syncSqlModeControls();
        }

        renderModelSelector();
        syncCardSourceControls();

        if (!isRefresh && cardSourceMode === 'algorithm' && manifest.algorithmUrl) {
          startAlgorithmWorker();
          await fetchAlgorithmQueue(false);
        } else if (!isRefresh || activeTab === 'cards') {
          renderCardStage();
        }

        if (activeTab === 'dashboard' || (isRefresh && mountedFrames.settings)) {
          renderDashboardView();
        }
      }

      // Wire UI listeners
      document.querySelectorAll('.wb-tab').forEach((btn) => {
        btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
      });

      topMuteBtn.addEventListener('click', toggleMuteState);
      settingsMuteBtn.addEventListener('click', toggleMuteState);

      topReloadBtn.addEventListener('click', () => {
        if (activeTab === 'dashboard') renderDashboardView();
        else if (cardSourceMode === 'algorithm') void fetchAlgorithmQueue(true);
        else renderCardStage();
      });

      cardSourceSwitch.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.getAttribute('data-source-mode');
          if (mode === 'algorithm' && (!manifest || !manifest.algorithmUrl)) return;
          cardSourceMode = mode;
          syncCardSourceControls();
          if (mode === 'algorithm') {
            if (!algoWorker) startAlgorithmWorker();
            if (algoQueue.length === 0) void fetchAlgorithmQueue(false);
            else renderCardStage();
          } else {
            setAlgoError(null);
            renderCardStage();
          }
        });
      });

      switchToTestDataBtn.addEventListener('click', () => {
        cardSourceMode = 'mock';
        syncCardSourceControls();
        renderCardStage();
      });

      modelSelect.addEventListener('change', () => {
        selectedModelPath = modelSelect.value;
        isFlipped = false;
        hasFlipped = false;
        flipCount = 0;
        renderCardStage();
      });

      queueCardSelect.addEventListener('change', () => {
        algoQueueIndex = Math.max(0, Number(queueCardSelect.value) || 0);
        const card = getActiveAlgorithmCard();
        currentCardId = (card && card.id) ? String(card.id) : ('algo-card-' + (++cardIdCounter));
        isFlipped = false;
        hasFlipped = false;
        flipCount = 0;
        cardEndState = {};
        cardSummary = '';
        renderCardStage();
      });

      prevQueueCardBtn.addEventListener('click', () => {
        if (algoQueueIndex <= 0) return;
        algoQueueIndex -= 1;
        const card = getActiveAlgorithmCard();
        currentCardId = (card && card.id) ? String(card.id) : ('algo-card-' + (++cardIdCounter));
        isFlipped = false;
        hasFlipped = false;
        flipCount = 0;
        renderCardStage();
      });

      nextQueueCardBtn.addEventListener('click', () => {
        if (algoQueueIndex >= algoQueue.length - 1) return;
        algoQueueIndex += 1;
        const card = getActiveAlgorithmCard();
        currentCardId = (card && card.id) ? String(card.id) : ('algo-card-' + (++cardIdCounter));
        isFlipped = false;
        hasFlipped = false;
        flipCount = 0;
        renderCardStage();
      });

      fetchQueueBtn.addEventListener('click', () => void fetchAlgorithmQueue(false));

      checkUrgencyBtn.addEventListener('click', () => {
        if (!algoWorker) startAlgorithmWorker();
        void requestAlgorithmWorker('urgency', {})
          .then((res) => {
            const val = typeof res === 'number' ? res : (res && typeof res.urgency === 'number' ? res.urgency : null);
            algoLastUrgency = val !== null ? Number(val.toFixed(3)) : JSON.stringify(res);
            renderAlgorithmBar();
            showStageNotice('Algorithm urgency: ' + algoLastUrgency);
          })
          .catch((err) => {
            setAlgoError(err instanceof Error ? err.message : String(err));
          });
      });

      copyToTestDataBtn.addEventListener('click', () => {
        const card = getActiveAlgorithmCard();
        const model = getCurrentModel();
        if (!card || !model) return;
        hostConfig.cardPayloadsByModel[model.versoPath] = {
          data: card.data && typeof card.data === 'object' ? card.data : {},
          state: card.state && typeof card.state === 'object' ? card.state : {}
        };
        persistConfig();
        showStageNotice('Saved card payload to Test Data for ' + model.name);
      });

      restartWorkerBtn.addEventListener('click', () => {
        startAlgorithmWorker();
        void fetchAlgorithmQueue(false);
        showStageNotice('Restarted algorithm worker');
      });

      viewModeSwitch.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          cardViewMode = btn.getAttribute('data-view-mode');
          viewModeSwitch.querySelectorAll('button').forEach((b) =>
            b.setAttribute('data-active', b === btn ? 'true' : 'false')
          );
          renderCardStage();
        });
      });

      flipCardBtn.addEventListener('click', () => flipActiveCard());
      pushCardStateBtn.addEventListener('click', () => {
        if (mountedFrames.front) pushCardStateToSide('front');
        if (mountedFrames.back) pushCardStateToSide('back');
        showStageNotice('Pushed state to card');
      });

      togglePayloadDrawerBtn.addEventListener('click', () => {
        const isOpen = cardPayloadDrawer.getAttribute('data-open') === 'true';
        cardPayloadDrawer.setAttribute('data-open', isOpen ? 'false' : 'true');
        togglePayloadDrawerBtn.classList.toggle('wb-btn-active', !isOpen);
      });

      applyCardPayloadBtn.addEventListener('click', () => {
        const model = getCurrentModel();
        if (!model) return;
        try {
          const parsedData = JSON.parse(quickCardDataInput.value || '{}');
          const parsedState = JSON.parse(quickCardStateInput.value || '{}');
          if (!parsedData || typeof parsedData !== 'object' || Array.isArray(parsedData)) {
            throw new Error('card.data must be a JSON object');
          }
          if (!parsedState || typeof parsedState !== 'object' || Array.isArray(parsedState)) {
            throw new Error('card.state must be a JSON object');
          }
          if (cardSourceMode === 'algorithm' && algoQueue[algoQueueIndex]) {
            algoQueue[algoQueueIndex] = Object.assign({}, algoQueue[algoQueueIndex], {
              data: parsedData,
              state: parsedState
            });
          } else {
            hostConfig.cardPayloadsByModel[model.versoPath] = { data: parsedData, state: parsedState };
            persistConfig();
          }
          cardPayloadError.textContent = '';
          if (mountedFrames.front) pushCardStateToSide('front');
          if (mountedFrames.back) pushCardStateToSide('back');
          showStageNotice('Updated card payload');
        } catch (err) {
          cardPayloadError.textContent = err instanceof Error ? err.message : String(err);
        }
      });

      cardRatingBar.querySelectorAll('.wb-rate-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const rating = Number(btn.getAttribute('data-rating'));
          simulateCardSort(rating, RATING_TO_DIRECTION[rating]);
        });
      });

      pushDashboardStateBtn.addEventListener('click', () => {
        if (mountedFrames.settings) {
          postToFrame('settings', { action: 'state', payload: buildSettingsStatePayload() });
        }
      });
      reloadDashboardBtn.addEventListener('click', () => renderDashboardView());

      // Settings tab listeners
      sqlModeSwitch.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.disabled) return;
          hostConfig.sqlMode = btn.getAttribute('data-sql-mode');
          persistConfig();
          syncSqlModeControls();
          if (cardSourceMode === 'algorithm' && manifest && manifest.algorithmUrl) {
            void fetchAlgorithmQueue(false);
          }
        });
      });

      resetSqliteBtn.addEventListener('click', () => {
        void fetch('/__quadsort_dev__/sql/reset', { method: 'POST' })
          .then((res) => {
            if (!res.ok) throw new Error('Reset failed');
            showStageNotice('Temp SQLite DB reset to source file');
            if (cardSourceMode === 'algorithm' && manifest && manifest.algorithmUrl) {
              void fetchAlgorithmQueue(false);
            }
          })
          .catch(() => showStageNotice('Failed to reset SQLite DB'));
      });

      radiusRange.addEventListener('input', () => {
        const px = Number(radiusRange.value);
        radiusValueText.textContent = px + 'px';
        hostConfig.theme.tokens.radius = px + 'px';
        hostConfig.theme.presetId = 'custom';
        persistConfig();
        pushStylesheetToServerAndFrames();
      });

      customCssInput.addEventListener('input', () => {
        hostConfig.theme.customCss = customCssInput.value;
        persistConfig();
        pushStylesheetToServerAndFrames();
      });

      resetThemeBtn.addEventListener('click', () => {
        hostConfig.theme = {
          presetId: PRESETS[0].id,
          tokens: Object.assign({}, PRESETS[0].tokens),
          customCss: ''
        };
        persistConfig();
        renderThemeControls();
        pushStylesheetToServerAndFrames();
      });

      settingsHapticsBtn.addEventListener('click', () => {
        hostConfig.hapticsEnabled = !hostConfig.hapticsEnabled;
        persistConfig();
        syncHapticsButton();
      });

      queueLimitInput.addEventListener('change', () => {
        const limit = Math.max(1, Math.min(50, Math.round(Number(queueLimitInput.value) || 5)));
        hostConfig.queueLimit = limit;
        queueLimitInput.value = String(limit);
        queueLimitText.textContent = String(limit);
        persistConfig();
        if (cardSourceMode === 'algorithm' && manifest && manifest.algorithmUrl) {
          void fetchAlgorithmQueue(false);
        }
      });

      latencyInput.addEventListener('input', () => {
        const ms = Math.max(0, Math.min(2000, Number(latencyInput.value) || 0));
        hostConfig.rpcLatencyMs = ms;
        latencyValueText.textContent = ms + 'ms';
        persistConfig();
      });

      viewportPresetSelect.addEventListener('change', () => {
        const val = viewportPresetSelect.value;
        if (val === 'custom') {
          customViewportRow.style.display = 'grid';
          return;
        }
        customViewportRow.style.display = 'none';
        const parts = val.split('x').map(Number);
        if (parts.length === 2 && parts[0] && parts[1]) {
          applyCardDimensionsToStage(parts[0], parts[1], true);
        }
      });

      const applyCustomDims = () => {
        applyCardDimensionsToStage(cardWidthInput.value, cardHeightInput.value, true);
      };
      cardWidthInput.addEventListener('change', applyCustomDims);
      cardHeightInput.addEventListener('change', applyCustomDims);

      const applyStageDims = () => {
        applyCardDimensionsToStage(stageWidthInput.value, stageHeightInput.value, true);
      };
      stageWidthInput.addEventListener('change', applyStageDims);
      stageHeightInput.addEventListener('change', applyStageDims);

      swapCardDimsBtn.addEventListener('click', () => {
        applyCardDimensionsToStage(hostConfig.cardHeight, hostConfig.cardWidth, true);
        showStageNotice('Swapped card size to ' + hostConfig.cardWidth + ' × ' + hostConfig.cardHeight);
      });

      applyDeckStateBtn.addEventListener('click', () => {
        try {
          const parsed = JSON.parse(deckStateInput.value || '{}');
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Deck state must be a JSON object');
          }
          hostConfig.deckState = parsed;
          persistConfig();
          deckStateError.textContent = '';
          syncDeckStateKeysSummary();
          pushStateToAlgorithmWorker();
          if (mountedFrames.settings) {
            postToFrame('settings', { action: 'state', payload: buildSettingsStatePayload() });
          }
        } catch (err) {
          deckStateError.textContent = err instanceof Error ? err.message : String(err);
        }
      });

      resetDeckStateBtn.addEventListener('click', () => {
        hostConfig.deckState = Object.assign({}, (manifest && manifest.metadata && manifest.metadata.baseState) || {});
        persistConfig();
        syncDeckStateEditor();
        pushStateToAlgorithmWorker();
        if (mountedFrames.settings) {
          postToFrame('settings', { action: 'state', payload: buildSettingsStatePayload() });
        }
      });

      applySqlRulesBtn.addEventListener('click', () => {
        try {
          const parsed = JSON.parse(sqlRulesInput.value || '[]');
          if (!Array.isArray(parsed)) throw new Error('SQL rules must be a JSON array');
          hostConfig.sqlRules = parsed;
          persistConfig();
          sqlRulesError.textContent = '';
        } catch (err) {
          sqlRulesError.textContent = err instanceof Error ? err.message : String(err);
        }
      });

      resetMocksBtn.addEventListener('click', () => {
        try { localStorage.removeItem(storageKey); } catch {}
        hostConfig = {
          muted: false,
          hapticsEnabled: true,
          sqlMode: manifest && manifest.sqliteEngine ? 'sqlite' : 'mock',
          queueLimit: 5,
          rpcLatencyMs: 0,
          cardWidth: 390,
          cardHeight: 620,
          theme: {
            presetId: PRESETS[0].id,
            tokens: Object.assign({}, PRESETS[0].tokens),
            customCss: ''
          },
          deckState: Object.assign({}, (manifest && manifest.metadata && manifest.metadata.baseState) || {}),
          cardPayloadsByModel: {},
          sqlRules: DEFAULT_SQL_RULES
        };
        syncSettingsTabInputs();
        pushStylesheetToServerAndFrames();
        pushStateToAlgorithmWorker();
        if (cardSourceMode === 'algorithm' && manifest && manifest.algorithmUrl) void fetchAlgorithmQueue(false);
        else renderCardStage();
        if (mountedFrames.settings) {
          postToFrame('settings', { action: 'state', payload: buildSettingsStatePayload() });
        }
      });

      // Console interactions
      consoleList.addEventListener('click', (ev) => {
        const row = ev.target && ev.target.closest ? ev.target.closest('.wb-event-row') : null;
        if (!row) return;
        const expanded = row.getAttribute('data-expanded') === 'true';
        row.setAttribute('data-expanded', expanded ? 'false' : 'true');
      });

      consoleSearchInput.addEventListener('input', () => {
        consoleFilterQuery = consoleSearchInput.value;
        renderConsole();
      });

      consoleChannelTabs.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          consoleFilterChannel = btn.getAttribute('data-channel');
          consoleChannelTabs.querySelectorAll('button').forEach((b) =>
            b.setAttribute('data-active', b === btn ? 'true' : 'false')
          );
          renderConsole();
        });
      });

      clearConsoleBtn.addEventListener('click', () => {
        eventLogs.length = 0;
        renderConsole();
      });

      toggleComposerBtn.addEventListener('click', () => {
        const isOpen = consoleComposer.getAttribute('data-open') === 'true';
        consoleComposer.setAttribute('data-open', isOpen ? 'false' : 'true');
        toggleComposerBtn.classList.toggle('wb-btn-active', !isOpen);
      });

      composerSendBtn.addEventListener('click', () => {
        const action = composerActionInput.value.trim();
        if (!action) {
          composerError.textContent = 'Action name required';
          return;
        }
        try {
          const payload = JSON.parse(composerPayloadInput.value || '{}');
          composerError.textContent = '';
          const target = composerTargetSelect.value;
          const targets = target === 'all' ? ['front', 'back', 'settings'] : [target];
          targets.forEach((key) => {
            if (mountedFrames[key]) postToFrame(key, { action: action, payload: payload });
          });
        } catch (err) {
          composerError.textContent = err instanceof Error ? err.message : String(err);
        }
      });

      // Live updates via Server-Sent Events (manifest, algorithm edits, DB changes)
      try {
        const sse = new EventSource('/__quadsort_dev__/events');
        sse.onmessage = (ev) => {
          try {
            const data = JSON.parse(ev.data);
            if (!data) return;
            if (data.type === 'manifest') {
              void loadManifest(true);
            } else if (data.type === 'algorithm' && manifest && manifest.algorithmUrl) {
              startAlgorithmWorker();
              if (cardSourceMode === 'algorithm') void fetchAlgorithmQueue(true);
              showStageNotice('Algorithm reloaded (' + (data.file || 'edited') + ')');
            } else if (data.type === 'database') {
              if (cardSourceMode === 'algorithm' && manifest && manifest.algorithmUrl) {
                void fetchAlgorithmQueue(false);
              }
              showStageNotice('Database reloaded');
            }
          } catch {}
        };
      } catch {}

      void loadManifest(false);
    })();
  </script>
</body>
</html>`;
}
//# sourceMappingURL=dev-ui.js.map