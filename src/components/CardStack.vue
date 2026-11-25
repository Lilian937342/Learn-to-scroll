<script setup lang="ts">
import { onBeforeUnmount } from 'vue';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-vue-next';
import SwipeCard from '@/components/SwipeCard.vue';
import { useSwipeGesture } from '@/composables/useSwipeGesture';
import { DIRECTION_CONFIG, type DeckCard, type SortedEntry, type SwipeDirection } from '@/types/card';

const props = defineProps<{
  cards: DeckCard[];
  buckets: Record<SwipeDirection, SortedEntry[]>;
  totalSorted: number;
}>();

const emit = defineEmits<{
  sort: [direction: SwipeDirection];
}>();

const gesture = useSwipeGesture({
  thresholdPx: 88,
  velocityThreshold: 0.52,
  exitDurationMs: 210,
  onCommit(direction) {
    emit('sort', direction);
  },
});

onBeforeUnmount(() => {
  gesture.cleanup();
});

function getDepthStyle(index: number) {
  if (index === 0) {
    return gesture.cardStyle.value;
  }

  // Smoothly promote the next card forward as the top card is dragged.
  const lift = gesture.intentProgress.value;
  const baseScale = 1 - index * 0.045;
  const baseTranslateY = index * 12;
  const scale = Math.min(1, baseScale + lift * 0.045);
  const translateY = Math.max(0, baseTranslateY - lift * 12);
  const opacity = index === 1 ? 0.96 : index === 2 ? 0.8 : 0;

  return {
    transform: `translate3d(0px, ${translateY}px, 0px) scale(${scale})`,
    opacity,
    transition: gesture.isDragging.value
      ? 'none'
      : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 220ms ease-out',
  };
}

function isZoneActive(direction: SwipeDirection) {
  return gesture.activeDirection.value === direction && gesture.intentProgress.value > 0.14;
}

defineExpose({
  triggerSwipe: gesture.triggerSwipe,
});
</script>

<template>
  <div class="flex w-full flex-col items-center justify-center">
    <!-- Top compass target: UP (Priority) -->
    <button
      type="button"
      class="mb-3 inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
      :style="
        isZoneActive('up')
          ? {
              backgroundColor: DIRECTION_CONFIG.up.softBg,
              borderColor: DIRECTION_CONFIG.up.borderColor,
              color: DIRECTION_CONFIG.up.textColor,
              transform: 'translateY(-2px)',
            }
          : undefined
      "
      :class="
        isZoneActive('up')
          ? ''
          : 'border-transparent text-[#52524E] hover:border-[#E5E5E0] hover:bg-white hover:text-[#141413]'
      "
      @click="gesture.triggerSwipe('up')"
    >
      <ArrowUp class="h-4 w-4 shrink-0" />
      <span>{{ DIRECTION_CONFIG.up.label }}</span>
      <span class="font-mono text-[11px] opacity-70 tabular-nums">{{ buckets.up.length }}</span>
    </button>

    <!-- Middle row: LEFT target + Card Pile + RIGHT target -->
    <div class="flex w-full items-center justify-center gap-3 sm:gap-6">
      <!-- Left compass target: LEFT (Skip) -->
      <button
        type="button"
        class="hidden min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl border px-3 py-2.5 text-xs font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] sm:inline-flex whitespace-nowrap shrink-0 cursor-pointer"
        :style="
          isZoneActive('left')
            ? {
                backgroundColor: DIRECTION_CONFIG.left.softBg,
                borderColor: DIRECTION_CONFIG.left.borderColor,
                color: DIRECTION_CONFIG.left.textColor,
                transform: 'translateX(-3px)',
              }
            : undefined
        "
        :class="
          isZoneActive('left')
            ? ''
            : 'border-transparent text-[#52524E] hover:border-[#E5E5E0] hover:bg-white hover:text-[#141413]'
        "
        @click="gesture.triggerSwipe('left')"
      >
        <ArrowLeft class="h-4 w-4 shrink-0" />
        <span>{{ DIRECTION_CONFIG.left.label }}</span>
        <span class="font-mono text-[11px] opacity-70 tabular-nums">{{ buckets.left.length }}</span>
      </button>

      <!-- Card Pile Viewport -->
      <div class="relative h-[430px] w-full max-w-[348px] sm:h-[468px] sm:max-w-[372px]">
        <div
          v-for="(card, index) in cards"
          :key="card.id"
          class="absolute inset-0 will-change-transform"
          :class="
            index === 0
              ? 'swipe-surface cursor-grab active:cursor-grabbing'
              : 'pointer-events-none'
          "
          :style="[getDepthStyle(index), { zIndex: cards.length - index }]"
          @pointerdown="index === 0 ? gesture.onPointerDown($event) : undefined"
          @pointermove="index === 0 ? gesture.onPointerMove($event) : undefined"
          @pointerup="index === 0 ? gesture.onPointerUp($event) : undefined"
          @pointercancel="index === 0 ? gesture.onPointerCancel($event) : undefined"
        >
          <SwipeCard
            :card="card"
            :is-top="index === 0"
            :active-direction="index === 0 ? gesture.activeDirection.value : null"
            :intent-progress="index === 0 ? gesture.intentProgress.value : 0"
            :show-hint="totalSorted === 0"
          />
        </div>
      </div>

      <!-- Right compass target: RIGHT (Keep) -->
      <button
        type="button"
        class="hidden min-h-[44px] flex-col items-center justify-center gap-1 rounded-xl border px-3 py-2.5 text-xs font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] sm:inline-flex whitespace-nowrap shrink-0 cursor-pointer"
        :style="
          isZoneActive('right')
            ? {
                backgroundColor: DIRECTION_CONFIG.right.softBg,
                borderColor: DIRECTION_CONFIG.right.borderColor,
                color: DIRECTION_CONFIG.right.textColor,
                transform: 'translateX(3px)',
              }
            : undefined
        "
        :class="
          isZoneActive('right')
            ? ''
            : 'border-transparent text-[#52524E] hover:border-[#E5E5E0] hover:bg-white hover:text-[#141413]'
        "
        @click="gesture.triggerSwipe('right')"
      >
        <ArrowRight class="h-4 w-4 shrink-0" />
        <span>{{ DIRECTION_CONFIG.right.label }}</span>
        <span class="font-mono text-[11px] opacity-70 tabular-nums">{{ buckets.right.length }}</span>
      </button>
    </div>

    <!-- Bottom compass target: DOWN (Later) -->
    <button
      type="button"
      class="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
      :style="
        isZoneActive('down')
          ? {
              backgroundColor: DIRECTION_CONFIG.down.softBg,
              borderColor: DIRECTION_CONFIG.down.borderColor,
              color: DIRECTION_CONFIG.down.textColor,
              transform: 'translateY(2px)',
            }
          : undefined
      "
      :class="
        isZoneActive('down')
          ? ''
          : 'border-transparent text-[#52524E] hover:border-[#E5E5E0] hover:bg-white hover:text-[#141413]'
      "
      @click="gesture.triggerSwipe('down')"
    >
      <ArrowDown class="h-4 w-4 shrink-0" />
      <span>{{ DIRECTION_CONFIG.down.label }}</span>
      <span class="font-mono text-[11px] opacity-70 tabular-nums">{{ buckets.down.length }}</span>
    </button>
  </div>
</template>
