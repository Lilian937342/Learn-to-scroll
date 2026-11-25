<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useSettings } from '@/composables/useSettings';
import { triggerBridgeHaptic } from '@/services/capacitor';
import { createIframeBridge, type IframeToHostMessage } from '@/services/iframeBridge';
import { resolveMiniAppEntryUrl, type MiniAppDescriptor } from '@/services/miniAppResolver';
import type { DeckCard, SwipeDirection } from '@/types/card';

const props = defineProps<{
  card: DeckCard;
  miniApp: MiniAppDescriptor;
  isTop: boolean;
  isDragging: boolean;
  shouldMount: boolean;
}>();

const emit = defineEmits<{
  stateChange: [summary: string, data?: Record<string, unknown>];
  requestSort: [direction: SwipeDirection];
  pong: [latencyMs: number];
}>();

const { settings } = useSettings();

const iframeRef = ref<HTMLIFrameElement | null>(null);
const resolvedUrl = ref<string | null>(null);
const loadError = ref<string | null>(null);
const isConnected = ref(false);
const pendingPingStartedAt = ref<number | null>(null);

const bridge = createIframeBridge({
  getInitPayload: () => ({
    cardId: props.card.id,
    sequence: props.card.sequence,
    title: props.card.title,
    directionLabels: {
      up: settings.directionLabels.up,
      right: settings.directionLabels.right,
      down: settings.directionLabels.down,
      left: settings.directionLabels.left,
    },
  }),
  onConnected: () => {
    isConnected.value = true;
    bridge.send({ type: 'host:active', active: props.isTop });
  },
  onMessage: (message: IframeToHostMessage) => {
    if (message.type === 'app:state') {
      emit('stateChange', message.summary, message.data);
    } else if (message.type === 'app:haptic') {
      void triggerBridgeHaptic(message.intensity);
    } else if (message.type === 'card:request-sort') {
      if (props.isTop) {
        emit('requestSort', message.direction);
      }
    } else if (message.type === 'app:pong') {
      const elapsed =
        pendingPingStartedAt.value !== null
          ? Math.max(1, Math.round(performance.now() - pendingPingStartedAt.value))
          : 1;
      pendingPingStartedAt.value = null;
      emit('pong', elapsed);
    }
  },
});

async function resolveSource() {
  loadError.value = null;
  try {
    resolvedUrl.value = await resolveMiniAppEntryUrl(props.miniApp);
  } catch {
    loadError.value = 'Unable to resolve local mini-app bundle.';
  }
}

function handleIframeLoad() {
  bridge.attach(iframeRef.value);
  bridge.connect();
}

function ping() {
  pendingPingStartedAt.value = performance.now();
  const nonce = String(Date.now());
  if (!bridge.send({ type: 'host:ping', nonce })) {
    bridge.connect();
    bridge.send({ type: 'host:ping', nonce });
  }
}

function resetApp() {
  if (!bridge.send({ type: 'host:command', command: 'reset' })) {
    bridge.connect();
    bridge.send({ type: 'host:command', command: 'reset' });
  }
}

watch(
  () => props.isTop,
  (active) => {
    if (isConnected.value) {
      bridge.send({ type: 'host:active', active });
    }
  },
);

watch(
  () => [props.miniApp.slug, props.miniApp.entryFile, props.miniApp.storage],
  () => {
    void resolveSource();
  },
  { immediate: true },
);

watch(iframeRef, (el) => {
  bridge.attach(el);
});

onMounted(() => {
  bridge.attach(iframeRef.value);
});

onBeforeUnmount(() => {
  bridge.destroy();
});

defineExpose({
  ping,
  resetApp,
});
</script>

<template>
  <div
    class="relative flex flex-1 overflow-hidden rounded-[14px] border border-[#EAEAE5] bg-[#F7F7F5]"
  >
    <div
      v-if="loadError"
      class="flex h-full w-full items-center justify-center p-4 text-center text-xs text-[#63635E]"
    >
      {{ loadError }}
    </div>

    <iframe
      v-else-if="shouldMount && resolvedUrl"
      ref="iframeRef"
      :src="resolvedUrl"
      :title="`${card.title} local mini-app`"
      sandbox="allow-scripts allow-forms"
      class="h-full w-full border-0 bg-[#F7F7F5]"
      :class="isTop && !isDragging ? 'pointer-events-auto' : 'pointer-events-none'"
      @load="handleIframeLoad"
    />

    <div
      v-else
      class="flex h-full w-full flex-col items-center justify-center gap-1 p-5 text-center text-xs text-[#7A7A74]"
    >
      <span class="font-medium text-[#2A2A28]">{{ card.title }}</span>
      <span>{{ miniApp.filesLabel }} · Local web bundle</span>
    </div>
  </div>
</template>
