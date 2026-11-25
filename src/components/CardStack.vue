<script setup lang="ts">
import { onBeforeUnmount } from 'vue';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-vue-next';
import SwipeCard from '@/components/SwipeCard.vue';
import { useSettings } from '@/composables/useSettings';
import { useSwipeGesture } from '@/composables/useSwipeGesture';
import type { DeckCard, SortedEntry, SwipeDirection } from '@/types/card';

defineProps<{
  cards: DeckCard[];
  buckets: Record<SwipeDirection, SortedEntry[]>;
  totalSorted: number;
}>();

const emit = defineEmits<{
  sort: [direction: SwipeDirection];
  updateBridgeSummary: [cardId: string, summary: string, data?: Record<string, unknown>];
}>();

const { settings, swipeThresholdPx, getDirectionMeta } = useSettings();

const gesture = useSwipeGesture({
  thresholdPx: () => swipeThresholdPx.value,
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
      <div class="relative h-full w-full ">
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
            :is-dragging="index === 0 && gesture.isDragging.value"
            :should-mount-iframe="index <= 1"
            :active-direction="index === 0 ? gesture.activeDirection.value : null"
            :intent-progress="index === 0 ? gesture.intentProgress.value : 0"
            :show-hint="totalSorted === 0"
            @request-sort="gesture.triggerSwipe($event)"
            @update-bridge-summary="(id, summary, data) => emit('updateBridgeSummary', id, summary, data)"
          />
        </div>
      </div>


</template>
