<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  GripHorizontal,
  Layers,
  Radio,
  RotateCcw,
} from 'lucide-vue-next';
import MiniAppFrame from '@/components/MiniAppFrame.vue';
import { useSettings } from '@/composables/useSettings';
import type { DeckCard, SwipeDirection } from '@/types/card';

const props = defineProps<{
  card: DeckCard;
  isTop: boolean;
  isDragging?: boolean;
  shouldMountIframe?: boolean;
  activeDirection: SwipeDirection | null;
  intentProgress: number;
  showHint?: boolean;
}>();

const emit = defineEmits<{
  requestSort: [direction: SwipeDirection];
  updateBridgeSummary: [cardId: string, summary: string, data?: Record<string, unknown>];
}>();

const { getDirectionMeta } = useSettings();
const imageFailed = ref(false);
const bridgeStatus = ref<string>(props.card.bridgeSummary ?? 'Connecting…');
const miniAppRef = ref<{ ping: () => void; resetApp: () => void } | null>(null);

watch(
  () => props.card.id,
  () => {
    imageFailed.value = false;
    bridgeStatus.value = props.card.bridgeSummary ?? 'Connecting…';
  },
);

const sequenceLabel = computed(() => String(props.card.sequence).padStart(3, '0'));

const activeMeta = computed(() =>
  props.activeDirection ? getDirectionMeta(props.activeDirection) : null,
);

const stampOpacity = computed(() => {
  if (!props.isTop || !props.activeDirection) return 0;
  return Math.min(1, Math.max(0, (props.intentProgress - 0.14) / 0.55));
});

const directionIcon = computed(() => {
  switch (props.activeDirection) {
    case 'up':
      return ArrowUp;
    case 'right':
      return ArrowRight;
    case 'down':
      return ArrowDown;
    case 'left':
      return ArrowLeft;
    default:
      return null;
  }
});

function handleMiniAppState(summary: string, data?: Record<string, unknown>) {
  bridgeStatus.value = summary;
  emit('updateBridgeSummary', props.card.id, summary, data);
}

function handleMiniAppPong(latencyMs: number) {
  bridgeStatus.value = `Pong · ${latencyMs}ms`;
}

function handlePingClick() {
  miniAppRef.value?.ping();
}

function handleResetClick() {
  miniAppRef.value?.resetApp();
}
</script>

<template>
  <article
    class="relative flex h-full w-full flex-col overflow-hidden rounded-[24px] border bg-white p-4 transition-colors duration-150 sm:p-5"
    :class="
      isTop
        ? 'border-[#E2E2DC] shadow-[0_14px_34px_-16px_rgba(20,20,19,0.16)]'
        : 'border-[#EAEAE5]'
    "
  >
    <!-- Mini-App Card Mode -->
    <template v-if="card.miniApp">
      <!-- Dedicated top drag handle bar (always draggable in 4 directions) -->
      <div class="pb-3">
        <div class="flex items-center justify-between gap-3 text-xs text-[#63635E]">
          <div class="flex min-w-0 items-center gap-1.5 truncate">
            <GripHorizontal class="h-3.5 w-3.5 shrink-0 text-[#8A8A84]" aria-hidden="true" />
            <span class="font-medium text-[#2A2A28]">{{ card.category }}</span>
            <span aria-hidden="true">·</span>
            <span class="truncate">{{ card.miniApp.filesLabel }}</span>
          </div>
          <span class="shrink-0 font-mono text-[11px] font-medium text-[#7A7A74] tabular-nums">
            #{{ sequenceLabel }}
          </span>
        </div>

        <h2
          class="mt-1.5 truncate text-lg font-semibold leading-tight tracking-[-0.015em] text-[#141413]"
        >
          {{ card.title }}
        </h2>
      </div>

      <!-- Sandboxed multi-file local webapp iframe -->
      <MiniAppFrame
        ref="miniAppRef"
        :card="card"
        :mini-app="card.miniApp"
        :is-top="isTop"
        :is-dragging="Boolean(isDragging)"
        :should-mount="Boolean(shouldMountIframe)"
        @state-change="handleMiniAppState"
        @request-sort="emit('requestSort', $event)"
        @pong="handleMiniAppPong"
      />

      <!-- Bottom drag bar + live Host <-> Iframe bridge controls -->
      <div class="mt-3 flex items-center justify-between gap-2 pt-1">
        <span class="min-w-0 truncate font-mono text-[11px] text-[#52524E] tabular-nums">
          {{ bridgeStatus }}
        </span>

        <div class="flex items-center gap-1 shrink-0" @pointerdown.stop>
          <button
            type="button"
            class="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[#52524E] transition-colors hover:bg-[#F1F1ED] hover:text-[#141413] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap cursor-pointer"
            title="Send ping message to iframe"
            @click="handlePingClick"
          >
            <Radio class="h-3.5 w-3.5" />
            <span>Ping</span>
          </button>

          <button
            type="button"
            class="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[#52524E] transition-colors hover:bg-[#F1F1ED] hover:text-[#141413] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap cursor-pointer"
            title="Send reset command to iframe"
            @click="handleResetClick"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>
    </template>

    <!-- Standard Editorial / Photography Card Mode -->
    <template v-else>
      <div class="flex items-center justify-between gap-3 text-xs text-[#63635E]">
        <div class="flex min-w-0 items-center gap-1.5 truncate">
          <span class="font-medium text-[#2A2A28]">{{ card.category }}</span>
          <span aria-hidden="true">·</span>
          <span class="truncate">{{ card.source }}</span>
          <span aria-hidden="true">·</span>
          <span class="shrink-0">{{ card.readTime }}</span>
        </div>
        <span class="shrink-0 font-mono text-[11px] font-medium text-[#7A7A74] tabular-nums">
          #{{ sequenceLabel }}
        </span>
      </div>

      <div
        v-if="card.imageUrl"
        class="relative mt-4 aspect-[4/3] w-full overflow-hidden rounded-[14px]"
        :style="{ backgroundColor: card.accentTone }"
      >
        <img
          v-if="!imageFailed"
          :src="card.imageUrl"
          :alt="card.imageAlt || card.title"
          referrerpolicy="no-referrer"
          draggable="false"
          class="pointer-events-none h-full w-full select-none object-cover"
          @error="imageFailed = true"
        />
        <div
          v-else
          class="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-[#52524E]"
        >
          <Layers class="h-6 w-6 opacity-60" />
          <span class="text-xs font-medium">{{ card.category }}</span>
        </div>
      </div>

      <div
        v-else
        class="mt-4 flex flex-1 flex-col justify-between rounded-[14px] p-5"
        :style="{ backgroundColor: card.accentTone }"
      >
        <span class="font-mono text-xs text-[#52524E] tabular-nums">
          Note {{ sequenceLabel }}
        </span>
        <h2
          class="mt-6 text-2xl font-semibold leading-[1.2] tracking-[-0.02em] text-[#141413] text-balance"
        >
          {{ card.title }}
        </h2>
      </div>

      <div class="mt-4 flex flex-1 flex-col justify-between">
        <div>
          <h2
            v-if="card.imageUrl"
            class="text-xl font-semibold leading-[1.25] tracking-[-0.015em] text-[#141413] text-balance"
          >
            {{ card.title }}
          </h2>
          <p
            class="text-[15px] leading-[1.55] text-[#52524E]"
            :class="card.imageUrl ? 'mt-2' : 'mt-1'"
          >
            {{ card.summary }}
          </p>
        </div>

        <div
          v-if="showHint && isTop"
          class="mt-4 border-t border-[#F0F0EC] pt-3 text-xs text-[#7A7A74]"
        >
          Drag card up, right, down, or left to sort
        </div>
      </div>
    </template>

    <!-- High-contrast directional intent overlay (icon + text, never color alone) -->
    <div
      v-if="isTop && activeMeta && stampOpacity > 0"
      class="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[24px] transition-opacity duration-75"
      :style="{
        opacity: stampOpacity,
        backgroundColor: `${activeMeta.softBg}E6`,
      }"
    >
      <div
        class="flex items-center gap-2.5 rounded-2xl border bg-white px-5 py-3 shadow-sm"
        :style="{
          borderColor: activeMeta.borderColor,
          color: activeMeta.textColor,
        }"
      >
        <component :is="directionIcon" class="h-5 w-5 shrink-0" :stroke-width="2.25" />
        <span class="font-display text-lg font-semibold tracking-tight whitespace-nowrap">
          {{ activeMeta.label }}
        </span>
      </div>
    </div>
  </article>
</template>
