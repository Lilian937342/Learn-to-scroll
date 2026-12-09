<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCcw } from 'lucide-vue-next';
import { useScroller } from '@/composables/useScroller';
import { useSettings, type SwipeSensitivity } from '@/composables/useSettings';
import { getDatabaseStatus } from '@/db/client';
import { getPlatformLabel, isNativeApp } from '@/services/capacitor';
import { navigateBack } from '@/services/navigation';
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

const platformLabel = computed(() => getPlatformLabel());
const nativeShell = computed(() => isNativeApp());
const dbStatus = computed(() => getDatabaseStatus());

const sensitivityOptions: { value: SwipeSensitivity; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'firm', label: 'Firm' },
];

const queueLimitOptions = [2, 3, 4, 5] as const;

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
});
</script>

<template>
  <div class="flex min-h-[100dvh] max-h-[100dvh] flex-col bg-[#F7F7F5] text-[#141413] overflow-auto">
    <!-- Mobile & Desktop Top App Bar with real Back Navigation -->
    <header
      class="sticky top-0 z-30 border-b border-[#EAEAE5] bg-[#F7F7F5]/90 backdrop-blur-md pt-safe"
    >
      <div class="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8">
        <!-- Left Slot: Back navigation button -->
        <button
          type="button"
          class="-ml-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium text-[#141413] transition-colors hover:bg-[#EAEAE5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
          aria-label="Go back to card pile"
          @click="handleBack"
        >
          <ArrowLeft class="h-4 w-4 shrink-0" />
          <span>Back</span>
        </button>

        <!-- Center Slot: Page title -->
        <h1 class="font-display text-base font-semibold tracking-tight text-[#141413] truncate">
          Settings
        </h1>

        <!-- Right Slot: Single contextual action -->
        <div class="flex min-w-[72px] justify-end shrink-0">
          <button
            v-if="hasCustomChanges"
            type="button"
            class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-[#52524E] transition-colors hover:bg-[#EAEAE5] hover:text-[#141413] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
            @click="resetSettings"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>Defaults</span>
          </button>
        </div>
      </div>
    </header>

    <!-- Main Settings Content -->
    <main class="mx-auto w-full max-w-2xl flex-1 px-5 py-8 pb-safe sm:px-8 sm:py-10 ">
      <!-- Section 1: Gestures & Feedback -->
      <section aria-labelledby="section-gestures">
        <div class="pb-3">
          <h2 id="section-gestures" class="text-sm font-semibold tracking-tight text-[#141413]">
            Gestures and feedback
          </h2>
          <p class="mt-0.5 text-xs text-[#63635E]">
            Tune how cards respond to drags, flicks, and device haptics.
          </p>
        </div>

        <div class="divide-y divide-[#EAEAE5] rounded-2xl border border-[#E5E5E0] bg-white">
          <!-- Haptics Toggle -->
          <div class="flex items-center justify-between gap-4 px-5 py-4">
            <div class="min-w-0">
              <p class="text-sm font-medium text-[#141413]">Haptic feedback</p>
              <p class="mt-0.5 text-xs text-[#63635E]">
                Vibrate gently when a card commits or returns to the pile.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="settings.hapticsEnabled"
              aria-label="Toggle haptic feedback"
              class="relative inline-flex min-h-[44px] min-w-[52px] items-center justify-end px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] shrink-0 cursor-pointer"
              @click="settings.hapticsEnabled = !settings.hapticsEnabled"
            >
              <span
                class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150"
                :class="settings.hapticsEnabled ? 'bg-[#141413]' : 'bg-[#D8D8D2]'"
              >
                <span
                  class="inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform duration-150"
                  :class="settings.hapticsEnabled ? 'translate-x-[22px]' : 'translate-x-[3px]'"
                />
              </span>
            </button>
          </div>

          <!-- Swipe Distance Sensitivity -->
          <div class="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0">
              <p class="text-sm font-medium text-[#141413]">Swipe threshold</p>
              <p class="mt-0.5 text-xs text-[#63635E] tabular-nums">
                Drag distance required before releasing ({{ swipeThresholdPx }}px).
              </p>
            </div>

            <div
              class="grid grid-cols-3 gap-1 rounded-xl bg-[#F1F1ED] p-1 sm:w-[230px] shrink-0"
              role="radiogroup"
              aria-label="Swipe threshold sensitivity"
            >
              <button
                v-for="option in sensitivityOptions"
                :key="option.value"
                type="button"
                role="radio"
                :aria-checked="settings.swipeSensitivity === option.value"
                class="min-h-[38px] rounded-lg px-2.5 text-xs font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap cursor-pointer"
                :class="
                  settings.swipeSensitivity === option.value
                    ? 'bg-white text-[#141413] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#63635E] hover:text-[#141413]'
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
              <p class="text-sm font-medium text-[#141413]">Edge direction labels</p>
              <p class="mt-0.5 text-xs text-[#63635E]">
                Show clickable compass counts around the card pile.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="settings.showCompassHints"
              aria-label="Toggle edge direction labels"
              class="relative inline-flex min-h-[44px] min-w-[52px] items-center justify-end px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] shrink-0 cursor-pointer"
              @click="settings.showCompassHints = !settings.showCompassHints"
            >
              <span
                class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150"
                :class="settings.showCompassHints ? 'bg-[#141413]' : 'bg-[#D8D8D2]'"
              >
                <span
                  class="inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform duration-150"
                  :class="settings.showCompassHints ? 'translate-x-[22px]' : 'translate-x-[3px]'"
                />
              </span>
            </button>
          </div>

          <!-- Preloaded Queue Limit -->
          <div class="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0">
              <p class="text-sm font-medium text-[#141413]">Preloaded cards</p>
              <p class="mt-0.5 text-xs text-[#63635E] tabular-nums">
                Queue limit requested from the algorithm and prerendered behind the top card ({{ settings.queueLimit }}).
              </p>
            </div>

            <div
              class="grid grid-cols-4 gap-1 rounded-xl bg-[#F1F1ED] p-1 sm:w-[200px] shrink-0"
              role="radiogroup"
              aria-label="Preloaded queue limit"
            >
              <button
                v-for="count in queueLimitOptions"
                :key="count"
                type="button"
                role="radio"
                :aria-checked="settings.queueLimit === count"
                class="min-h-[44px] rounded-lg px-2.5 font-mono text-xs font-medium tabular-nums transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap cursor-pointer"
                :class="
                  settings.queueLimit === count
                    ? 'bg-white text-[#141413] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                    : 'text-[#63635E] hover:text-[#141413]'
                "
                @click="setQueueLimit(count)"
              >
                {{ count }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Section 2: Four Direction Ratings & Labels -->
      <section class="mt-9" aria-labelledby="section-directions">
        <div class="pb-3">
          <h2 id="section-directions" class="text-sm font-semibold tracking-tight text-[#141413]">
            Swipe directions and ratings
          </h2>
          <p class="mt-0.5 text-xs text-[#63635E]">
            Map each swipe direction to a rating from 1 to 4 sent to the deck algorithm. Selecting a
            rating already in use swaps the two directions.
          </p>
          <p class="mt-1.5 font-mono text-[11px] text-[#7A7A74] tabular-nums">
            1 Again · 2 Hard · 3 Good · 4 Easy
          </p>
        </div>

        <div class="divide-y divide-[#EAEAE5] rounded-2xl border border-[#E5E5E0] bg-white">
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
                <span class="block text-sm font-medium capitalize text-[#141413]">
                  Swipe {{ dir }}
                </span>
                <span class="block text-xs text-[#63635E] tabular-nums">
                  Key {{ DIRECTION_CONFIG[dir].shortcut }} · Rating
                  {{ settings.directionRatings[dir] }}
                  ({{ RATING_LABELS[settings.directionRatings[dir]] }})
                </span>
              </span>
            </label>

            <div class="flex items-center gap-2.5 sm:shrink-0">
              <div
                class="grid grid-cols-4 gap-1 rounded-xl bg-[#F1F1ED] p-1 shrink-0"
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
                  class="min-h-[44px] min-w-[40px] rounded-lg px-2 font-mono text-xs font-medium tabular-nums transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap cursor-pointer"
                  :class="
                    settings.directionRatings[dir] === rating
                      ? 'bg-white text-[#141413] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#63635E] hover:text-[#141413]'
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
                class="h-11 min-w-0 flex-1 rounded-xl border border-[#E2E2DC] bg-[#F7F7F5] px-3 text-sm font-medium text-[#141413] transition-colors focus:border-[#141413] focus:bg-white focus:outline-none sm:w-32 sm:flex-none"
                @input="setDirectionLabel(dir, ($event.target as HTMLInputElement).value)"
                @blur="normalizeDirectionLabel(dir)"
              />
            </div>
          </div>
        </div>
      </section>

      <!-- Section 3: Deck Session & Mobile Runtime -->
      <section class="mt-9" aria-labelledby="section-session">
        <div class="pb-3">
          <h2 id="section-session" class="text-sm font-semibold tracking-tight text-[#141413]">
            Session and navigation
          </h2>
          <p class="mt-0.5 text-xs text-[#63635E]">
            Manage the current card pile and inspect Capacitor mobile navigation bindings.
          </p>
        </div>

        <div class="divide-y divide-[#EAEAE5] rounded-2xl border border-[#E5E5E0] bg-white">
          <div class="flex items-center justify-between gap-4 px-5 py-4">
            <div class="min-w-0">
              <p class="text-sm font-medium text-[#141413]">Current card pile</p>
              <p class="mt-0.5 text-xs text-[#63635E] tabular-nums">
                {{ scroller.totalSorted.value }} sorted · {{ scroller.queueLength.value }} queued
              </p>
            </div>
            <button
              type="button"
              :disabled="scroller.totalSorted.value === 0"
              class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E2E2DC] bg-white px-4 text-xs font-medium text-[#141413] transition-colors hover:bg-[#F7F7F5] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
              @click="scroller.resetHistory()"
            >
              <RotateCcw class="h-3.5 w-3.5" />
              <span>Clear piles</span>
            </button>
          </div>

          <div class="flex items-center justify-between gap-4 px-5 py-4 text-sm">
            <span class="text-[#52524E]">App preferences</span>
            <span class="font-mono text-xs text-[#141413]">@capacitor/preferences</span>
          </div>

          <div class="flex items-center justify-between gap-4 px-5 py-4 text-sm">
            <span class="text-[#52524E]">Local database</span>
            <span class="font-mono text-xs text-[#141413] tabular-nums">
              {{
                dbStatus.engine === 'capacitor-sqlite'
                  ? 'Drizzle · @capacitor-community/sqlite'
                  : 'Drizzle · SQLite (Web)'
              }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-4 px-5 py-4 text-sm">
            <span class="text-[#52524E]">Algorithm runtime</span>
            <span class="font-mono text-xs text-[#141413] tabular-nums">
              Blob Web Worker · requestId RPC · {{ activeWorkerCount }}
              {{ activeWorkerCount === 1 ? 'worker' : 'workers' }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-4 px-5 py-4 text-sm">
            <span class="text-[#52524E]">Runtime platform</span>
            <span class="font-mono text-xs text-[#141413]">
              {{ platformLabel }} · {{ nativeShell ? 'Capacitor Native' : 'Web Preview' }}
            </span>
          </div>

          <div class="flex items-center justify-between gap-4 px-5 py-4 text-sm">
            <span class="text-[#52524E]">Hardware back button</span>
            <span class="font-mono text-xs text-[#141413]">@capacitor/app + Vue Router</span>
          </div>
        </div>
      </section>
    </main>
  </div>
</template>
