<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Directory } from '@capacitor/filesystem';
import { AlertCircle, ArrowLeft, FolderArchive, RefreshCw } from 'lucide-vue-next';
import { useScroller } from '@/composables/useScroller';
import { getSubjectById } from '@/db/repositories/subjects';
import { createIframeEntryUrl, type IframeEntryHandle } from '@/services/dataServiceWorker';
import { DeckSettingsBridge } from '@/services/deckSettingsBridge';
import { generateWebappBlob, resolveDeckSettingsDir } from '@/services/iframeLoader';
import { navigateBack } from '@/services/navigation';
import {
  DEV_SERVER_ROOT,
  DEV_SERVER_SUBJECT_ID,
  readLocalDeckMetadata,
} from '@/services/sandbox';

const route = useRoute();
const router = useRouter();
const scroller = useScroller();

const subjectId = computed(() => String(route.params.subjectId ?? '').trim());
const isTestDeck = computed(() => subjectId.value === DEV_SERVER_SUBJECT_ID);

const deckName = ref('Deck Dashboard');
const iframeUrl = ref<string | null>(null);
const iframeSandbox = ref<string>('allow-scripts allow-forms allow-modals allow-popups');
const iframeRef = ref<HTMLIFrameElement | null>(null);
const loading = ref(true);
const missingSettingsApp = ref(false);
const errorMessage = ref<string | null>(null);

let activeBridge: DeckSettingsBridge | null = null;
let entryHandle: IframeEntryHandle | null = null;
let loadRunId = 0;

function parseStateJson(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function cleanupResources() {
  if (activeBridge) {
    activeBridge.dispose();
    activeBridge = null;
  }
  if (entryHandle) {
    entryHandle.revoke();
    entryHandle = null;
  }
  iframeUrl.value = null;
}

async function loadDeckSettings() {
  const currentRun = ++loadRunId;
  cleanupResources();

  loading.value = true;
  missingSettingsApp.value = false;
  errorMessage.value = null;

  const targetId = subjectId.value;
  if (!targetId) {
    errorMessage.value = 'No deck identifier was provided.';
    loading.value = false;
    return;
  }

  try {
    let resolvedRoot = '';
    let resolvedName = targetId;
    let resolvedDescription = '';
    let resolvedVersion = '1.0.0';
    let initialState: Record<string, unknown> = {};
    let liveAlgoBridge = scroller.workers.value[targetId] ?? null;

    if (targetId === DEV_SERVER_SUBJECT_ID) {
      resolvedRoot = DEV_SERVER_ROOT;
      liveAlgoBridge = scroller.testBridge.value;
      const meta = await readLocalDeckMetadata(DEV_SERVER_ROOT);
      resolvedName = meta?.name || liveAlgoBridge?.subjectName || 'Server Test Deck';
      resolvedDescription = meta?.description ?? '';
      resolvedVersion = meta?.version ?? '1.0.0';
      initialState = liveAlgoBridge ? liveAlgoBridge.getState() : (meta?.baseState ?? {});
    } else {
      const subject = await getSubjectById(targetId);
      if (currentRun !== loadRunId) return;

      if (!subject) {
        errorMessage.value = `Deck "${targetId}" could not be found in local storage.`;
        loading.value = false;
        return;
      }

      resolvedRoot = subject.root;
      resolvedName = subject.name?.trim() || subject.id;
      resolvedDescription = subject.description ?? '';
      resolvedVersion = subject.version || '1.0.0';
      initialState = parseStateJson(subject.stateJson);
    }

    if (currentRun !== loadRunId) return;
    deckName.value = resolvedName;
    if (typeof document !== 'undefined') {
      document.title = `${resolvedName} · Dashboard`;
    }

    const settingsDir = await resolveDeckSettingsDir(resolvedRoot, Directory.Data);
    if (currentRun !== loadRunId) return;

    if (!settingsDir) {
      missingSettingsApp.value = true;
      loading.value = false;
      return;
    }

    const blob = await generateWebappBlob({
      directory: Directory.Data,
      path: settingsDir,
      subjectRoot: resolvedRoot,
    });
    if (currentRun !== loadRunId) return;

    const bridge = new DeckSettingsBridge({
      subjectId: targetId,
      subjectName: resolvedName,
      description: resolvedDescription,
      version: resolvedVersion,
      rootPath: resolvedRoot,
      initialState,
      isTestDeck: targetId === DEV_SERVER_SUBJECT_ID,
      algorithmBridge: liveAlgoBridge,
      onRequestReloadQueue: async () => {
        if (scroller.currentSubject.value?.id === targetId) {
          await scroller.updateQueue();
        }
      },
    });

    const nextHandle = await createIframeEntryUrl(blob);
    if (currentRun !== loadRunId) {
      nextHandle.revoke();
      return;
    }

    activeBridge = bridge;
    entryHandle = nextHandle;
    iframeSandbox.value = `${nextHandle.sandbox} allow-modals allow-popups`;
    iframeUrl.value = nextHandle.url;
    loading.value = false;
  } catch (err) {
    if (currentRun !== loadRunId) return;
    errorMessage.value =
      err instanceof Error ? err.message : 'Unable to load this deck settings page.';
    loading.value = false;
  }
}

function handleIframeLoad() {
  if (iframeRef.value && activeBridge) {
    activeBridge.attachIframe(iframeRef.value);
  }
}

function handleBack() {
  navigateBack(router);
}

function handleKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    handleBack();
  }
}

watch(subjectId, () => {
  void loadDeckSettings();
});

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  void loadDeckSettings();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  cleanupResources();
});
</script>

<template>
  <div class="flex h-[100dvh] flex-col overflow-hidden bg-[var(--qs-bg)] text-[var(--qs-text)]">
    <!-- Sticky Top App Bar (56px, 3-zone mobile/desktop contract) -->
    <header
      class="sticky top-0 z-30 shrink-0 border-b border-[var(--qs-border)] bg-[var(--qs-bg)]/90 backdrop-blur-md pt-safe"
    >
      <div class="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8">
        <button
          type="button"
          class="-ml-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium text-[var(--qs-text)] transition-colors hover:bg-[var(--qs-surface-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap shrink-0 cursor-pointer"
          aria-label="Go back"
          @click="handleBack"
        >
          <ArrowLeft class="h-4 w-4 shrink-0" />
          <span>Back</span>
        </button>

        <div class="flex min-w-0 items-center gap-2">
          <h1 class="font-display text-base font-semibold tracking-tight text-[var(--qs-text)] truncate">
            {{ deckName }}
          </h1>
          <span v-if="isTestDeck" class="hidden text-xs font-medium text-[var(--qs-info)] sm:inline whitespace-nowrap">
            · Test deck
          </span>
        </div>

        <button
          type="button"
          :disabled="loading"
          class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--qs-border)] bg-[var(--qs-surface)] px-3.5 text-xs font-medium text-[var(--qs-text)] transition-colors hover:bg-[var(--qs-surface-muted)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap shrink-0 cursor-pointer"
          aria-label="Reload deck dashboard"
          @click="loadDeckSettings"
        >
          <RefreshCw class="h-3.5 w-3.5 shrink-0" :class="{ 'animate-spin': loading }" />
          <span>Reload</span>
        </button>
      </div>
    </header>

    <!-- Main Webapp Container -->
    <main class="relative flex min-h-0 flex-1 flex-col">
      <div
        v-if="loading"
        class="m-auto flex flex-col items-center gap-2 px-6 py-12 text-center"
      >
        <RefreshCw class="h-5 w-5 animate-spin text-[var(--qs-text-muted)]" />
        <p class="text-xs font-medium text-[var(--qs-text-muted)]">Loading deck dashboard…</p>
      </div>

      <div
        v-else-if="missingSettingsApp || errorMessage"
        class="m-auto flex max-w-md flex-col items-center rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)] px-6 py-10 text-center"
      >
        <AlertCircle v-if="errorMessage" class="h-6 w-6 text-[var(--qs-danger)]" />
        <FolderArchive v-else class="h-6 w-6 text-[var(--qs-text-muted)]" />

        <h2 class="mt-3 font-display text-base font-semibold tracking-tight text-[var(--qs-text)]">
          {{ errorMessage ? 'Dashboard unavailable' : 'No settings dashboard found' }}
        </h2>

        <p class="mt-1.5 text-xs leading-relaxed text-[var(--qs-text-muted)]">
          {{
            errorMessage
              ? errorMessage
              : 'This deck does not include a /settings folder with an index.html or app.html webapp.'
          }}
        </p>

        <button
          type="button"
          class="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--qs-accent)] px-4 text-xs font-medium text-[var(--qs-accent-text)] transition-opacity hover:opacity-90 cursor-pointer"
          @click="handleBack"
        >
          Return to Decks
        </button>
      </div>

      <iframe
        v-else-if="iframeUrl"
        ref="iframeRef"
        :src="iframeUrl"
        :title="`${deckName} dashboard`"
        :sandbox="iframeSandbox"
        class="h-full w-full flex-1 border-0 bg-[var(--qs-bg)] pb-safe"
        @load="handleIframeLoad"
      />
    </main>
  </div>
</template>
