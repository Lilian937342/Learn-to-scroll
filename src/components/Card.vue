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
import { generateCardBlobs } from '@/services/iframeLoader';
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

const frontUrl = ref<string | null>(null);
const backUrl = ref<string | null>(null);
const frontSandbox = ref<string>('allow-scripts allow-forms');
const backSandbox = ref<string>('allow-scripts allow-forms');
const frontIframeRef = ref<HTMLIFrameElement | null>(null);
const backIframeRef = ref<HTMLIFrameElement | null>(null);
const hasBack = ref(false);
const isFlipped = ref(false);
const loading = ref(false);
const loadError = ref<string | null>(null);

let loadToken = 0;
let frontHandle: IframeEntryHandle | null = null;
let backHandle: IframeEntryHandle | null = null;
let unsubscribeFlip: (() => void) | null = null;

function revokeCurrentUrls() {
  if (frontHandle) {
    frontHandle.revoke();
    frontHandle = null;
  }
  if (backHandle) {
    backHandle.revoke();
    backHandle = null;
  }
  frontUrl.value = null;
  backUrl.value = null;
}

function syncFlipSubscription(card: CardBridge) {
  unsubscribeFlip?.();
  isFlipped.value = card.isFlipped;
  hasBack.value = card.hasBack;
  unsubscribeFlip = card.onFlipChange((flipped) => {
    isFlipped.value = flipped;
  });
}

async function loadCardBundle() {
  if (!props.shouldMountIframe) {
    revokeCurrentUrls();
    loading.value = false;
    loadError.value = null;
    return;
  }

  const currentToken = ++loadToken;
  loading.value = true;
  loadError.value = null;
  revokeCurrentUrls();

  try {
    const bundle = await generateCardBlobs({
      directory: Directory.Data,
      path: props.card.card.versoPath,
      subjectRoot: props.card.bridge.rootPath ?? undefined,
    });

    if (currentToken !== loadToken) return;

    const [nextFrontHandle, nextBackHandle] = await Promise.all([
      createIframeEntryUrl(bundle.front),
      bundle.back ? createIframeEntryUrl(bundle.back) : Promise.resolve(null),
    ]);

    if (currentToken !== loadToken) {
      nextFrontHandle.revoke();
      nextBackHandle?.revoke();
      return;
    }

    frontHandle = nextFrontHandle;
    backHandle = nextBackHandle;
    frontSandbox.value = nextFrontHandle.sandbox;
    backSandbox.value = nextBackHandle?.sandbox ?? 'allow-scripts allow-forms';
    frontUrl.value = nextFrontHandle.url;
    backUrl.value = nextBackHandle?.url ?? null;

    const flippable = bundle.mode === 'flip' && nextBackHandle !== null;
    hasBack.value = flippable;
    props.card.setHasBack(flippable);
    isFlipped.value = props.card.isFlipped;
  } catch (err) {
    if (currentToken !== loadToken) return;
    hasBack.value = false;
    props.card.setHasBack(false);
    loadError.value =
      err instanceof Error ? err.message : 'Unable to load card webapp bundle.';
  } finally {
    if (currentToken === loadToken) {
      loading.value = false;
    }
  }
}

function handleFrontIframeLoad() {
  if (frontIframeRef.value) {
    props.card.attachIframe(frontIframeRef.value, 'front');
  }
}

function handleBackIframeLoad() {
  if (backIframeRef.value) {
    props.card.attachIframe(backIframeRef.value, 'back');
  }
}

function handleFlipClick() {
  if (!props.isTop || !hasBack.value) return;
  props.card.toggleFlip();
}

watch(
  () => props.card,
  (nextCard, prevCard) => {
    prevCard?.detachIframe();
    syncFlipSubscription(nextCard);
  },
  { immediate: true },
);

watch(
  () => [props.card.id, props.card.card.versoPath, props.shouldMountIframe] as const,
  () => {
    void loadCardBundle();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  loadToken += 1;
  unsubscribeFlip?.();
  props.card.detachIframe();
  revokeCurrentUrls();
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

const cardSurfaceClass = computed(() =>
  props.isTop
    ? 'border-[var(--qs-border)] shadow-[0_14px_34px_-16px_rgba(0,0,0,0.22)]'
    : 'border-[var(--qs-border)]',
);

const flipperStyle = computed(() => ({
  transformStyle: 'preserve-3d' as const,
  transform: isFlipped.value ? 'rotateY(180deg)' : 'rotateY(0deg)',
  transition: 'transform 460ms cubic-bezier(0.22, 1, 0.36, 1)',
}));
</script>

<template>
  <div class="relative h-full w-full [perspective:1400px]">
    <!-- Two-Sided Full-Card 3D Flipper (entire card border, shadow, content & footer flip together) -->
    <div
      v-if="!loadError && shouldMountIframe && hasBack && frontUrl && backUrl"
      class="relative h-full w-full will-change-transform"
      :style="flipperStyle"
    >
      <!-- Front Card Face -->
      <article
        class="absolute inset-0 flex h-full w-full flex-col overflow-hidden rounded-[var(--qs-radius-lg,24px)] border bg-[var(--qs-surface)]"
        :class="cardSurfaceClass"
        :style="{
          transform: 'rotateY(0deg) translateZ(0.5px)',
          backfaceVisibility: 'hidden',
          WebkitBackfaceVisibility: 'hidden',
        }"
      >
        <div class="relative flex flex-1 overflow-hidden bg-[var(--qs-surface)] p-3 justify-center items-center">
          <iframe
            ref="frontIframeRef"
            :src="frontUrl"
            :title="`${card.title} front`"
            :sandbox="frontSandbox"
            class="h-full w-full border-0 bg-[var(--qs-surface)] overflow-hidden"
            :class="
              isTop && !isDragging && !isFlipped
                ? 'pointer-events-auto'
                : 'pointer-events-none'
            "
            @load="handleFrontIframeLoad"
          ></iframe>
        </div>

        <button
          type="button"
          class="flex min-h-[44px] w-full shrink-0 items-center justify-between border-t border-[var(--qs-border)] bg-[var(--qs-surface-muted)] px-4 text-xs text-[var(--qs-text-muted)] transition-colors hover:text-[var(--qs-text)] cursor-pointer"
          :aria-pressed="false"
          aria-label="Flip to back side"
          @pointerdown.stop
          @click.stop="handleFlipClick"
        >
          <span class="font-mono text-[11px] tracking-wide uppercase">Front</span>
          <span class="inline-flex items-center gap-1.5 font-medium">
            <RotateCw class="h-3.5 w-3.5" />
            <span>Tap to flip</span>
          </span>
        </button>
      </article>

      <!-- Back Card Face -->
      <article
        class="absolute inset-0 flex h-full w-full flex-col overflow-hidden rounded-[var(--qs-radius-lg,24px)] border bg-[var(--qs-surface)]"
        :class="cardSurfaceClass"
        :style="{
          transform: 'rotateY(180deg) translateZ(0.5px)',
          backfaceVisibility: 'hidden',
          WebkitBackfaceVisibility: 'hidden',
        }"
      >
        <div class="relative flex flex-1 overflow-hidden bg-[var(--qs-surface)] p-3 justify-center items-center">
          <iframe
            ref="backIframeRef"
            :src="backUrl"
            :title="`${card.title} back`"
            :sandbox="backSandbox"
            class="h-full w-full border-0 bg-[var(--qs-surface)] overflow-hidden"
            :class="
              isTop && !isDragging && isFlipped
                ? 'pointer-events-auto'
                : 'pointer-events-none'
            "
            @load="handleBackIframeLoad"
          ></iframe>
        </div>

        <button
          type="button"
          class="flex min-h-[44px] w-full shrink-0 items-center justify-between border-t border-[var(--qs-border)] bg-[var(--qs-surface-muted)] px-4 text-xs text-[var(--qs-text-muted)] transition-colors hover:text-[var(--qs-text)] cursor-pointer"
          :aria-pressed="true"
          aria-label="Show front side"
          @pointerdown.stop
          @click.stop="handleFlipClick"
        >
          <span class="font-mono text-[11px] tracking-wide uppercase">Back</span>
          <span class="inline-flex items-center gap-1.5 font-medium">
            <RotateCw class="h-3.5 w-3.5 rotate-180" />
            <span>Flip to front</span>
          </span>
        </button>
      </article>
    </div>

    <!-- Single-Sided Card / Loading / Error State -->
    <article
      v-else
      class="relative flex h-full w-full flex-col overflow-hidden rounded-[var(--qs-radius-lg,24px)] border bg-[var(--qs-surface)] transition-colors duration-150"
      :class="cardSurfaceClass"
    >
      <div class="relative flex flex-1 overflow-hidden bg-[var(--qs-surface)] p-3 justify-center items-center">
        <div
          v-if="loadError"
          class="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center"
        >
          <AlertCircle class="h-6 w-6 text-[var(--qs-danger)]" />
          <p class="max-w-[28ch] text-xs leading-relaxed text-[var(--qs-text-muted)]">
            {{ loadError }}
          </p>
          <button
            type="button"
            class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--qs-border)] bg-[var(--qs-bg)] px-4 text-xs font-medium text-[var(--qs-text)] transition-colors hover:bg-[var(--qs-surface-muted)] cursor-pointer"
            @click.stop="loadCardBundle"
          >
            <RotateCw class="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>

        <iframe
          v-else-if="shouldMountIframe && frontUrl"
          ref="frontIframeRef"
          :src="frontUrl"
          :title="`${card.title} card`"
          :sandbox="frontSandbox"
          class="h-full w-full border-0 bg-[var(--qs-surface)] overflow-hidden"
          :class="isTop && !isDragging ? 'pointer-events-auto' : 'pointer-events-none'"
          @load="handleFrontIframeLoad"
        />

        <div
          v-else
          class="flex h-full w-full flex-col items-center justify-center gap-1.5 p-6 text-center"
        >
          <span class="font-display text-sm font-semibold tracking-tight text-[var(--qs-text)]">
            {{ card.title }}
          </span>
          <span class="font-mono text-[11px] text-[var(--qs-text-muted)]">
            {{ loading ? 'Loading card…' : card.subjectName }}
          </span>
        </div>
      </div>
    </article>

    <!-- High-contrast directional swipe overlay (stays un-mirrored above the 3D flipper) -->
    <div
      v-if="isTop && activeMeta && stampOpacity > 0"
      class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[var(--qs-radius-lg,24px)] transition-opacity duration-75"
      :style="{
        opacity: stampOpacity,
        backgroundColor: `${activeMeta.softBg}E6`,
      }"
    >
      <div
        class="flex items-center gap-2.5 rounded-2xl border bg-[var(--qs-surface)] px-5 py-3 shadow-sm"
        :style="{
          borderColor: activeMeta.borderColor,
          color: activeMeta.textColor,
        }"
      >
        <component :is="directionIcon" class="h-5 w-5 shrink-0" :stroke-width="2.25" />
        <span class="font-display text-lg font-semibold tracking-tight whitespace-nowrap">
          {{ activeMeta.label }}
        </span>
        <span class="font-mono text-xs opacity-65 tabular-nums">
          {{ activeMeta.rating }}
        </span>
      </div>
    </div>
  </div>
</template>
