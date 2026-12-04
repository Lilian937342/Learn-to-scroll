<script setup lang="ts">
import { watch } from 'vue';
import Card from '@/components/Card.vue';
import { useScroller } from '@/composables/useScroller';

const { algorithm, ready, updateQueue, queue } = useScroller();

watch(
  ready,
  async (isReady) => {
    if (isReady && algorithm.value) {
      await algorithm.value.startSession();
      await updateQueue();
    }
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex h-[100dvh] w-full items-center justify-center bg-[#F7F7F5] p-6">
    <div v-if="queue.length > 0" class="h-[520px] w-full max-w-[380px]">
      <Card :card="queue[0]" />
    </div>
    <p v-else class="text-xs text-[#63635E]">Loading card queue…</p>
  </div>
</template>