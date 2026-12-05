<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Directory } from '@capacitor/filesystem';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  RotateCw,
} from 'lucide-vue-next';
import type { CardBridge } from '@/composables/useScroller';
import { useSettings } from '@/composables/useSettings';
import { createIframeEntryUrl, type IframeEntryHandle } from '@/services/dataServiceWorker';
import { generateBlob } from '@/services/iframeLoader';
import type { SwipeDirection } from '@/types/card';

const props = withDefaults(
  defineProps<{
    card: CardBridge;
    isTop?: boolean;
    isDragging?: boolean;
    shouldMountIframe?: boolean;
    activeDirection?: SwipeDirection | null;
    intentProgress?: number;
  }>(),
  {
    isTop: true,
    isDragging: false,
    shouldMountIframe: true,
    activeDirection: null,
    intentProgress: 0,
  },
);

const { getDirectionMeta } = useSettings();

const iframeUrl = ref<string | null>(null);
const iframeSandbox = ref<string>('allow-scripts allow-forms');
const iframeRef = ref<HTMLIFrameElement | null>(null);
const loading = ref(false);
const loadError = ref<string | null>(null);

let loadToken = 0;
let currentHandle: IframeEntryHandle | null = null;

function revokeCurrentUrl() {
  if (currentHandle) {
    currentHandle.revoke();
    currentHandle = null;
  }
  iframeUrl.value = null;
}

async function loadCardBlob() {
  if (!props.shouldMountIframe) {
    revokeCurrentUrl();
    loading.value = false;
    loadError.value = null;
    return;
  }

  const currentToken = ++loadToken;
  loading.value = true;
  loadError.value = null;
  revokeCurrentUrl();

  try {
    const blob = await generateBlob({
      directory: Directory.Data,
      path: props.card.card.versoPath,
    });

    if (currentToken !== loadToken) return;
    const handle = await createIframeEntryUrl(blob);
    if (currentToken !== loadToken) {
      handle.revoke();
      return;
    }

    currentHandle = handle;
    iframeSandbox.value = handle.sandbox;
    iframeUrl.value = handle.url;
  } catch (err) {
    if (currentToken !== loadToken) return;
    loadError.value =
      err instanceof Error ? err.message : 'Unable to load card webapp bundle.';
  } finally {
    if (currentToken === loadToken) {
      loading.value = false;
    }
  }
}

function handleIframeLoad() {
  if (iframeRef.value) {
    props.card.attachIframe(iframeRef.value);
  }
}

watch(
  () => [props.card.id, props.card.card.versoPath, props.shouldMountIframe] as const,
  () => {
    void loadCardBlob();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  loadToken += 1;
  props.card.detachIframe();
  revokeCurrentUrl();
});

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
</script>

<template>
  <article
    class="relative flex h-full w-full flex-col overflow-hidden rounded-[24px] border bg-white transition-colors duration-150"
    :class="
      isTop
        ? 'border-[#E2E2DC] shadow-[0_14px_34px_-16px_rgba(20,20,19,0.16)]'
        : 'border-[#EAEAE5]'
    "
  >
    <div class="relative flex flex-1 overflow-hidden bg-white p-3">
      <div
        v-if="loadError"
        class="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <AlertCircle class="h-6 w-6 text-[#9E2A21]" />
        <p class="max-w-[28ch] text-xs leading-relaxed text-[#63635E]">
          {{ loadError }}
        </p>
        <button
          type="button"
          class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E2E2DC] bg-[#F7F7F5] px-4 text-xs font-medium text-[#141413] transition-colors hover:bg-[#EAEAE5] cursor-pointer"
          @click="loadCardBlob"
        >
          <RotateCw class="h-3.5 w-3.5" />
          <span>Retry</span>
        </button>
      </div>

      <iframe
        v-else-if="shouldMountIframe && iframeUrl"
        ref="iframeRef"
        :src="iframeUrl"
        :title="`${card.title} card`"
        :sandbox="iframeSandbox"
        class="h-full w-full border-0 bg-white"
        :class="isTop && !isDragging ? 'pointer-events-auto' : 'pointer-events-none'"
        @load="handleIframeLoad"
      />

      <div
        v-else
        class="flex h-full w-full flex-col items-center justify-center gap-1.5 p-6 text-center"
      >
        <span class="font-display text-sm font-semibold tracking-tight text-[#2A2A28]">
          {{ card.title }}
        </span>
        <span class="font-mono text-[11px] text-[#7A7A74]">
          {{ loading ? 'Loading card…' : card.subjectName }}
        </span>
      </div>
    </div>

    <!-- High-contrast directional swipe overlay (icon + text, never color alone) -->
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