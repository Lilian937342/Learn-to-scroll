<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import {
  AlertCircle,
  FolderArchive,
  Layers,
  RefreshCw,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-vue-next';
import BucketPanel from '@/components/BucketPanel.vue';
import CardStack from '@/components/CardStack.vue';
import { useScroller } from '@/composables/useScroller';
import { useSettings } from '@/composables/useSettings';
import { hasDeckSettingsApp } from '@/services/iframeLoader';
import { registerBackInterceptor } from '@/services/navigation';
import type { SwipeDirection } from '@/types/card';

const scroller = useScroller();
const { getDirectionMeta } = useSettings();
const cardStackRef = ref<{
  triggerSwipe: (direction: SwipeDirection) => void;
  flipTopCard: () => boolean;
} | null>(null);
const mobileSheetOpen = ref(false);
const activeDeckHasSettings = ref(false);

let removeBackInterceptor: (() => void) | null = null;
let settingsProbeToken = 0;

watch(
  () => scroller.currentSubject.value?.root,
  async (root) => {
    const token = ++settingsProbeToken;
    if (!root) {
      activeDeckHasSettings.value = false;
      return;
    }
    const available = await hasDeckSettingsApp(root);
    if (token === settingsProbeToken) {
      activeDeckHasSettings.value = available;
    }
  },
  { immediate: true },
);

watch(
  () => scroller.ready.value,
  async (isReady) => {
    if (!isReady) return;
    if (scroller.isTestSession.value) return;
    if (!scroller.algorithm.value) return;
    if (scroller.queue.value.length > 0) return;

    try {
      await scroller.startSessionAndLoadQueue();
    } catch (err) {
      console.error('[DeckView] Failed to start session and load queue:', err);
    }
  },
  { immediate: true },
);

async function handleExitTestSession() {
  try {
    await scroller.exitTestSession();
  } catch (err) {
    console.error('[DeckView] Failed to exit test session:', err);
  }
}

function handleTriggerSort(direction: SwipeDirection) {
  if (scroller.visibleCards.value.length === 0) return;
  if (cardStackRef.value) {
    cardStackRef.value.triggerSwipe(direction);
  } else {
    void scroller.swipeTopCard(direction);
  }
}

function handleDeckCommit(direction: SwipeDirection) {
  void scroller.swipeTopCard(direction);
}

function handleUndo() {
  scroller.undoLastSwipe();
}

function handleRestore(direction: SwipeDirection, cardId: string) {
  scroller.restoreFromBucket(direction, cardId);
}

async function handleReloadQueue() {
  try {
    if (scroller.error.value) {
      await scroller.reloadCurrentWorker();
    } else if (!scroller.currentSubject.value) {
      await scroller.startSessionAndLoadQueue();
    } else {
      await scroller.updateQueue();
    }
  } catch (err) {
    console.error('[DeckView] Reload failed:', err);
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (mobileSheetOpen.value && event.key === 'Escape') {
    mobileSheetOpen.value = false;
    return;
  }

  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
    return;
  }

  if (event.key === ' ' && target?.tagName !== 'BUTTON') {
    if (scroller.topCard.value?.hasBack) {
      event.preventDefault();
      cardStackRef.value?.flipTopCard();
    }
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    handleTriggerSort('up');
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    handleTriggerSort('right');
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    handleTriggerSort('down');
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    handleTriggerSort('left');
  } else if ((event.key === 'z' || event.key === 'Z') && !event.metaKey && !event.ctrlKey) {
    event.preventDefault();
    handleUndo();
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  removeBackInterceptor = registerBackInterceptor(() => {
    if (mobileSheetOpen.value) {
      mobileSheetOpen.value = false;
      return true;
    }
    return false;
  });
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  removeBackInterceptor?.();
});
</script>

<template>
  <div class="flex min-h-[100dvh] flex-col bg-[#F7F7F5] text-[#141413]">
    <!-- Compact Top Bar (<= 56px, respects mobile safe area & 15% sticky cap) -->
    <header
      class="sticky top-0 z-30 border-b border-[#EAEAE5] bg-[#F7F7F5]/90 backdrop-blur-md pt-safe"
    >
      <div class="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-6 px-4 sm:px-8">
        <!-- Zone 1: Clean single-line wordmark -->


        <!-- Zone 2: Quiet inline progress summary on desktop -->
        <div class="hidden items-center gap-2 text-xs text-[#63635E] md:flex">
          <template v-if="scroller.isTestSession.value">
            <span class="font-semibold text-[#1D4ED8]">Test session</span>
            <span aria-hidden="true">·</span>
          </template>
          <span v-if="scroller.currentSubject.value" class="font-medium text-[#141413]">
            {{ scroller.currentSubject.value.name || scroller.currentSubject.value.id }}
          </span>
          <span v-if="scroller.currentSubject.value" aria-hidden="true">·</span>
          <span class="tabular-nums">{{ scroller.queueLength.value }} queued</span>
          <span aria-hidden="true">·</span>
          <span class="tabular-nums">{{ scroller.totalSorted.value }} sorted</span>
          <template v-if="scroller.lastAction.value">
            <span aria-hidden="true">·</span>
            <span class="max-w-[220px] truncate">
              Last: {{ scroller.lastAction.value.title }} →
              {{ getDirectionMeta(scroller.lastAction.value.direction).label }}
            </span>
          </template>
        </div>

        <!-- Zone 3: Contextual actions + Decks & Settings navigation -->
        <div class="flex items-center gap-1.5 shrink-0">
          <button
            v-if="scroller.isTestSession.value"
            type="button"
            class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 text-xs font-medium text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
            @click="handleExitTestSession"
          >
            <X class="h-3.5 w-3.5 shrink-0" />
            <span>Exit test</span>
          </button>

          <button
            v-if="scroller.canUndo.value"
            type="button"
            class="hidden min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[#52524E] transition-colors hover:bg-[#EAEAE5] hover:text-[#141413] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] sm:inline-flex whitespace-nowrap shrink-0 cursor-pointer"
            @click="handleUndo"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>Undo</span>
          </button>


          <RouterLink
            v-if="scroller.currentSubject.value && activeDeckHasSettings"
            :to="{ name: 'deck-settings', params: { subjectId: scroller.currentSubject.value.id } }"
            class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-[#52524E] transition-colors hover:bg-[#EAEAE5] hover:text-[#141413] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] sm:px-3 whitespace-nowrap shrink-0"
            aria-label="Open deck dashboard"
          >
            <SlidersHorizontal class="h-4 w-4 shrink-0" />
            <span class="hidden sm:inline">Dashboard</span>
          </RouterLink>

          <RouterLink
            :to="{ name: 'decks' }"
            class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-[#52524E] transition-colors hover:bg-[#EAEAE5] hover:text-[#141413] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] sm:px-3 whitespace-nowrap shrink-0"
            aria-label="Open decks"
          >
            <FolderArchive class="h-4 w-4 shrink-0" />
            <span class="hidden sm:inline">Decks</span>
          </RouterLink>

          <RouterLink
            :to="{ name: 'settings' }"
            class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-[#52524E] transition-colors hover:bg-[#EAEAE5] hover:text-[#141413] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] sm:px-3 whitespace-nowrap shrink-0"
            aria-label="Open settings"
          >
            <Settings class="h-4 w-4 shrink-0" />
            <span class="hidden sm:inline">Settings</span>
          </RouterLink>
        </div>
      </div>
    </header>

    <!-- Responsive Workspace: full 2-column canvas on desktop, centered touch stage on mobile -->
    <main
      class="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 lg:grid-cols-[1fr_380px]"
    >
      <!-- Primary Card Sorting Arena -->
      <section
        class="flex flex-col items-center justify-between px-4 py-4 pb-safe sm:px-8 sm:py-8"
        aria-label="Card sorting pile"
      >
        <CardStack
          v-if="scroller.visibleCards.value.length > 0"
          ref="cardStackRef"
          :cards="scroller.visibleCards.value"
          @sort="handleDeckCommit"
        />

        <!-- Error / Loading / Empty State -->
        <div
          v-else
          class="my-auto flex max-w-sm flex-col items-center rounded-2xl border border-[#E5E5E0] bg-white px-6 py-10 text-center"
        >
          <AlertCircle v-if="scroller.error.value" class="h-6 w-6 text-[#9E2A21]" />
          <FolderArchive v-else class="h-6 w-6 text-[#63635E]" />

          <h2 class="mt-3 font-display text-base font-semibold tracking-tight text-[#141413]">
            {{
              scroller.error.value
                ? 'Worker queue unavailable'
                : scroller.loading.value || !scroller.ready.value
                  ? 'Loading session queue…'
                  : 'No cards in queue'
            }}
          </h2>

          <p class="mt-1.5 text-xs leading-relaxed text-[#63635E]">
            {{
              scroller.error.value
                ? scroller.error.value
                : scroller.loading.value || !scroller.ready.value
                  ? 'Starting algorithm workers and fetching the next card batch.'
                  : 'Reload the queue or configure active subjects in Decks.'
            }}
          </p>

          <div class="mt-5 flex items-center gap-2.5">
            <button
              type="button"
              :disabled="scroller.loading.value"
              class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#141413] px-4 text-xs font-medium text-white transition-colors hover:bg-[#2A2A28] disabled:opacity-50 cursor-pointer"
              @click="handleReloadQueue"
            >
              <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': scroller.loading.value }" />
              <span>{{ scroller.error.value ? 'Reload worker' : 'Refresh queue' }}</span>
            </button>

            <RouterLink
              :to="{ name: 'decks' }"
              class="inline-flex min-h-[44px] items-center rounded-xl border border-[#E2E2DC] bg-white px-4 text-xs font-medium text-[#141413] transition-colors hover:bg-[#F7F7F5]"
            >
              Open Decks
            </RouterLink>
          </div>
        </div>
      </section>

      <!-- Desktop Side Inspector -->
      <aside
        class="hidden border-l border-[#EAEAE5] bg-white lg:sticky lg:top-14 lg:block lg:h-[calc(100dvh-3.5rem)]"
        aria-label="Sorted card piles"
      >
        <BucketPanel
          :buckets="scroller.buckets"
          :total-sorted="scroller.totalSorted.value"
          :queue-length="scroller.queueLength.value"
          @restore="handleRestore"
        />
      </aside>
    </main>

    <!-- Mobile Bottom Sheet Drawer for Sorted Piles -->
    <Transition
      enter-active-class="transition-opacity duration-200 ease-out"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition-opacity duration-150 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="mobileSheetOpen"
        class="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 backdrop-blur-[2px] lg:hidden"
        role="dialog"
        aria-modal="true"
        aria-label="Sorted piles"
        @click.self="mobileSheetOpen = false"
      >
        <div
          class="relative flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-[28px] bg-white pb-safe shadow-2xl"
        >
          <div class="flex items-center justify-between px-5 pt-3 pb-1">
            <div class="mx-auto h-1 w-10 rounded-full bg-[#D8D8D2]" aria-hidden="true" />
            <button
              type="button"
              class="absolute top-2.5 right-3 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[#63635E] hover:bg-[#F1F1ED] hover:text-[#141413] cursor-pointer"
              aria-label="Close sorted piles"
              @click="mobileSheetOpen = false"
            >
              <X class="h-5 w-5" />
            </button>
          </div>

          <div class="min-h-0 flex-1 overflow-hidden">
            <BucketPanel
              :buckets="scroller.buckets"
              :total-sorted="scroller.totalSorted.value"
              :queue-length="scroller.queueLength.value"
              @restore="handleRestore"
            />
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>
