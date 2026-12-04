<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  FolderArchive,
  RefreshCw,
  RotateCw,
  Sparkles,
  Trash2,
} from 'lucide-vue-next';
import { useScroller } from '@/composables/useScroller';
import {
  listAllSubjectsWithSessions,
  removeSubjectById,
  updateSubjectParams,
  type SubjectWithSessions,
} from '@/db/repositories/subjects';
import { navigateBack } from '@/services/navigation';
import { initSample } from '@/services/sandbox';

const router = useRouter();
const scroller = useScroller();

const subjects = ref<SubjectWithSessions[]>([]);
const busy = ref(false);
const notice = ref<string | null>(null);
const viewError = ref<string | null>(null);
const expandedStateIds = reactive<Record<string, boolean>>({});
const reloadingIds = reactive<Record<string, boolean>>({});

const activeSubjects = computed(() => subjects.value.filter((s) => s.excluded === 0));

const totalTimeProportion = computed(() =>
  activeSubjects.value.reduce((acc, s) => acc + Math.max(0, s.timeProportion), 0),
);

function sharePercent(subject: SubjectWithSessions): number {
  if (subject.excluded !== 0) return 0;
  const total = totalTimeProportion.value;
  if (total <= 0) {
    return activeSubjects.value.length > 0 ? Math.round(100 / activeSubjects.value.length) : 0;
  }
  return Math.round((Math.max(0, subject.timeProportion) / total) * 100);
}

function handleBack() {
  navigateBack(router);
}

async function refreshSubjects() {
  try {
    viewError.value = null;
    subjects.value = await listAllSubjectsWithSessions();
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Unable to load subjects from SQLite.';
  }
}

async function rebuildRuntimeAndQueue() {
  busy.value = true;
  viewError.value = null;
  notice.value = null;
  try {
    await scroller.initSubjects();
    await scroller.startSessionAndLoadQueue(true);
    await refreshSubjects();
    notice.value = `Session rebuilt with ${scroller.queueLength.value} cards queued.`;
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Failed to rebuild session queue.';
  } finally {
    busy.value = false;
  }
}

async function handleSyncSampleDeck() {
  busy.value = true;
  viewError.value = null;
  notice.value = null;
  try {
    await initSample();
    await scroller.initSubjects();
    await scroller.startSessionAndLoadQueue(true);
    await refreshSubjects();
    notice.value = 'Sample deck synchronized and worker initialized.';
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Failed to load sample deck.';
  } finally {
    busy.value = false;
  }
}

async function handleToggleExcluded(subject: SubjectWithSessions) {
  const nextExcluded = subject.excluded === 0 ? 1 : 0;
  subject.excluded = nextExcluded;
  try {
    await updateSubjectParams(subject.id, { excluded: nextExcluded });
    await scroller.initSubjects();
    await scroller.startSessionAndLoadQueue(true);
    await refreshSubjects();
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Could not update subject status.';
  }
}

async function handleSessionMinutesChange(subject: SubjectWithSessions, event: Event) {
  const minutes = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  const durationMs = Math.round(minutes * 60_000);
  subject.sessionDurationMs = durationMs;
  try {
    await updateSubjectParams(subject.id, { sessionDurationMs: durationMs });
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Could not update session duration.';
  }
}

async function handleTimeProportionChange(subject: SubjectWithSessions, event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(value) || value < 0) return;
  subject.timeProportion = value;
  subject.sessionProportion = value;
  try {
    await updateSubjectParams(subject.id, {
      timeProportion: value,
      sessionProportion: value,
    });
  } catch (err) {
    viewError.value = err instanceof Error ? err.message : 'Could not update proportion weight.';
  }
}

async function handleLambdaChange(subject: SubjectWithSessions, event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(value)) return;
  const clamped = Math.min(1, Math.max(0, value));
  subject.lambda = clamped;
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
    if (scroller.currentSubject.value?.id === subjectId) {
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
    await removeSubjectById(subject.id);
    await scroller.initSubjects();
    await scroller.startSessionAndLoadQueue(true);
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
  <div class="flex min-h-[100dvh] flex-col bg-[#F7F7F5] text-[#141413]">
    <!-- Sticky Top App Bar -->
    <header
      class="sticky top-0 z-30 border-b border-[#EAEAE5] bg-[#F7F7F5]/90 backdrop-blur-md pt-safe"
    >
      <div class="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8">
        <button
          type="button"
          class="-ml-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium text-[#141413] transition-colors hover:bg-[#EAEAE5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
          aria-label="Go back to card pile"
          @click="handleBack"
        >
          <ArrowLeft class="h-4 w-4 shrink-0" />
          <span>Back</span>
        </button>

        <h1 class="font-display text-base font-semibold tracking-tight text-[#141413] truncate">
          Decks
        </h1>

        <button
          type="button"
          :disabled="busy || scroller.loading.value"
          class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#141413] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#2A2A28] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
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
      class="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-8 px-4 py-6 pb-safe sm:px-8 sm:py-8 lg:grid-cols-[360px_1fr] lg:items-start"
    >
      <!-- Left Column: Session Overview & Sample Sync -->
      <div class="flex flex-col gap-6">
        <section aria-labelledby="section-runtime">
          <div class="pb-3">
            <h2 id="section-runtime" class="text-sm font-semibold tracking-tight text-[#141413]">
              Session runtime
            </h2>
            <p class="mt-0.5 text-xs text-[#63635E]">
              ScrollAlgo selects the next subject by DRR debt and worker urgency, then requests its card queue.
            </p>
          </div>

          <div class="divide-y divide-[#EAEAE5] rounded-2xl border border-[#E5E5E0] bg-white">
            <div class="px-5 py-4">
              <p class="text-xs font-medium text-[#141413] tabular-nums">
                {{ activeSubjects.length }} active · {{ scroller.queueLength.value }} queued ·
                {{ scroller.totalSorted.value }} sorted
              </p>
              <p class="mt-1 font-mono text-[11px] text-[#63635E]">
                Current subject: {{ scroller.currentSubject.value?.name || 'None selected' }}
              </p>
            </div>

            <div class="flex flex-col gap-2.5 p-5">
              <button
                type="button"
                :disabled="busy || scroller.loading.value"
                class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#141413] px-4 text-xs font-medium text-white transition-colors hover:bg-[#2A2A28] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] cursor-pointer"
                @click="handleSyncSampleDeck"
              >
                <Sparkles class="h-4 w-4 shrink-0" />
                <span>{{ busy ? 'Syncing deck…' : 'Sync sample deck' }}</span>
              </button>

              <p class="mt-1 font-mono text-[11px] leading-relaxed text-[#63635E]">
                algorithm.js · database.sqlite · &lt;card&gt;/app.html
              </p>

              <p
                v-if="viewError"
                role="alert"
                class="mt-2 rounded-xl border border-[#F2C9C5] bg-[#FEF4F3] px-3.5 py-2.5 text-xs text-[#9E2A21]"
              >
                {{ viewError }}
              </p>
              <p
                v-else-if="notice"
                role="status"
                class="mt-2 rounded-xl border border-[#DCE6DC] bg-[#F4F8F4] px-3.5 py-2.5 text-xs text-[#285936]"
              >
                {{ notice }}
              </p>
            </div>
          </div>
        </section>
      </div>

      <!-- Right Column: Subjects List -->
      <section aria-labelledby="section-subjects" class="min-w-0">
        <div class="flex items-baseline justify-between gap-4 pb-3">
          <div>
            <h2 id="section-subjects" class="text-sm font-semibold tracking-tight text-[#141413]">
              Subjects
            </h2>
            <p class="mt-0.5 text-xs text-[#63635E]">
              Toggle active subjects, tune DRR proportions, or reload an isolated algorithm worker.
            </p>
          </div>
          <span class="font-mono text-xs text-[#63635E] tabular-nums shrink-0">
            {{ subjects.length }} {{ subjects.length === 1 ? 'subject' : 'subjects' }}
          </span>
        </div>

        <!-- Empty State -->
        <div
          v-if="subjects.length === 0"
          class="flex flex-col items-center justify-center rounded-2xl border border-[#E5E5E0] bg-white px-6 py-14 text-center"
        >
          <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F1F1ED] text-[#52524E]">
            <FolderArchive class="h-5 w-5" />
          </div>
          <h3 class="mt-4 font-display text-base font-semibold tracking-tight text-[#141413]">
            No subjects registered
          </h3>
          <p class="mt-1.5 max-w-md text-xs leading-relaxed text-[#63635E]">
            Sync the sample subject to populate local files, initialize its SQLite database, and launch its Blob-backed algorithm worker.
          </p>
          <button
            type="button"
            :disabled="busy"
            class="mt-6 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#141413] px-4 text-xs font-medium text-white transition-colors hover:bg-[#2A2A28] disabled:opacity-50 cursor-pointer"
            @click="handleSyncSampleDeck"
          >
            <Sparkles class="h-4 w-4" />
            <span>Sync sample deck</span>
          </button>
        </div>

        <!-- Subject Cards -->
        <div v-else class="flex flex-col gap-4">
          <article
            v-for="subject in subjects"
            :key="subject.id"
            class="rounded-2xl border border-[#E5E5E0] bg-white transition-opacity"
            :class="subject.excluded !== 0 ? 'opacity-65' : 'opacity-100'"
          >
            <div class="flex flex-col gap-4 p-5">
              <!-- Subject Header Row -->
              <div class="flex items-start justify-between gap-4">
                <div class="min-w-0">
                  <h3 class="font-display text-base font-semibold tracking-tight text-[#141413] truncate">
                    {{ subject.name || subject.id }}
                  </h3>
                  <p v-if="subject.description" class="mt-0.5 text-xs text-[#63635E]">
                    {{ subject.description }}
                  </p>
                  <p class="mt-2 font-mono text-[11px] text-[#7A7A73] tabular-nums break-all">
                    v{{ subject.version }} · Share {{ sharePercent(subject) }}% ·
                    {{ subject.sessions.length }} sessions · {{ formatTotalStudyMinutes(subject) }} ·
                    {{ subject.root }}
                  </p>
                </div>

                <!-- Include / Exclude Switch -->
                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-xs text-[#63635E]">
                    {{ subject.excluded !== 0 ? 'Excluded' : 'Active' }}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="subject.excluded === 0"
                    :aria-label="`Toggle ${subject.name || subject.id} in session`"
                    class="relative inline-flex min-h-[44px] min-w-[52px] items-center justify-end px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] cursor-pointer"
                    @click="handleToggleExcluded(subject)"
                  >
                    <span
                      class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150"
                      :class="subject.excluded === 0 ? 'bg-[#141413]' : 'bg-[#D8D8D2]'"
                    >
                      <span
                        class="inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform duration-150"
                        :class="subject.excluded === 0 ? 'translate-x-[22px]' : 'translate-x-[3px]'"
                      />
                    </span>
                  </button>
                </div>
              </div>

              <!-- Scheduling Sliders -->
              <div class="grid grid-cols-1 gap-4 border-t border-[#EAEAE5] pt-3.5 sm:grid-cols-3">
                <div>
                  <div class="flex items-center justify-between gap-2">
                    <label
                      :for="`duration-${subject.id}`"
                      class="text-xs font-medium text-[#52524E]"
                    >
                      Session
                    </label>
                    <span class="font-mono text-xs text-[#141413] tabular-nums">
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
                    class="mt-2 h-2 w-full accent-[#141413] disabled:cursor-not-allowed cursor-pointer"
                    @change="handleSessionMinutesChange(subject, $event)"
                  />
                </div>

                <div>
                  <div class="flex items-center justify-between gap-2">
                    <label
                      :for="`proportion-${subject.id}`"
                      class="text-xs font-medium text-[#52524E]"
                    >
                      Weight
                    </label>
                    <span class="font-mono text-xs text-[#141413] tabular-nums">
                      {{ subject.timeProportion.toFixed(1) }}×
                    </span>
                  </div>
                  <input
                    :id="`proportion-${subject.id}`"
                    type="range"
                    min="0.1"
                    max="5"
                    step="0.1"
                    :disabled="subject.excluded !== 0"
                    :value="subject.timeProportion"
                    class="mt-2 h-2 w-full accent-[#141413] disabled:cursor-not-allowed cursor-pointer"
                    @change="handleTimeProportionChange(subject, $event)"
                  />
                </div>

                <div>
                  <div class="flex items-center justify-between gap-2">
                    <label
                      :for="`lambda-${subject.id}`"
                      class="text-xs font-medium text-[#52524E]"
                    >
                      Lambda (λ)
                    </label>
                    <span class="font-mono text-xs text-[#141413] tabular-nums">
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
                    class="mt-2 h-2 w-full accent-[#141413] disabled:cursor-not-allowed cursor-pointer"
                    @change="handleLambdaChange(subject, $event)"
                  />
                </div>
              </div>

              <!-- Footer Actions -->
              <div class="flex flex-wrap items-center justify-between gap-2 border-t border-[#EAEAE5] pt-3">
                <div class="flex items-center gap-1">
                  <button
                    type="button"
                    class="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[#52524E] transition-colors hover:bg-[#F7F7F5] hover:text-[#141413] cursor-pointer"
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
                    class="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[#52524E] transition-colors hover:bg-[#F7F7F5] hover:text-[#141413] disabled:opacity-50 cursor-pointer"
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
                  class="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[#9E2A21] transition-colors hover:bg-[#FEF4F3] disabled:opacity-50 cursor-pointer"
                  @click="handleRemoveSubject(subject)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                  <span>Remove</span>
                </button>
              </div>

              <!-- Expandable Persisted State JSON -->
              <div
                v-if="expandedStateIds[subject.id]"
                class="overflow-x-auto rounded-xl border border-[#EAEAE5] bg-[#F7F7F5] p-3.5"
              >
                <pre class="font-mono text-[11px] leading-relaxed text-[#343430]">{{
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
