<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCcw } from 'lucide-vue-next';
import type { ScrollerSortedEntry } from '@/composables/useScroller';
import { useSettings } from '@/composables/useSettings';
import { DIRECTIONS, type SwipeDirection } from '@/types/card';

const props = defineProps<{
  buckets: Record<SwipeDirection, ScrollerSortedEntry[]>;
  totalSorted: number;
  queueLength: number;
}>();

const emit = defineEmits<{
  restore: [direction: SwipeDirection, cardId: string];
}>();

const { getDirectionMeta } = useSettings();
const selectedDirection = ref<SwipeDirection>('up');

const activeEntries = computed(() => props.buckets[selectedDirection.value]);
const activeMeta = computed(() => getDirectionMeta(selectedDirection.value));

function getIcon(direction: SwipeDirection) {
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
</script>

<template>
  <div class="flex h-full flex-col bg-[var(--qs-surface)] text-[var(--qs-text)]">
    <!-- Section header -->
    <div class="flex items-baseline justify-between gap-4 border-b border-[var(--qs-border)] px-5 py-4">
      <h2 class="text-base font-semibold tracking-tight text-[var(--qs-text)]">Sorted piles</h2>
      <div class="flex items-center gap-2 text-xs text-[var(--qs-text-muted)] tabular-nums">
        <span>{{ totalSorted }} sorted</span>
        <span aria-hidden="true">·</span>
        <span>{{ queueLength }} in queue</span>
      </div>
    </div>

    <!-- Interactive segmented direction selector -->
    <div class="px-5 pt-4">
      <div class="grid grid-cols-4 gap-1 rounded-xl bg-[var(--qs-surface-muted)] p-1" role="tablist">
        <button
          v-for="dir in DIRECTIONS"
          :key="dir"
          type="button"
          role="tab"
          :aria-selected="selectedDirection === dir"
          class="flex min-h-[44px] flex-col items-center justify-center rounded-lg px-2 py-1.5 text-xs font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap cursor-pointer"
          :class="
            selectedDirection === dir
              ? 'bg-[var(--qs-surface)] text-[var(--qs-text)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
              : 'text-[var(--qs-text-muted)] hover:text-[var(--qs-text)]'
          "
          @click="selectedDirection = dir"
        >
          <span class="max-w-full truncate">{{ getDirectionMeta(dir).label }}</span>
          <span class="mt-0.5 font-mono text-[11px] opacity-75 tabular-nums">
            {{ buckets[dir].length }}
          </span>
        </button>
      </div>
    </div>

    <!-- Active pile subtitle -->
    <div class="flex items-center justify-between px-5 pt-4 pb-2 text-xs text-[var(--qs-text-muted)]">
      <div class="flex items-center gap-1.5">
        <component
          :is="getIcon(selectedDirection)"
          class="h-3.5 w-3.5"
          :style="{ color: activeMeta.textColor }"
        />
        <span class="font-medium text-[var(--qs-text)]">{{ activeMeta.label }}</span>
        <span aria-hidden="true">·</span>
        <span class="font-mono text-[11px] tabular-nums">Rating {{ activeMeta.rating }}</span>
        <span aria-hidden="true">·</span>
        <span>{{ activeMeta.actionHint }}</span>
      </div>
      <span class="font-mono text-[11px] text-[var(--qs-text-muted)]">Key {{ activeMeta.shortcut }}</span>
    </div>

    <!-- Sorted items list -->
    <div class="flex-1 overflow-y-auto px-5 pb-5">
      <ul v-if="activeEntries.length > 0" class="divide-y divide-[var(--qs-border)]">
        <li
          v-for="entry in activeEntries"
          :key="entry.cardBridge.id"
          class="flex items-center justify-between gap-3 py-3.5"
        >
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-[var(--qs-text)]">
              {{ entry.title }}
            </p>
            <div class="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--qs-text-muted)]">
              <span class="truncate">{{ entry.subjectName }}</span>
              <span aria-hidden="true">·</span>
              <span class="font-mono text-[11px] tabular-nums">
                #{{ String(entry.sequence).padStart(3, '0') }}
              </span>
              <template v-if="entry.summary">
                <span aria-hidden="true">·</span>
                <span class="truncate font-mono text-[11px] text-[var(--qs-text)]">
                  {{ entry.summary }}
                </span>
              </template>
            </div>
          </div>

          <button
            type="button"
            class="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--qs-text-muted)] transition-colors hover:bg-[var(--qs-surface-muted)] hover:text-[var(--qs-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap shrink-0 cursor-pointer"
            @click="emit('restore', selectedDirection, entry.cardBridge.id)"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>Return</span>
          </button>
        </li>
      </ul>

      <div
        v-else
        class="mt-6 flex flex-col items-center justify-center rounded-[var(--qs-radius)] border border-dashed border-[var(--qs-border)] px-6 py-10 text-center"
      >
        <component
          :is="getIcon(selectedDirection)"
          class="h-5 w-5 text-[var(--qs-text-muted)]"
        />
        <p class="mt-3 text-sm font-medium text-[var(--qs-text)]">
          No cards in {{ activeMeta.label }}
        </p>
        <p class="mt-1 max-w-[24ch] text-xs leading-relaxed text-[var(--qs-text-muted)]">
          Swipe a card {{ selectedDirection }} or press {{ activeMeta.shortcut }} to place it here.
        </p>
      </div>
    </div>
  </div>
</template>
