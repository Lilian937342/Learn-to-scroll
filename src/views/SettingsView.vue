<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Code2,
  Copy,
  RotateCcw,
} from 'lucide-vue-next';
import { useScroller } from '@/composables/useScroller';
import { useSettings, type SwipeSensitivity } from '@/composables/useSettings';
import { getDatabaseStatus } from '@/db/client';
import { getPlatformLabel, isNativeApp } from '@/services/capacitor';
import { navigateBack } from '@/services/navigation';
import {
  useThemeStylesheet,
  type ThemeTokens,
} from '@/services/themeStylesheet';
import { useVolume } from '@/services/volumeState';
import {
  DIRECTION_CONFIG,
  DIRECTIONS,
  RATING_LABELS,
  REVIEW_RATINGS,
  type SwipeDirection,
} from '@/types/card';

const router = useRouter();
const scroller = useScroller();
const activeWorkerCount = computed(() => Object.keys(scroller.workers.value).length);
const {
  settings,
  swipeThresholdPx,
  hasCustomChanges,
  setDirectionLabel,
  normalizeDirectionLabel,
  setDirectionRating,
  setQueueLimit,
  resetSettings,
} = useSettings();

const {
  themeState,
  presets: themePresets,
  compiledCss,
  radiusPx,
  isCustomTheme,
  applyPreset,
  setToken,
  setCustomCss,
  resetTheme,
} = useThemeStylesheet();

const { isMuted, toggleMuted } = useVolume();

const showCompiledCss = ref(false);
const copiedCss = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

const platformLabel = computed(() => getPlatformLabel());
const nativeShell = computed(() => isNativeApp());
const dbStatus = computed(() => getDatabaseStatus());

const sensitivityOptions: { value: SwipeSensitivity; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'firm', label: 'Firm' },
];

const queueLimitOptions = [2, 3, 4, 5] as const;

const colorTokenFields: Array<{ key: Exclude<keyof ThemeTokens, 'radius'>; label: string; cssVar: string }> = [
  { key: 'bg', label: 'App canvas', cssVar: '--qs-bg' },
  { key: 'surface', label: 'Card surface', cssVar: '--qs-surface' },
  { key: 'surfaceMuted', label: 'Muted surface', cssVar: '--qs-surface-muted' },
  { key: 'border', label: 'Border', cssVar: '--qs-border' },
  { key: 'text', label: 'Primary text', cssVar: '--qs-text' },
  { key: 'textMuted', label: 'Muted text', cssVar: '--qs-text-muted' },
  { key: 'accent', label: 'Accent', cssVar: '--qs-accent' },
  { key: 'accentText', label: 'Accent text', cssVar: '--qs-accent-text' },
  { key: 'danger', label: 'Danger / Again', cssVar: '--qs-danger' },
  { key: 'warning', label: 'Warning / Hard', cssVar: '--qs-warning' },
  { key: 'success', label: 'Success / Good', cssVar: '--qs-success' },
  { key: 'info', label: 'Info / Easy', cssVar: '--qs-info' },
];

function getDirectionIcon(direction: SwipeDirection) {
  switch (direction) {
    case 'up':
      return ArrowUp;
    case 'right':
      return ArrowRight;
    case 'down':
      return ArrowDown;
    case 'left':
      return ArrowLeft;
  }
}

function handleColorTokenInput(key: Exclude<keyof ThemeTokens, 'radius'>, event: Event) {
  const value = (event.target as HTMLInputElement).value;
  setToken(key, value);
}

function handleRadiusInput(event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(value)) return;
  setToken('radius', `${Math.round(value)}px`);
}

function handleCustomCssInput(event: Event) {
  setCustomCss((event.target as HTMLTextAreaElement).value);
}

async function handleCopyCompiledCss() {
  try {
    await navigator.clipboard.writeText(compiledCss.value);
    copiedCss.value = true;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedCss.value = false;
    }, 1800);
  } catch {
    // Clipboard access can be restricted inside sandboxed previews
  }
}

function handleBack() {
  navigateBack(router);
}

function handleKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    handleBack();
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<template>
  <div class="flex min-h-[100dvh] max-h-[100dvh] flex-col bg-[var(--qs-bg)] text-[var(--qs-text)] overflow-auto">
    <!-- Mobile & Desktop Top App Bar with real Back Navigation -->
    <header
      class="sticky top-0 z-30 border-b border-[var(--qs-border)] bg-[var(--qs-bg)]/90 backdrop-blur-md pt-safe"
    >
      <div class="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8">
        <!-- Left Slot: Back navigation button -->
        <button
          type="button"
          class="-ml-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium text-[var(--qs-text)] transition-colors hover:bg-[var(--qs-surface-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap shrink-0 cursor-pointer"
          aria-label="Go back to card pile"
          @click="handleBack"
        >
          <ArrowLeft class="h-4 w-4 shrink-0" />
          <span>Back</span>
        </button>

        <!-- Center Slot: Page title -->
        <h1 class="font-display text-base font-semibold tracking-tight text-[var(--qs-text)] truncate">
          Settings
        </h1>

        <!-- Right Slot: Single contextual action -->
        <div class="flex min-w-[72px] justify-end shrink-0">
          <button
            v-if="hasCustomChanges"
            type="button"
            class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-[var(--qs-text-muted)] transition-colors hover:bg-[var(--qs-surface-muted)] hover:text-[var(--qs-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap shrink-0 cursor-pointer"
            @click="resetSettings"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>Defaults</span>
          </button>
        </div>
      </div>
    </header>

    <!-- Main Settings Content -->
    <main class="mx-auto w-full max-w-2xl flex-1 px-5 py-8 pb-safe sm:px-8 sm:py-10">
      <!-- Section 1: Gestures, Audio & Feedback -->
      <section aria-labelledby="section-gestures">
        <div class="pb-3">
          <h2 id="section-gestures" class="text-sm font-semibold tracking-tight text-[var(--qs-text)]">
            Gestures and feedback
          </h2>
          <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
            Tune how cards respond to drags, audio mute state, and device haptics.
          </p>
        </div>

        <div class="divide-y divide-[var(--qs-border)] rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)]">
          <!-- Audio Mute Toggle -->
          <div class="flex items-center justify-between gap-4 px-5 py-4">
            <div class="min-w-0">
              <p class="text-sm font-medium text-[var(--qs-text)]">Mute deck audio</p>
              <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
                Notifies active algorithms and card iframes only when switching between muted and sound.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="isMuted"
              aria-label="Mute deck audio"
              class="relative inline-flex min-h-[44px] min-w-[52px] items-center justify-end px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] shrink-0 cursor-pointer"
              @click="toggleMuted"
            >
              <span
                class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150"
                :class="isMuted ? 'bg-[var(--qs-accent)]' : 'bg-[var(--qs-border)]'"
              >
                <span
                  class="inline-block h-4.5 w-4.5 rounded-full bg-[var(--qs-surface)] shadow-xs transition-transform duration-150"
                  :class="isMuted ? 'translate-x-[22px]' : 'translate-x-[3px]'"
                />
              </span>
            </button>
          </div>

          <!-- Haptics Toggle -->
          <div class="flex items-center justify-between gap-4 px-5 py-4">
            <div class="min-w-0">
              <p class="text-sm font-medium text-[var(--qs-text)]">Haptic feedback</p>
              <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
                Vibrate gently when a card commits or returns to the pile.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="settings.hapticsEnabled"
              aria-label="Toggle haptic feedback"
              class="relative inline-flex min-h-[44px] min-w-[52px] items-center justify-end px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] shrink-0 cursor-pointer"
              @click="settings.hapticsEnabled = !settings.hapticsEnabled"
            >
              <span
                class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150"
                :class="settings.hapticsEnabled ? 'bg-[var(--qs-accent)]' : 'bg-[var(--qs-border)]'"
              >
                <span
                  class="inline-block h-4.5 w-4.5 rounded-full bg-[var(--qs-surface)] shadow-xs transition-transform duration-150"
                  :class="settings.hapticsEnabled ? 'translate-x-[22px]' : 'translate-x-[3px]'"
                />
              </span>
            </button>
          </div>

          <!-- Swipe Distance Sensitivity -->
          <div class="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0">
              <p class="text-sm font-medium text-[var(--qs-text)]">Swipe threshold</p>
              <p class="mt-0.5 text-xs text-[var(--qs-text-muted)] tabular-nums">
                Drag distance required before releasing ({{ swipeThresholdPx }}px).
              </p>
            </div>

            <div
              class="grid grid-cols-3 gap-1 rounded-xl bg-[var(--qs-surface-muted)] p-1 sm:w-[230px] shrink-0"
              role="radiogroup"
              aria-label="Swipe threshold sensitivity"
            >
              <button
                v-for="option in sensitivityOptions"
                :key="option.value"
                type="button"
                role="radio"
                :aria-checked="settings.swipeSensitivity === option.value"
                class="min-h-[38px] rounded-lg px-2.5 text-xs font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap cursor-pointer"
                :class="
                  settings.swipeSensitivity === option.value
                    ? 'bg-[var(--qs-surface)] text-[var(--qs-text)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                    : 'text-[var(--qs-text-muted)] hover:text-[var(--qs-text)]'
                "
                @click="settings.swipeSensitivity = option.value"
              >
                {{ option.label }}
              </button>
            </div>
          </div>

          <!-- Compass Targets Toggle -->
          <div class="flex items-center justify-between gap-4 px-5 py-4">
            <div class="min-w-0">
              <p class="text-sm font-medium text-[var(--qs-text)]">Edge direction labels</p>
              <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
                Show clickable compass counts around the card pile.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="settings.showCompassHints"
              aria-label="Toggle edge direction labels"
              class="relative inline-flex min-h-[44px] min-w-[52px] items-center justify-end px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] shrink-0 cursor-pointer"
              @click="settings.showCompassHints = !settings.showCompassHints"
            >
              <span
                class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150"
                :class="settings.showCompassHints ? 'bg-[var(--qs-accent)]' : 'bg-[var(--qs-border)]'"
              >
                <span
                  class="inline-block h-4.5 w-4.5 rounded-full bg-[var(--qs-surface)] shadow-xs transition-transform duration-150"
                  :class="settings.showCompassHints ? 'translate-x-[22px]' : 'translate-x-[3px]'"
                />
              </span>
            </button>
          </div>

          <!-- Preloaded Queue Limit -->
          <div class="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0">
              <p class="text-sm font-medium text-[var(--qs-text)]">Preloaded cards</p>
              <p class="mt-0.5 text-xs text-[var(--qs-text-muted)] tabular-nums">
                Queue limit requested from the algorithm and prerendered behind the top card ({{ settings.queueLimit }}).
              </p>
            </div>

            <div
              class="grid grid-cols-4 gap-1 rounded-xl bg-[var(--qs-surface-muted)] p-1 sm:w-[200px] shrink-0"
              role="radiogroup"
              aria-label="Preloaded queue limit"
            >
              <button
                v-for="count in queueLimitOptions"
                :key="count"
                type="button"
                role="radio"
                :aria-checked="settings.queueLimit === count"
                class="min-h-[44px] rounded-lg px-2.5 font-mono text-xs font-medium tabular-nums transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap cursor-pointer"
                :class="
                  settings.queueLimit === count
                    ? 'bg-[var(--qs-surface)] text-[var(--qs-text)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                    : 'text-[var(--qs-text-muted)] hover:text-[var(--qs-text)]'
                "
                @click="setQueueLimit(count)"
              >
                {{ count }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Section 2: Appearance & Shared Stylesheet -->
      <section class="mt-9" aria-labelledby="section-stylesheet">
        <div class="flex items-end justify-between gap-4 pb-3">
          <div>
            <h2 id="section-stylesheet" class="text-sm font-semibold tracking-tight text-[var(--qs-text)]">
              Appearance and shared stylesheet
            </h2>
            <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
              Shared CSS tokens and custom rules applied simultaneously to the main app and every deck iframe.
            </p>
          </div>
          <button
            v-if="isCustomTheme"
            type="button"
            class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-[var(--qs-text-muted)] transition-colors hover:bg-[var(--qs-surface-muted)] hover:text-[var(--qs-text)] whitespace-nowrap shrink-0 cursor-pointer"
            @click="resetTheme"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>Reset theme</span>
          </button>
        </div>

        <div class="divide-y divide-[var(--qs-border)] rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)]">
          <!-- Theme Presets -->
          <div class="flex flex-col gap-3 px-5 py-4">
            <div class="flex items-center justify-between gap-2">
              <p class="text-sm font-medium text-[var(--qs-text)]">Theme preset</p>
              <span class="font-mono text-[11px] text-[var(--qs-text-muted)]">
                {{ themeState.presetId }}
              </span>
            </div>

            <div
              class="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--qs-surface-muted)] p-1 sm:grid-cols-4"
              role="radiogroup"
              aria-label="Theme preset"
            >
              <button
                v-for="preset in themePresets"
                :key="preset.id"
                type="button"
                role="radio"
                :aria-checked="themeState.presetId === preset.id"
                class="flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-2.5 text-xs font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap cursor-pointer"
                :class="
                  themeState.presetId === preset.id
                    ? 'bg-[var(--qs-surface)] text-[var(--qs-text)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                    : 'text-[var(--qs-text-muted)] hover:text-[var(--qs-text)]'
                "
                @click="applyPreset(preset.id)"
              >
                <span
                  class="inline-block h-3 w-3 rounded-full border shrink-0"
                  :style="{
                    backgroundColor: preset.tokens.bg,
                    borderColor: preset.tokens.accent,
                  }"
                  aria-hidden="true"
                />
                <span>{{ preset.label }}</span>
              </button>
            </div>
          </div>

          <!-- Color Tokens Grid -->
          <div class="px-5 py-4">
            <p class="text-sm font-medium text-[var(--qs-text)]">Color tokens</p>
            <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
              Exposed as CSS variables on <span class="font-mono">:root</span> in both the host app and deck iframes.
            </p>

            <div class="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div
                v-for="field in colorTokenFields"
                :key="field.key"
                class="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--qs-border)] bg-[var(--qs-bg)] px-3 py-2"
              >
                <div class="min-w-0">
                  <label
                    :for="`token-${field.key}`"
                    class="block truncate text-xs font-medium text-[var(--qs-text)]"
                  >
                    {{ field.label }}
                  </label>
                  <span class="block truncate font-mono text-[10px] text-[var(--qs-text-muted)]">
                    {{ field.cssVar }}
                  </span>
                </div>

                <div class="flex items-center gap-1.5 shrink-0">
                  <input
                    :id="`token-${field.key}`"
                    type="color"
                    :value="themeState.tokens[field.key].slice(0, 7)"
                    :aria-label="`${field.label} color picker`"
                    class="h-8 w-8 cursor-pointer rounded-lg border border-[var(--qs-border)] bg-transparent p-0.5"
                    @input="handleColorTokenInput(field.key, $event)"
                  />
                  <input
                    type="text"
                    maxlength="9"
                    :value="themeState.tokens[field.key]"
                    :aria-label="`${field.label} hex color`"
                    class="h-9 w-[76px] rounded-lg border border-[var(--qs-border)] bg-[var(--qs-surface)] px-2 font-mono text-[11px] text-[var(--qs-text)] uppercase focus:border-[var(--qs-accent)] focus:outline-none"
                    @change="handleColorTokenInput(field.key, $event)"
                  />
                </div>
              </div>
            </div>

            <!-- Corner Radius Slider -->
            <div class="mt-4 rounded-xl border border-[var(--qs-border)] bg-[var(--qs-bg)] px-3.5 py-3">
              <div class="flex items-center justify-between gap-2">
                <label for="token-radius" class="text-xs font-medium text-[var(--qs-text)]">
                  Corner radius <span class="font-mono text-[10px] text-[var(--qs-text-muted)]">(--qs-radius)</span>
                </label>
                <span class="font-mono text-xs text-[var(--qs-text)] tabular-nums">
                  {{ themeState.tokens.radius }}
                </span>
              </div>
              <input
                id="token-radius"
                type="range"
                min="0"
                max="28"
                step="2"
                :value="radiusPx"
                class="mt-2 h-2 w-full accent-[var(--qs-accent)] cursor-pointer"
                @input="handleRadiusInput"
              />
            </div>
          </div>

          <!-- Custom CSS Stylesheet Editor -->
          <div class="px-5 py-4">
            <div class="flex items-center justify-between gap-2">
              <div>
                <label for="custom-shared-css" class="block text-sm font-medium text-[var(--qs-text)]">
                  Custom shared CSS
                </label>
                <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
                  Appended live to both the main app and injected deck stylesheets.
                </p>
              </div>
              <button
                type="button"
                class="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--qs-text-muted)] transition-colors hover:bg-[var(--qs-surface-muted)] hover:text-[var(--qs-text)] whitespace-nowrap shrink-0 cursor-pointer"
                @click="showCompiledCss = !showCompiledCss"
              >
                <Code2 class="h-3.5 w-3.5" />
                <span>{{ showCompiledCss ? 'Hide compiled' : 'View compiled' }}</span>
              </button>
            </div>

            <textarea
              id="custom-shared-css"
              rows="5"
              spellcheck="false"
              :value="themeState.customCss"
              placeholder="/* Example: override variables or shared classes */&#10;.qs-card { letter-spacing: 0.01em; }"
              class="mt-3 w-full rounded-xl border border-[var(--qs-border)] bg-[var(--qs-bg)] p-3 font-mono text-xs leading-relaxed text-[var(--qs-text)] placeholder:text-[var(--qs-text-muted)]/70 focus:border-[var(--qs-accent)] focus:bg-[var(--qs-surface)] focus:outline-none"
              @input="handleCustomCssInput"
            />

            <!-- Optional Read-Only Compiled Stylesheet Inspector -->
            <div
              v-if="showCompiledCss"
              class="mt-3 overflow-hidden rounded-xl border border-[var(--qs-border)] bg-[var(--qs-bg)]"
            >
              <div class="flex items-center justify-between border-b border-[var(--qs-border)] px-3.5 py-2">
                <span class="font-mono text-[11px] text-[var(--qs-text-muted)]">
                  #quadsort-shared-theme
                </span>
                <button
                  type="button"
                  class="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--qs-text-muted)] transition-colors hover:bg-[var(--qs-surface-muted)] hover:text-[var(--qs-text)] cursor-pointer"
                  @click="handleCopyCompiledCss"
                >
                  <Check v-if="copiedCss" class="h-3.5 w-3.5 text-[var(--qs-success)]" />
                  <Copy v-else class="h-3.5 w-3.5" />
                  <span>{{ copiedCss ? 'Copied' : 'Copy CSS' }}</span>
                </button>
              </div>
              <pre class="max-h-60 overflow-auto p-3.5 font-mono text-[11px] leading-relaxed text-[var(--qs-text)]">{{ compiledCss }}</pre>
            </div>
          </div>
        </div>
      </section>

      <!-- Section 3: Four Direction Ratings & Labels -->
      <section class="mt-9" aria-labelledby="section-directions">
        <div class="pb-3">
          <h2 id="section-directions" class="text-sm font-semibold tracking-tight text-[var(--qs-text)]">
            Swipe directions and ratings
          </h2>
          <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
            Map each swipe direction to a rating from 1 to 4 sent to the deck algorithm. Selecting a
            rating already in use swaps the two directions.
          </p>
          <p class="mt-1.5 font-mono text-[11px] text-[var(--qs-text-muted)] tabular-nums">
            1 Again · 2 Hard · 3 Good · 4 Easy
          </p>
        </div>

        <div class="divide-y divide-[var(--qs-border)] rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)]">
          <div
            v-for="dir in DIRECTIONS"
            :key="dir"
            class="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <label
              :for="`direction-label-${dir}`"
              class="flex min-w-0 items-center gap-3"
            >
              <span
                class="flex h-9 w-9 items-center justify-center rounded-xl shrink-0"
                :style="{
                  backgroundColor: DIRECTION_CONFIG[dir].softBg,
                  color: DIRECTION_CONFIG[dir].textColor,
                }"
              >
                <component :is="getDirectionIcon(dir)" class="h-4 w-4" />
              </span>
              <span class="min-w-0">
                <span class="block text-sm font-medium capitalize text-[var(--qs-text)]">
                  Swipe {{ dir }}
                </span>
                <span class="block text-xs text-[var(--qs-text-muted)] tabular-nums">
                  Key {{ DIRECTION_CONFIG[dir].shortcut }} · Rating
                  {{ settings.directionRatings[dir] }}
                  ({{ RATING_LABELS[settings.directionRatings[dir]] }})
                </span>
              </span>
            </label>

            <div class="flex items-center gap-2.5 sm:shrink-0">
              <div
                class="grid grid-cols-4 gap-1 rounded-xl bg-[var(--qs-surface-muted)] p-1 shrink-0"
                role="radiogroup"
                :aria-label="`Rating for swipe ${dir}`"
              >
                <button
                  v-for="rating in REVIEW_RATINGS"
                  :key="rating"
                  type="button"
                  role="radio"
                  :aria-checked="settings.directionRatings[dir] === rating"
                  :title="`${rating} · ${RATING_LABELS[rating]}`"
                  class="min-h-[44px] min-w-[40px] rounded-lg px-2 font-mono text-xs font-medium tabular-nums transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap cursor-pointer"
                  :class="
                    settings.directionRatings[dir] === rating
                      ? 'bg-[var(--qs-surface)] text-[var(--qs-text)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                      : 'text-[var(--qs-text-muted)] hover:text-[var(--qs-text)]'
                  "
                  @click="setDirectionRating(dir, rating)"
                >
                  {{ rating }}
                </button>
              </div>

              <input
                :id="`direction-label-${dir}`"
                type="text"
                maxlength="18"
                :aria-label="`Label for swipe ${dir}`"
                :value="settings.directionLabels[dir]"
                class="h-11 min-w-0 flex-1 rounded-xl border border-[var(--qs-border)] bg-[var(--qs-bg)] px-3 text-sm font-medium text-[var(--qs-text)] transition-colors focus:border-[var(--qs-accent)] focus:bg-[var(--qs-surface)] focus:outline-none sm:w-32 sm:flex-none"
                @input="setDirectionLabel(dir, ($event.target as HTMLInputElement).value)"
                @blur="normalizeDirectionLabel(dir)"
              />
            </div>
          </div>
        </div>
      </section>

      <!-- Section 4: Deck Session & Mobile Runtime -->
      <section class="mt-9" aria-labelledby="section-session">
        <div class="pb-3">
          <h2 id="section-session" class="text-sm font-semibold tracking-tight text-[var(--qs-text)]">
            Session and navigation
          </h2>
          <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
            Manage the current card pile and inspect Capacitor mobile navigation bindings.
          </p>
        </div>

        <div class="divide-y divide-[var(--qs-border)] rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)]">
          <div class="flex items-center justify-between gap-4 px-5 py-4">
            <div class="min-w-0">
              <p class="text-sm font-medium text-[var(--qs-text)]">Current card pile</p>
              <p class="mt-0.5 text-xs text-[var(--qs-text-muted)] tabular-nums">
                {{ scroller.totalSorted.value }} sorted · {{ scroller.queueLength.value }} queued
              </p>
            </div>
            <button
              type="button"
              :disabled="scroller.totalSorted.value === 0"
              class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--qs-border)] bg-[var(--qs-surface)] px-4 text-xs font-medium text-[var(--qs-text)] transition-colors hover:bg-[var(--qs-surface-muted)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap shrink-0 cursor-pointer"
              @click="scroller.resetHistory()"
            >
              <RotateCcw class="h-3.5 w-3.5" />
              <span>Clear piles</span>
            </button>
          </div>

          <div class="flex items-center justify-between gap-4 px-5 py-4 text-sm">
            <span class="text-[var(--qs-text-muted)]">App preferences</span>
            <span class="font-mono text-xs text-[var(--qs-text)]">@capacitor/preferences</span>
          </div>

          <div class="flex items-center justify-between gap-4 px-5 py-4 text-sm">
            <span class="text-[var(--qs-text-muted)]">Local database</span>
            <span class="font-mono text-xs text-[var(--qs-text)] tabular-nums">
              {{
                dbStatus.engine === 'capacitor-sqlite'
                  ? 'Drizzle · @capacitor-community/sqlite'
                  : 'Drizzle · SQLite (Web)'
              }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-4 px-5 py-4 text-sm">
            <span class="text-[var(--qs-text-muted)]">Algorithm runtime</span>
            <span class="font-mono text-xs text-[var(--qs-text)] tabular-nums">
              Blob Web Worker · requestId RPC · {{ activeWorkerCount }}
              {{ activeWorkerCount === 1 ? 'worker' : 'workers' }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-4 px-5 py-4 text-sm">
            <span class="text-[var(--qs-text-muted)]">Runtime platform</span>
            <span class="font-mono text-xs text-[var(--qs-text)]">
              {{ platformLabel }} · {{ nativeShell ? 'Capacitor Native' : 'Web Preview' }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-4 px-5 py-4 text-sm">
            <span class="text-[var(--qs-text-muted)]">Hardware back button</span>
            <span class="font-mono text-xs text-[var(--qs-text)]">@capacitor/app + Vue Router</span>
          </div>
        </div>
      </section>
    </main>
  </div>
</template>
