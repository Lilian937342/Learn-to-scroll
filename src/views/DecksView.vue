<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  FileArchive,
  FolderArchive,
  Loader2,
  Play,
  RefreshCw,
  RotateCw,
  Server,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next';
import {
  DeckValidationError,
  useImportJobs,
} from '@/composables/useImportJobs';
import { useScroller } from '@/composables/useScroller';
import { useSettings } from '@/composables/useSettings';
import {
  listAllSubjectsWithSessions,
  removeSubjectById,
  updateSubjectParams,
  type SubjectWithSessions,
} from '@/db/repositories/subjects';
import { hasDeckSettingsApp } from '@/services/iframeLoader';
import { navigateBack } from '@/services/navigation';
import {
  DEV_SERVER_ROOT,
  DEV_SERVER_SUBJECT_ID,
  hasPulledServerDeck,
  pullDeckFromServer,
  removeSubjectDirectory,
  seedBuiltInSampleDeck,
} from '@/services/sandbox';

const router = useRouter();
const scroller = useScroller();
const { settings, setDevServerUrl } = useSettings();
const importJobs = useImportJobs();

const subjects = ref<SubjectWithSessions[]>([]);
const busy = ref(false);
const importingZip = ref(false);
const pullingServer = ref(false);
const startingTest = ref(false);
const isDragOver = ref(false);
const overwriteExistingDeck = ref(true);
const includeServerMedia = ref(true);
const serverDeckReady = ref(false);
const serverDeckHasSettings = ref(false);

const fileInputRef = ref<HTMLInputElement | null>(null);
const notice = ref<string | null>(null);
const viewError = ref<string | null>(null);
const validationErrors = ref<string[]>([]);
const expandedStateIds = reactive<Record<string, boolean>>({});
const reloadingIds = reactive<Record<string, boolean>>({});
const hasSettingsById = reactive<Record<string, boolean>>({});

const activeSubjects = computed(() => subjects.value.filter((s) => s.excluded === 0));

const totalTimeProportion = computed(() =>
  activeSubjects.value.reduce((acc, s) => acc + Math.max(0, s.timeProportion), 0),
);

const totalSessionProportion = computed(() =>
  activeSubjects.value.reduce((acc, s) => acc + Math.max(0, s.sessionProportion), 0),
);

function timeSharePercent(subject: SubjectWithSessions): number {
  if (subject.excluded !== 0) return 0;
  const total = totalTimeProportion.value;
  if (total <= 0) {
    return activeSubjects.value.length > 0 ? Math.round(100 / activeSubjects.value.length) : 0;
  }
  return Math.round((Math.max(0, subject.timeProportion) / total) * 100);
}

function sessionSharePercent(subject: SubjectWithSessions): number {
  if (subject.excluded !== 0) return 0;
  const total = totalSessionProportion.value;
  if (total <= 0) {
    return activeSubjects.value.length > 0 ? Math.round(100 / activeSubjects.value.length) : 0;
  }
  return Math.round((Math.max(0, subject.sessionProportion) / total) * 100);
}

function syncAlgoParamsFromSubjects() {
  const algo = scroller.algorithm.value;
  if (!algo) return;
  const byId = new Map(subjects.value.map((s) => [s.id, s]));
  for (const poolItem of algo.pool) {
    const updated = byId.get(poolItem.id);
    if (!updated) continue;
    poolItem.sessionDurationMs = updated.sessionDurationMs;
    poolItem.timeProportion = updated.timeProportion;
    poolItem.sessionProportion = updated.sessionProportion;
    poolItem.lambda = updated.lambda;
  }
  algo.computeDebts();
}

function handleBack() {
  navigateBack(router);
}

async function refreshSubjects() {
  try {
    viewError.value = null;
    const [allSubjects, hasServerDeck, serverHasSettings] = await Promise.all([
      listAllSubjectsWithSessions(),
      hasPulledServerDeck(),
      hasDeckSettingsApp(DEV_SERVER_ROOT),
    ]);
    subjects.value = allSubjects;
    serverDeckReady.value = hasServerDeck;
    serverDeckHasSettings.value = hasServerDeck && serverHasSettings;

    const settingsChecks = await Promise.all(
      allSubjects.map(async (subject) => [subject.id, await hasDeckSettingsApp(subject.root)] as const),
    );
    for (const [id, available] of settingsChecks) {
      hasSettingsById[id] = available;
    }
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Unable to load subjects from SQLite.';
  }
}

function openDeckSettings(subjectId: string) {
  void router.push({ name: 'deck-settings', params: { subjectId } });
}

function openZipPicker() {
  fileInputRef.value?.click();
}

async function processZipFile(file: File | null | undefined) {
  if (!file) return;

  importingZip.value = true;
  viewError.value = null;
  validationErrors.value = [];
  notice.value = null;

  try {
    const result = await importJobs.importDeckFromZip(file, {
      overwrite: overwriteExistingDeck.value,
    });
    await refreshSubjects();

    if (!scroller.isTestSession.value) {
      await scroller.initSubjects();
      await scroller.startSessionAndLoadQueue(true);
    }

    const verb = result.overwritten ? 'Overwrote' : 'Imported';
    notice.value =
      result.mediaTotal > 0
        ? `${verb} "${result.name}" (${result.coreFileCount} core files). Importing ${result.mediaTotal} media files in the background.`
        : `${verb} "${result.name}" (${result.coreFileCount} files) and ready to study.`;
  } catch (err) {
    if (err instanceof DeckValidationError) {
      validationErrors.value = err.reasons;
    } else {
      viewError.value = err instanceof Error ? err.message : 'Failed to import .zip deck.';
    }
  } finally {
    importingZip.value = false;
    if (fileInputRef.value) {
      fileInputRef.value.value = '';
    }
  }
}

function handleFileInputChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  void processZipFile(file);
}

function handleDrop(event: DragEvent) {
  isDragOver.value = false;
  const file = event.dataTransfer?.files?.[0];
  void processZipFile(file);
}

async function handlePullFromServer(): Promise<boolean> {
  pullingServer.value = true;
  viewError.value = null;
  validationErrors.value = [];
  notice.value = null;

  try {
    const result = await pullDeckFromServer(settings.devServerUrl, {
      includeMedia: includeServerMedia.value,
    });
    setDevServerUrl(result.serverUrl);
    serverDeckReady.value = true;
    serverDeckHasSettings.value = await hasDeckSettingsApp(DEV_SERVER_ROOT);

    notice.value =
      result.mediaJobId && result.mediaFileCount > 0
        ? `Pulled ${result.coreFileCount} core files from server. Syncing ${result.mediaFileCount} media files in the background.`
        : `Pulled ${result.coreFileCount} core files from ${result.serverUrl}. Ready for a test session.`;
    return true;
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Failed to pull deck from server.';
    return false;
  } finally {
    pullingServer.value = false;
  }
}

async function handleStartTestSession() {
  startingTest.value = true;
  viewError.value = null;
  validationErrors.value = [];
  notice.value = null;

  try {
    if (!serverDeckReady.value) {
      const pulled = await handlePullFromServer();
      if (!pulled) return;
    }

    await scroller.startTestSession(settings.devServerUrl);
    await router.push({ name: 'deck' });
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Failed to start test session.';
  } finally {
    startingTest.value = false;
  }
}

async function handleExitTestSession() {
  busy.value = true;
  viewError.value = null;
  notice.value = null;
  try {
    await scroller.exitTestSession();
    await refreshSubjects();
    notice.value = 'Exited dev server test session and resumed regular decks.';
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Failed to exit test session.';
  } finally {
    busy.value = false;
  }
}

async function rebuildRuntimeAndQueue() {
  busy.value = true;
  viewError.value = null;
  notice.value = null;
  try {
    if (scroller.isTestSession.value) {
      await scroller.exitTestSession();
    } else {
      await scroller.initSubjects();
      await scroller.startSessionAndLoadQueue(true);
    }
    await refreshSubjects();
    notice.value = `Session rebuilt with ${scroller.queueLength.value} cards queued.`;
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Failed to rebuild session queue.';
  } finally {
    busy.value = false;
  }
}

async function handleRestoreBuiltInSample() {
  busy.value = true;
  viewError.value = null;
  notice.value = null;
  try {
    await seedBuiltInSampleDeck();
    if (!scroller.isTestSession.value) {
      await scroller.initSubjects();
      await scroller.startSessionAndLoadQueue(true);
    }
    await refreshSubjects();
    notice.value = 'Built-in sample deck restored.';
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Failed to restore sample deck.';
  } finally {
    busy.value = false;
  }
}

async function handleToggleExcluded(subject: SubjectWithSessions) {
  const nextExcluded = subject.excluded === 0 ? 1 : 0;
  subject.excluded = nextExcluded;
  try {
    await updateSubjectParams(subject.id, { excluded: nextExcluded });
    if (!scroller.isTestSession.value) {
      await scroller.initSubjects();
      await scroller.startSessionAndLoadQueue(true);
    }
    await refreshSubjects();
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Could not update subject status.';
  }
}

function applySessionMinutesPreview(subject: SubjectWithSessions, event: Event) {
  const minutes = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  subject.sessionDurationMs = Math.round(minutes * 60_000);
}

async function handleSessionMinutesChange(subject: SubjectWithSessions, event: Event) {
  const minutes = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  const durationMs = Math.round(minutes * 60_000);
  subject.sessionDurationMs = durationMs;
  syncAlgoParamsFromSubjects();
  try {
    await updateSubjectParams(subject.id, { sessionDurationMs: durationMs });
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Could not update session duration.';
  }
}

function rebalanceShare(
  subject: SubjectWithSessions,
  field: 'timeProportion' | 'sessionProportion',
  rawPercent: number,
) {
  if (!Number.isFinite(rawPercent) || subject.excluded !== 0) return;
  const active = activeSubjects.value;
  if (active.length <= 1) {
    subject[field] = 1;
    syncAlgoParamsFromSubjects();
    return;
  }

  const clampedPercent = Math.max(0, Math.min(100, Math.round(rawPercent)));
  const targetFrac = clampedPercent / 100;
  const remainingFrac = Math.max(0, 1 - targetFrac);
  const others = active.filter((s) => s.id !== subject.id);
  const otherSum = others.reduce((acc, s) => acc + Math.max(0, s[field]), 0);

  subject[field] = Number(targetFrac.toFixed(4));
  for (const other of others) {
    if (otherSum > 0) {
      other[field] = Number(((Math.max(0, other[field]) / otherSum) * remainingFrac).toFixed(4));
    } else {
      other[field] = Number((remainingFrac / others.length).toFixed(4));
    }
  }
  syncAlgoParamsFromSubjects();
}

function handleShareInput(
  subject: SubjectWithSessions,
  field: 'timeProportion' | 'sessionProportion',
  event: Event,
) {
  const value = Number((event.target as HTMLInputElement).value);
  rebalanceShare(subject, field, value);
}

async function handleShareChange(
  subject: SubjectWithSessions,
  field: 'timeProportion' | 'sessionProportion',
  event: Event,
) {
  const value = Number((event.target as HTMLInputElement).value);
  rebalanceShare(subject, field, value);
  try {
    await Promise.all(
      activeSubjects.value.map((s) => updateSubjectParams(s.id, { [field]: s[field] })),
    );
  } catch (err) {
    viewError.value =
      err instanceof Error
        ? err.message
        : `Could not update ${field === 'timeProportion' ? 'time' : 'session'} share.`;
  }
}

async function handleEqualizeShares() {
  const active = activeSubjects.value;
  if (active.length < 2) return;
  const equal = Number((1 / active.length).toFixed(4));
  for (const subject of active) {
    subject.timeProportion = equal;
    subject.sessionProportion = equal;
  }
  syncAlgoParamsFromSubjects();
  try {
    await Promise.all(
      active.map((s) =>
        updateSubjectParams(s.id, {
          timeProportion: equal,
          sessionProportion: equal,
        }),
      ),
    );
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Could not equalize subject shares.';
  }
}

function applyLambdaPreview(subject: SubjectWithSessions, event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(value)) return;
  subject.lambda = Math.min(1, Math.max(0, value));
}

async function handleLambdaChange(subject: SubjectWithSessions, event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(value)) return;
  const clamped = Math.min(1, Math.max(0, value));
  subject.lambda = clamped;
  syncAlgoParamsFromSubjects();
  try {
    await updateSubjectParams(subject.id, { lambda: clamped });
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Could not update lambda weight.';
  }
}

async function handleReloadWorker(subjectId: string) {
  const bridge = scroller.workers.value[subjectId];
  if (!bridge) return;
  reloadingIds[subjectId] = true;
  viewError.value = null;
  try {
    await bridge.reload({ resetAttempts: true });
    if (!scroller.isTestSession.value && scroller.currentSubject.value?.id === subjectId) {
      await scroller.updateQueue();
    }
    notice.value = `Reloaded worker for ${bridge.subjectName}.`;
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Worker reload failed.';
  } finally {
    reloadingIds[subjectId] = false;
  }
}

async function handleRemoveSubject(subject: SubjectWithSessions) {
  busy.value = true;
  viewError.value = null;
  try {
    importJobs.cancelJobsForDeck(subject.id);
    await removeSubjectById(subject.id);
    await removeSubjectDirectory(subject.root);
    if (!scroller.isTestSession.value) {
      await scroller.initSubjects();
      await scroller.startSessionAndLoadQueue(true);
    }
    await refreshSubjects();
    notice.value = `Removed ${subject.name || subject.id}.`;
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Could not remove subject.';
  } finally {
    busy.value = false;
  }
}

function toggleStateInspector(subjectId: string) {
  expandedStateIds[subjectId] = !expandedStateIds[subjectId];
}

function formatStateJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw || '{}';
  }
}

function formatTotalStudyMinutes(subject: SubjectWithSessions): string {
  const totalMs = subject.sessions.reduce((acc, session) => acc + session.durationMs, 0);
  const minutes = totalMs / 60_000;
  return `${minutes.toFixed(1)} min`;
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

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  void refreshSubjects();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <div class="flex min-h-[100dvh] max-h-[100dvh] flex-col overflow-auto bg-[var(--qs-bg)] text-[var(--qs-text)]">
    <!-- Sticky Top App Bar -->
    <header
      class="sticky top-0 z-30 border-b border-[var(--qs-border)] bg-[var(--qs-bg)]/90 backdrop-blur-md pt-safe"
    >
      <div class="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8">
        <button
          type="button"
          class="-ml-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium text-[var(--qs-text)] transition-colors hover:bg-[var(--qs-surface-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap shrink-0 cursor-pointer"
          aria-label="Go back to card pile"
          @click="handleBack"
        >
          <ArrowLeft class="h-4 w-4 shrink-0" />
          <span>Back</span>
        </button>

        <h1 class="font-display text-base font-semibold tracking-tight text-[var(--qs-text)] truncate">
          Decks
        </h1>

        <button
          type="button"
          :disabled="busy || scroller.loading.value"
          class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--qs-accent)] px-3.5 text-xs font-medium text-[var(--qs-accent-text)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap shrink-0 cursor-pointer"
          @click="rebuildRuntimeAndQueue"
        >
          <RefreshCw
            class="h-3.5 w-3.5 shrink-0"
            :class="{ 'animate-spin': busy || scroller.loading.value }"
          />
          <span>Rebuild queue</span>
        </button>
      </div>
    </header>

    <!-- Main 2-column Desktop / Single-column Mobile Layout -->
    <main
      class="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-8 px-4 py-6 pb-safe sm:px-8 sm:py-8 lg:grid-cols-[390px_1fr] lg:items-start"
    >
      <!-- Left Column: .zip Deck Import & Dev Server Testing -->
      <div class="flex flex-col gap-7">
        <!-- Section 1: Import .zip Deck -->
        <section aria-labelledby="section-import-zip">
          <div class="pb-3">
            <h2 id="section-import-zip" class="text-sm font-semibold tracking-tight text-[var(--qs-text)]">
              Import deck archive
            </h2>
            <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
              Validates the package structure, installs core files immediately, and extracts large media folders in the background.
            </p>
          </div>

          <div class="rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)] p-5">
            <input
              ref="fileInputRef"
              type="file"
              accept=".zip,application/zip,application/x-zip-compressed"
              class="sr-only"
              @change="handleFileInputChange"
            />

            <div
              class="flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-6 text-center transition-colors"
              :class="
                isDragOver
                  ? 'border-[var(--qs-accent)] bg-[var(--qs-surface-muted)]'
                  : 'border-[var(--qs-border)] bg-[var(--qs-bg)]'
              "
              @dragover.prevent="isDragOver = true"
              @dragleave.prevent="isDragOver = false"
              @drop.prevent="handleDrop"
            >
              <FileArchive class="h-5 w-5 text-[var(--qs-text-muted)]" />
              <p class="mt-2.5 text-xs font-medium text-[var(--qs-text)]">
                Drop a .zip deck here or browse files
              </p>
              <p class="mt-1 font-mono text-[11px] leading-relaxed text-[var(--qs-text-muted)]">
                metadata.json · algorithm.js · *.sqlite / *.db · models/ · media/ · settings/
              </p>

              <button
                type="button"
                :disabled="importingZip"
                class="mt-4 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--qs-accent)] px-4 text-xs font-medium text-[var(--qs-accent-text)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap cursor-pointer"
                @click="openZipPicker"
              >
                <Loader2 v-if="importingZip" class="h-4 w-4 animate-spin shrink-0" />
                <Upload v-else class="h-4 w-4 shrink-0" />
                <span>{{ importingZip ? 'Validating archive…' : 'Import .zip deck' }}</span>
              </button>
            </div>

            <label class="mt-3 flex min-h-[44px] items-center justify-between gap-3 cursor-pointer">
              <div class="min-w-0">
                <span class="block text-xs font-medium text-[var(--qs-text)]">
                  Overwrite existing deck
                </span>
                <span class="block text-[11px] text-[var(--qs-text-muted)]">
                  Replace files in place when a deck with the same ID or name already exists
                </span>
              </div>
              <input
                v-model="overwriteExistingDeck"
                type="checkbox"
                class="h-4 w-4 shrink-0 rounded accent-[var(--qs-accent)] cursor-pointer"
              />
            </label>

            <!-- Validation Errors -->
            <div
              v-if="validationErrors.length > 0"
              role="alert"
              class="mt-3.5 rounded-xl border border-[var(--qs-danger)] bg-[var(--qs-bg)] px-3.5 py-3 text-xs text-[var(--qs-danger)]"
            >
              <p class="font-semibold">Archive validation failed</p>
              <ul class="mt-1.5 list-disc space-y-1 pl-4">
                <li v-for="(reason, idx) in validationErrors" :key="idx">
                  {{ reason }}
                </li>
              </ul>
            </div>

            <!-- General Errors & Status -->
            <p
              v-if="viewError"
              role="alert"
              class="mt-3.5 rounded-xl border border-[var(--qs-danger)] bg-[var(--qs-bg)] px-3.5 py-2.5 text-xs text-[var(--qs-danger)]"
            >
              {{ viewError }}
            </p>
            <p
              v-else-if="notice"
              role="status"
              class="mt-3.5 rounded-xl border border-[var(--qs-success)] bg-[var(--qs-bg)] px-3.5 py-2.5 text-xs text-[var(--qs-success)]"
            >
              {{ notice }}
            </p>
          </div>
        </section>

        <!-- Background Media Jobs Queue (only shown when jobs exist) -->
        <section v-if="importJobs.jobs.value.length > 0" aria-labelledby="section-bg-jobs">
          <div class="flex items-baseline justify-between gap-2 pb-3">
            <h2 id="section-bg-jobs" class="text-sm font-semibold tracking-tight text-[var(--qs-text)]">
              Background media jobs
            </h2>
            <button
              v-if="importJobs.jobs.value.some((j) => j.phase !== 'importing-media')"
              type="button"
              class="text-xs font-medium text-[var(--qs-text-muted)] transition-colors hover:text-[var(--qs-text)] cursor-pointer"
              @click="importJobs.clearFinishedJobs()"
            >
              Clear finished
            </button>
          </div>

          <div class="divide-y divide-[var(--qs-border)] rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)]">
            <div
              v-for="job in importJobs.jobs.value"
              :key="job.id"
              class="px-5 py-3.5"
            >
              <div class="flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <p class="truncate text-xs font-semibold text-[var(--qs-text)]">
                    {{ job.deckName }}
                  </p>
                  <p class="mt-0.5 font-mono text-[11px] text-[var(--qs-text-muted)] tabular-nums">
                    {{
                      job.phase === 'importing-media'
                        ? `${job.completedFiles} / ${job.totalFiles} files (${importJobs.jobPercent(job)}%)`
                        : job.phase === 'completed'
                          ? `Finished · ${job.totalFiles} files`
                          : job.phase === 'cancelled'
                            ? `Cancelled · ${job.completedFiles} / ${job.totalFiles}`
                            : job.errorMessage || 'Failed'
                    }}
                  </p>
                </div>

                <button
                  v-if="job.phase === 'importing-media'"
                  type="button"
                  class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--qs-text-muted)] transition-colors hover:bg-[var(--qs-surface-muted)] hover:text-[var(--qs-text)] cursor-pointer shrink-0"
                  aria-label="Cancel background media job"
                  @click="importJobs.cancelImportJob(job.id)"
                >
                  <X class="h-4 w-4" />
                </button>
              </div>

              <div
                v-if="job.phase === 'importing-media'"
                class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--qs-surface-muted)]"
              >
                <div
                  class="h-full rounded-full bg-[var(--qs-accent)] transition-[width] duration-150"
                  :style="{ width: `${importJobs.jobPercent(job)}%` }"
                />
              </div>
            </div>
          </div>
        </section>

        <!-- Section 2: Developer Server Pull & Test Session -->
        <section aria-labelledby="section-dev-server">
          <div class="pb-3">
            <h2 id="section-dev-server" class="text-sm font-semibold tracking-tight text-[var(--qs-text)]">
              Dev server testing
            </h2>
            <p class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
              Pull a deck directly from a local HTTP directory server and run an isolated test session without affecting regular decks.
            </p>
          </div>

          <div class="divide-y divide-[var(--qs-border)] rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)]">
            <div class="flex flex-col gap-3 p-5">
              <div>
                <label
                  for="dev-server-url"
                  class="block text-xs font-medium text-[var(--qs-text)]"
                >
                  Server URL
                </label>
                <div class="relative mt-1.5">
                  <Server
                    class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--qs-text-muted)]"
                  />
                  <input
                    id="dev-server-url"
                    type="url"
                    :value="settings.devServerUrl"
                    placeholder="http://192.168.0.45:8081/"
                    class="h-11 w-full rounded-xl border border-[var(--qs-border)] bg-[var(--qs-bg)] pr-3 pl-9 font-mono text-xs text-[var(--qs-text)] transition-colors focus:border-[var(--qs-accent)] focus:bg-[var(--qs-surface)] focus:outline-none"
                    @input="setDevServerUrl(($event.target as HTMLInputElement).value)"
                  />
                </div>
              </div>

              <label class="flex min-h-[44px] items-center justify-between gap-3 cursor-pointer">
                <span class="text-xs text-[var(--qs-text-muted)]">Sync media folder in background</span>
                <input
                  v-model="includeServerMedia"
                  type="checkbox"
                  class="h-4 w-4 rounded accent-[var(--qs-accent)] cursor-pointer"
                />
              </label>

              <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  :disabled="pullingServer || startingTest"
                  class="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--qs-border)] bg-[var(--qs-surface)] px-3.5 text-xs font-medium text-[var(--qs-text)] transition-colors hover:bg-[var(--qs-surface-muted)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap cursor-pointer"
                  @click="handlePullFromServer"
                >
                  <Loader2 v-if="pullingServer" class="h-3.5 w-3.5 animate-spin shrink-0" />
                  <Download v-else class="h-3.5 w-3.5 shrink-0" />
                  <span>{{ pullingServer ? 'Pulling…' : 'Pull from server' }}</span>
                </button>

                <button
                  type="button"
                  :disabled="pullingServer || startingTest"
                  class="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--qs-info)] px-3.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] whitespace-nowrap cursor-pointer"
                  @click="handleStartTestSession"
                >
                  <Loader2 v-if="startingTest" class="h-3.5 w-3.5 animate-spin shrink-0" />
                  <Play v-else class="h-3.5 w-3.5 shrink-0" />
                  <span>{{ startingTest ? 'Starting…' : 'Start test session' }}</span>
                </button>
              </div>

              <div
                v-if="scroller.isTestSession.value"
                class="flex items-center justify-between gap-3 rounded-xl border border-[var(--qs-info)] bg-[var(--qs-bg)] px-3.5 py-2.5 text-xs text-[var(--qs-info)]"
              >
                <span class="font-medium">Test session is currently active</span>
                <button
                  type="button"
                  class="font-semibold underline underline-offset-2 hover:opacity-80 cursor-pointer whitespace-nowrap"
                  @click="handleExitTestSession"
                >
                  Exit test
                </button>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs text-[var(--qs-text-muted)]">
              <span class="tabular-nums">
                {{ serverDeckReady ? 'Server deck cached locally' : 'No server deck pulled yet' }}
              </span>
              <div class="flex items-center gap-3">
                <button
                  v-if="serverDeckReady && serverDeckHasSettings"
                  type="button"
                  class="inline-flex min-h-[44px] items-center gap-1.5 font-medium text-[var(--qs-text)] transition-colors hover:text-[var(--qs-info)] cursor-pointer whitespace-nowrap"
                  @click="openDeckSettings(DEV_SERVER_SUBJECT_ID)"
                >
                  <SlidersHorizontal class="h-3.5 w-3.5 shrink-0" />
                  <span>Dashboard</span>
                </button>
                <button
                  type="button"
                  :disabled="busy"
                  class="min-h-[44px] font-medium text-[var(--qs-text-muted)] transition-colors hover:text-[var(--qs-text)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  @click="handleRestoreBuiltInSample"
                >
                  Restore sample
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- Right Column: Subjects List -->
      <section aria-labelledby="section-subjects" class="min-w-0">
        <div class="flex items-baseline justify-between gap-4 pb-3">
          <div>
            <h2 id="section-subjects" class="text-sm font-semibold tracking-tight text-[var(--qs-text)]">
              Subjects
            </h2>
            <p class="mt-0.5 text-xs text-[var(--qs-text-muted)] tabular-nums">
              {{ activeSubjects.length }} active · {{ scroller.queueLength.value }} queued ·
              {{ scroller.totalSorted.value }} sorted
            </p>
          </div>
          <div class="flex items-center gap-3 shrink-0">
            <button
              v-if="activeSubjects.length >= 2"
              type="button"
              class="min-h-[44px] rounded-lg px-2 text-xs font-medium text-[var(--qs-text-muted)] transition-colors hover:bg-[var(--qs-surface-muted)] hover:text-[var(--qs-text)] cursor-pointer whitespace-nowrap"
              @click="handleEqualizeShares"
            >
              Equalize shares
            </button>
            <span class="font-mono text-xs text-[var(--qs-text-muted)] tabular-nums">
              {{ subjects.length }} {{ subjects.length === 1 ? 'subject' : 'subjects' }}
            </span>
          </div>
        </div>

        <!-- Empty State -->
        <div
          v-if="subjects.length === 0"
          class="flex flex-col items-center justify-center rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)] px-6 py-14 text-center"
        >
          <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--qs-surface-muted)] text-[var(--qs-text-muted)]">
            <FolderArchive class="h-5 w-5" />
          </div>
          <h3 class="mt-4 font-display text-base font-semibold tracking-tight text-[var(--qs-text)]">
            No decks imported yet
          </h3>
          <p class="mt-1.5 max-w-md text-xs leading-relaxed text-[var(--qs-text-muted)]">
            Import a .zip deck archive to validate and register it, or pull a deck from your dev server for a test session.
          </p>
          <button
            type="button"
            :disabled="importingZip"
            class="mt-6 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--qs-accent)] px-4 text-xs font-medium text-[var(--qs-accent-text)] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            @click="openZipPicker"
          >
            <Upload class="h-4 w-4" />
            <span>Import .zip deck</span>
          </button>
        </div>

        <!-- Subject Cards -->
        <div v-else class="flex flex-col gap-4">
          <article
            v-for="subject in subjects"
            :key="subject.id"
            class="rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)] transition-opacity"
            :class="subject.excluded !== 0 ? 'opacity-65' : 'opacity-100'"
          >
            <div class="flex flex-col gap-4 p-5">
              <!-- Subject Header Row -->
              <div class="flex items-start justify-between gap-4">
                <div class="min-w-0">
                  <h3 class="font-display text-base font-semibold tracking-tight text-[var(--qs-text)] truncate">
                    {{ subject.name || subject.id }}
                  </h3>
                  <p v-if="subject.description" class="mt-0.5 text-xs text-[var(--qs-text-muted)]">
                    {{ subject.description }}
                  </p>
                  <p class="mt-2 font-mono text-[11px] text-[var(--qs-text-muted)] tabular-nums break-all">
                    v{{ subject.version }} · Time {{ timeSharePercent(subject) }}% ·
                    Sessions {{ sessionSharePercent(subject) }}% ·
                    {{ subject.sessions.length }} sessions · {{ formatTotalStudyMinutes(subject) }} ·
                    {{ subject.root }}
                  </p>
                </div>

                <!-- Include / Exclude Switch -->
                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-xs text-[var(--qs-text-muted)]">
                    {{ subject.excluded !== 0 ? 'Excluded' : 'Active' }}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="subject.excluded === 0"
                    :aria-label="`Toggle ${subject.name || subject.id} in session`"
                    class="relative inline-flex min-h-[44px] min-w-[52px] items-center justify-end px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qs-accent)] cursor-pointer"
                    @click="handleToggleExcluded(subject)"
                  >
                    <span
                      class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150"
                      :class="subject.excluded === 0 ? 'bg-[var(--qs-accent)]' : 'bg-[var(--qs-border)]'"
                    >
                      <span
                        class="inline-block h-4.5 w-4.5 rounded-full bg-[var(--qs-surface)] shadow-xs transition-transform duration-150"
                        :class="subject.excluded === 0 ? 'translate-x-[22px]' : 'translate-x-[3px]'"
                      />
                    </span>
                  </button>
                </div>
              </div>

              <!-- Scheduling Sliders -->
              <div class="grid grid-cols-1 gap-4 border-t border-[var(--qs-border)] pt-3.5 sm:grid-cols-2">
                <div>
                  <div class="flex items-center justify-between gap-2">
                    <label
                      :for="`time-share-${subject.id}`"
                      class="text-xs font-medium text-[var(--qs-text-muted)]"
                    >
                      Time share
                    </label>
                    <span class="font-mono text-xs text-[var(--qs-text)] tabular-nums">
                      {{ timeSharePercent(subject) }}%
                    </span>
                  </div>
                  <input
                    :id="`time-share-${subject.id}`"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    :disabled="subject.excluded !== 0 || activeSubjects.length <= 1"
                    :value="timeSharePercent(subject)"
                    class="mt-2 h-2 w-full accent-[var(--qs-accent)] disabled:cursor-not-allowed cursor-pointer"
                    @input="handleShareInput(subject, 'timeProportion', $event)"
                    @change="handleShareChange(subject, 'timeProportion', $event)"
                  />
                </div>

                <div>
                  <div class="flex items-center justify-between gap-2">
                    <label
                      :for="`session-share-${subject.id}`"
                      class="text-xs font-medium text-[var(--qs-text-muted)]"
                    >
                      Session share
                    </label>
                    <span class="font-mono text-xs text-[var(--qs-text)] tabular-nums">
                      {{ sessionSharePercent(subject) }}%
                    </span>
                  </div>
                  <input
                    :id="`session-share-${subject.id}`"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    :disabled="subject.excluded !== 0 || activeSubjects.length <= 1"
                    :value="sessionSharePercent(subject)"
                    class="mt-2 h-2 w-full accent-[var(--qs-accent)] disabled:cursor-not-allowed cursor-pointer"
                    @input="handleShareInput(subject, 'sessionProportion', $event)"
                    @change="handleShareChange(subject, 'sessionProportion', $event)"
                  />
                </div>

                <div>
                  <div class="flex items-center justify-between gap-2">
                    <label
                      :for="`duration-${subject.id}`"
                      class="text-xs font-medium text-[var(--qs-text-muted)]"
                    >
                      Session length
                    </label>
                    <span class="font-mono text-xs text-[var(--qs-text)] tabular-nums">
                      {{ Math.max(1, Math.round(subject.sessionDurationMs / 60_000)) }} min
                    </span>
                  </div>
                  <input
                    :id="`duration-${subject.id}`"
                    type="range"
                    min="1"
                    max="60"
                    step="1"
                    :disabled="subject.excluded !== 0"
                    :value="Math.max(1, Math.round(subject.sessionDurationMs / 60_000))"
                    class="mt-2 h-2 w-full accent-[var(--qs-accent)] disabled:cursor-not-allowed cursor-pointer"
                    @input="applySessionMinutesPreview(subject, $event)"
                    @change="handleSessionMinutesChange(subject, $event)"
                  />
                </div>

                <div>
                  <div class="flex items-center justify-between gap-2">
                    <label
                      :for="`lambda-${subject.id}`"
                      class="text-xs font-medium text-[var(--qs-text-muted)]"
                    >
                      Time vs. session (λ)
                    </label>
                    <span class="font-mono text-xs text-[var(--qs-text)] tabular-nums">
                      {{ subject.lambda.toFixed(2) }}
                    </span>
                  </div>
                  <input
                    :id="`lambda-${subject.id}`"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    :disabled="subject.excluded !== 0"
                    :value="subject.lambda"
                    class="mt-2 h-2 w-full accent-[var(--qs-accent)] disabled:cursor-not-allowed cursor-pointer"
                    @input="applyLambdaPreview(subject, $event)"
                    @change="handleLambdaChange(subject, $event)"
                  />
                  <div class="mt-1 flex items-center justify-between text-[10px] text-[var(--qs-text-muted)]">
                    <span>Sessions</span>
                    <span>Time</span>
                  </div>
                </div>
              </div>

              <!-- Footer Actions -->
              <div class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--qs-border)] pt-3">
                <div class="flex flex-wrap items-center gap-1">
                  <button
                    v-if="hasSettingsById[subject.id]"
                    type="button"
                    class="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--qs-surface-muted)] px-3 text-xs font-medium text-[var(--qs-text)] transition-opacity hover:opacity-85 cursor-pointer whitespace-nowrap"
                    @click="openDeckSettings(subject.id)"
                  >
                    <SlidersHorizontal class="h-3.5 w-3.5 shrink-0" />
                    <span>Dashboard</span>
                  </button>

                  <button
                    type="button"
                    class="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--qs-text-muted)] transition-colors hover:bg-[var(--qs-surface-muted)] hover:text-[var(--qs-text)] cursor-pointer whitespace-nowrap"
                    @click="toggleStateInspector(subject.id)"
                  >
                    <ChevronUp v-if="expandedStateIds[subject.id]" class="h-3.5 w-3.5" />
                    <ChevronDown v-else class="h-3.5 w-3.5" />
                    <span>State JSON</span>
                  </button>

                  <button
                    v-if="scroller.workers.value[subject.id]"
                    type="button"
                    :disabled="Boolean(reloadingIds[subject.id])"
                    class="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--qs-text-muted)] transition-colors hover:bg-[var(--qs-surface-muted)] hover:text-[var(--qs-text)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    @click="handleReloadWorker(subject.id)"
                  >
                    <RotateCw
                      class="h-3.5 w-3.5"
                      :class="{ 'animate-spin': Boolean(reloadingIds[subject.id]) }"
                    />
                    <span>Reload worker</span>
                  </button>
                </div>

                <button
                  type="button"
                  :disabled="busy"
                  class="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--qs-danger)] transition-colors hover:bg-[var(--qs-surface-muted)] disabled:opacity-50 cursor-pointer"
                  @click="handleRemoveSubject(subject)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                  <span>Remove</span>
                </button>
              </div>

              <!-- Expandable Persisted State JSON -->
              <div
                v-if="expandedStateIds[subject.id]"
                class="overflow-x-auto rounded-xl border border-[var(--qs-border)] bg-[var(--qs-bg)] p-3.5"
              >
                <pre class="font-mono text-[11px] leading-relaxed text-[var(--qs-text)]">{{
                  formatStateJson(subject.stateJson)
                }}</pre>
              </div>
            </div>
          </article>
        </div>
      </section>
    </main>
  </div>
</template>
