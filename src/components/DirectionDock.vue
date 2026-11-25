<script setup lang="ts">
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Undo2 } from 'lucide-vue-next';
import { DIRECTION_CONFIG, type SwipeDirection } from '@/types/card';

defineProps<{
  canUndo: boolean;
}>();

const emit = defineEmits<{
  sort: [direction: SwipeDirection];
  undo: [];
}>();
</script>

<template>
  <div
    class="mx-auto flex w-full max-w-[420px] items-center justify-between gap-2 rounded-2xl border border-[#E5E5E0] bg-white p-2"
    role="toolbar"
    aria-label="Sort controls"
  >
    <button
      type="button"
      class="flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[#B91C1C] transition-colors duration-150 hover:bg-[#FEF2F2] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
      :aria-label="`Sort left: ${DIRECTION_CONFIG.left.label}`"
      @click="emit('sort', 'left')"
    >
      <ArrowLeft class="h-4 w-4 shrink-0" />
      <span>{{ DIRECTION_CONFIG.left.label }}</span>
    </button>

    <button
      type="button"
      class="flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[#B45309] transition-colors duration-150 hover:bg-[#FFFBEB] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
      :aria-label="`Sort down: ${DIRECTION_CONFIG.down.label}`"
      @click="emit('sort', 'down')"
    >
      <ArrowDown class="h-4 w-4 shrink-0" />
      <span>{{ DIRECTION_CONFIG.down.label }}</span>
    </button>

    <button
      type="button"
      class="flex min-h-[46px] min-w-[46px] items-center justify-center rounded-xl border border-[#EAEAE5] bg-[#F7F7F5] text-[#141413] transition-all duration-150 hover:bg-[#EFEFEA] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] shrink-0 cursor-pointer"
      :disabled="!canUndo"
      aria-label="Undo last sort"
      title="Undo last sort (Z)"
      @click="emit('undo')"
    >
      <Undo2 class="h-4 w-4" />
    </button>

    <button
      type="button"
      class="flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[#1D4ED8] transition-colors duration-150 hover:bg-[#EFF6FF] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
      :aria-label="`Sort up: ${DIRECTION_CONFIG.up.label}`"
      @click="emit('sort', 'up')"
    >
      <ArrowUp class="h-4 w-4 shrink-0" />
      <span>{{ DIRECTION_CONFIG.up.label }}</span>
    </button>

    <button
      type="button"
      class="flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[#047857] transition-colors duration-150 hover:bg-[#ECFDF5] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
      :aria-label="`Sort right: ${DIRECTION_CONFIG.right.label}`"
      @click="emit('sort', 'right')"
    >
      <ArrowRight class="h-4 w-4 shrink-0" />
      <span>{{ DIRECTION_CONFIG.right.label }}</span>
    </button>
  </div>
</template>
