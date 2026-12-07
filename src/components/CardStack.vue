<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import Card from '@/components/Card.vue';
import { onCardRequestedSwipe, type CardBridge } from '@/composables/useScroller';
import { useSettings } from '@/composables/useSettings';
import { useSwipeGesture } from '@/composables/useSwipeGesture';
import type { SwipeDirection } from '@/types/card';

const props = defineProps<{
  cards: CardBridge[];
}>();

const emit = defineEmits<{
  sort: [direction: SwipeDirection];
}>();

const { swipeThresholdPx } = useSettings();

const gesture = useSwipeGesture({
  thresholdPx: () => swipeThresholdPx.value,
  velocityThreshold: 0.52,
  exitDurationMs: 210,
  onCommit(direction) {
    emit('sort', direction);
  },
  onTap() {
    props.cards[0]?.toggleFlip();
  },
});

let unsubscribeCardSwipe: (() => void) | null = null;

onMounted(() => {
  unsubscribeCardSwipe = onCardRequestedSwipe((direction, cardBridge) => {
    const top = props.cards[0];
    if (top && top.id === cardBridge.id) {
      gesture.triggerSwipe(direction);
    }
  });
});

onBeforeUnmount(() => {
  unsubscribeCardSwipe?.();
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

defineExpose({
  triggerSwipe: gesture.triggerSwipe,
  flipTopCard: () => props.cards[0]?.toggleFlip() ?? false,
});
</script>

<template>
  <div class="relative h-full w-full">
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
      <Card
        :card="card"
        :is-top="index === 0"
        :is-dragging="index === 0 && gesture.isDragging.value"
        :should-mount-iframe="index <= 1"
        :active-direction="index === 0 ? gesture.activeDirection.value : null"
        :intent-progress="index === 0 ? gesture.intentProgress.value : 0"
      />
    </div>
  </div>
</template>
