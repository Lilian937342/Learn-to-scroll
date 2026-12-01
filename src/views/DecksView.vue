<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  FolderArchive,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-vue-next';
import { useSubjects } from '@/composables/useSubjects';
import { navigateBack } from '@/services/navigation';

const router = useRouter();
const {
  subjects,
  activeSubjects,
  normalizedShares,
  sessionConfig,
  sessionSelection,
  loadingSession,
  importing,
  importError,
  importNotice,
  importZip,
  loadSampleDecks,
  downloadSampleDeckZip,
  toggleSubjectExcluded,
  setSubjectProportion,
  setSessionConfig,
  removeSubject,
  rebuildSessionQueue,
} = useSubjects();

const fileInputRef = ref<HTMLInputElement | null>(null);
const expandedStateIds = reactive<Record<string, boolean>>({});

const queuedCount = computed(() => sessionSelection.value.cards.length);

function handleBack() {
  navigateBack(router);
}

function triggerFilePicker() {
  fileInputRef.value?.click();
}

async function handleFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  await importZip(file);
  input.value = '';
}

function toggleStateInspector(subjectId: string) {
  expandedStateIds[subjectId] = !expandedStateIds[subjectId];
}

function formatStateJson(state: Record<string, unknown>): string {
  try {
    return JSON.stringify(state, null, 2);
  } catch {
    return '{}';
  }
}

function handleSessionTimeInput(event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (Number.isFinite(value)) {
    void setSessionConfig({ sessionTimeMinutes: value });
  }
}

function handleLambdaInput(event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (Number.isFinite(value)) {
    void setSessionConfig({ lambda: value });
  }
}

function handleProportionInput(subjectId: string, event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (Number.isFinite(value)) {
    void setSubjectProportion(subjectId, value);
  }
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
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <div class="flex min-h-[100dvh] flex-col bg-[#F7F7F5] text-[#141413]">
    <!-- Sticky Top App Bar (56px, respects mobile safe-area & 15% sticky cap) -->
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
          :disabled="importing"
          class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#141413] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#2A2A28] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
          @click="triggerFilePicker"
        >
          <Upload class="h-3.5 w-3.5 shrink-0" />
          <span>{{ importing ? 'Importing…' : 'Import ZIP' }}</span>
        </button>

        <input
          ref="fileInputRef"
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          class="sr-only"
          aria-label="Choose a deck ZIP archive to import"
          @change="handleFileChange"
        />
      </div>
    </header>

    <!-- Main 2-column Desktop / Single-column Mobile Layout -->
    <main
      class="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-8 px-4 py-6 pb-safe sm:px-8 sm:py-8 lg:grid-cols-[360px_1fr] lg:items-start"
    >
      <!-- Left Column: Import Controls & Session Parameters -->
      <div class="flex flex-col gap-6">
        <!-- Deck Archive Import Card -->
        <section aria-labelledby="section-import">
          <div class="pb-3">
            <h2 id="section-import" class="text-sm font-semibold tracking-tight text-[#141413]">
              Deck archives
            </h2>
            <p class="mt-0.5 text-xs text-[#63635E]">
              Extract local deck ZIPs into device storage and register each subject in SQLite.
            </p>
          </div>

          <div class="rounded-2xl border border-[#E5E5E0] bg-white p-5">
            <div class="flex flex-col gap-2.5">
              <button
                type="button"
                :disabled="importing"
                class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#141413] px-4 text-xs font-medium text-white transition-colors hover:bg-[#2A2A28] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] cursor-pointer"
                @click="triggerFilePicker"
              >
                <Upload class="h-4 w-4 shrink-0" />
                <span>{{ importing ? 'Importing archive…' : 'Import .zip deck' }}</span>
              </button>

              <div class="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  :disabled="importing"
                  class="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#E2E2DC] bg-[#F7F7F5] px-3 text-xs font-medium text-[#141413] transition-colors hover:bg-[#EAEAE5] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] cursor-pointer"
                  @click="loadSampleDecks"
                >
                  <Sparkles class="h-3.5 w-3.5 shrink-0" />
                  <span class="truncate">Load samples</span>
                </button>

                <button
                  type="button"
                  :disabled="importing"
                  class="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#E2E2DC] bg-white px-3 text-xs font-medium text-[#52524E] transition-colors hover:bg-[#F7F7F5] hover:text-[#141413] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] cursor-pointer"
                  @click="downloadSampleDeckZip"
                >
                  <Download class="h-3.5 w-3.5 shrink-0" />
                  <span class="truncate">Sample .zip</span>
                </button>
              </div>
            </div>

            <p class="mt-4 border-t border-[#EAEAE5] pt-3.5 font-mono text-[11px] leading-relaxed text-[#63635E]">
              metadata.json · algorithm.js · database.db · &lt;app&gt;/index.html
            </p>

            <p
              v-if="importError"
              role="alert"
              class="mt-3 rounded-xl border border-[#F2C9C5] bg-[#FEF4F3] px-3.5 py-2.5 text-xs text-[#9E2A21]"
            >
              {{ importError }}
            </p>
            <p
              v-else-if="importNotice"
              role="status"
              class="mt-3 rounded-xl border border-[#DCE6DC] bg-[#F4F8F4] px-3.5 py-2.5 text-xs text-[#285936]"
            >
              {{ importNotice }}
            </p>
          </div>
        </section>

        <!-- Session Algorithm Parameters Card -->
        <section aria-labelledby="section-session-algo">
          <div class="pb-3">
            <h2 id="section-session-algo" class="text-sm font-semibold tracking-tight text-[#141413]">
              Session selector
            </h2>
            <p class="mt-0.5 text-xs text-[#63635E]">
              Scroll-Algo-Tester mixes active subject queues by duration, proportion, and lambda.
            </p>
          </div>

          <div class="divide-y divide-[#EAEAE5] rounded-2xl border border-[#E5E5E0] bg-white">
            <!-- Session time -->
            <div class="px-5 py-4">
              <div class="flex items-center justify-between gap-4">
                <label for="session-time-range" class="text-sm font-medium text-[#141413]">
                  Session time
                </label>
                <span class="font-mono text-xs font-medium text-[#141413] tabular-nums">
                  {{ sessionConfig.sessionTimeMinutes }} min
                </span>
              </div>
              <input
                id="session-time-range"
                type="range"
                min="5"
                max="60"
                step="5"
                :value="sessionConfig.sessionTimeMinutes"
                class="mt-3 h-2 w-full accent-[#141413] cursor-pointer"
                @input="handleSessionTimeInput"
              />
              <div class="mt-1.5 flex items-center justify-between font-mono text-[11px] text-[#7A7A73] tabular-nums">
                <span>5 min</span>
                <span>Target ~{{ sessionSelection.targetCardCount }} cards</span>
                <span>60 min</span>
              </div>
            </div>

            <!-- Lambda -->
            <div class="px-5 py-4">
              <div class="flex items-center justify-between gap-4">
                <label for="session-lambda-range" class="text-sm font-medium text-[#141413]">
                  Lambda (λ)
                </label>
                <span class="font-mono text-xs font-medium text-[#141413] tabular-nums">
                  {{ sessionConfig.lambda.toFixed(2) }}
                </span>
              </div>
              <input
                id="session-lambda-range"
                type="range"
                min="0"
                max="1"
                step="0.05"
                :value="sessionConfig.lambda"
                class="mt-3 h-2 w-full accent-[#141413] cursor-pointer"
                @input="handleLambdaInput"
              />
              <p class="mt-1.5 text-xs text-[#63635E]">
                0 weights study-time deficit; 1 weights session-count deficit (DRR balance).
              </p>
            </div>

            <!-- Summary + Rebuild -->
            <div class="flex items-center justify-between gap-4 px-5 py-4">
              <div class="min-w-0">
                <p class="text-xs font-medium text-[#141413] tabular-nums">
                  {{ activeSubjects.length }} active · {{ queuedCount }} queued
                </p>
                <p class="mt-0.5 text-[11px] text-[#63635E]">
                  Isolated Web Worker · Drizzle .toSQL() RPC
                </p>
              </div>
              <button
                type="button"
                :disabled="loadingSession || activeSubjects.length === 0"
                class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E2E2DC] bg-white px-3.5 text-xs font-medium text-[#141413] transition-colors hover:bg-[#F7F7F5] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
                @click="rebuildSessionQueue"
              >
                <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loadingSession }" />
                <span>Rebuild</span>
              </button>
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
              Include or exclude subjects and adjust their target share in the active session.
            </p>
          </div>
          <span class="font-mono text-xs text-[#63635E] tabular-nums shrink-0">
            {{ subjects.length }} {{ subjects.length === 1 ? 'deck' : 'decks' }}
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
            No deck archives imported yet
          </h3>
          <p class="mt-1.5 max-w-md text-xs leading-relaxed text-[#63635E]">
            Import a deck ZIP archive with a local SQLite database, worker algorithm, and mini-app
            subfolders, or load the two built-in sample decks to test the full pipeline immediately.
          </p>
          <div class="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              :disabled="importing"
              class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#141413] px-4 text-xs font-medium text-white transition-colors hover:bg-[#2A2A28] disabled:opacity-50 cursor-pointer"
              @click="loadSampleDecks"
            >
              <Sparkles class="h-4 w-4" />
              <span>Load sample decks</span>
            </button>
            <button
              type="button"
              :disabled="importing"
              class="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E2E2DC] bg-white px-4 text-xs font-medium text-[#141413] transition-colors hover:bg-[#F7F7F5] disabled:opacity-50 cursor-pointer"
              @click="triggerFilePicker"
            >
              <Upload class="h-4 w-4" />
              <span>Import .zip</span>
            </button>
          </div>
        </div>

        <!-- Subject Cards -->
        <div v-else class="flex flex-col gap-4">
          <article
            v-for="subject in subjects"
            :key="subject.id"
            class="rounded-2xl border border-[#E5E5E0] bg-white transition-opacity"
            :class="subject.excluded ? 'opacity-65' : 'opacity-100'"
          >
            <div class="flex flex-col gap-4 p-5">
              <!-- Subject Header Row -->
              <div class="flex items-start justify-between gap-4">
                <div class="min-w-0">
                  <h3 class="font-display text-base font-semibold tracking-tight text-[#141413] truncate">
                    {{ subject.name }}
                  </h3>
                  <p v-if="subject.description" class="mt-0.5 text-xs text-[#63635E]">
                    {{ subject.description }}
                  </p>
                  <p class="mt-2 font-mono text-[11px] text-[#7A7A73] tabular-nums break-all">
                    {{ subject.cardCount }} cards · Share
                    {{ normalizedShares[subject.id] ?? 0 }}% ·
                    {{ sessionSelection.countsBySubject[subject.id] ?? 0 }} in session
                    <template v-if="sessionSelection.debts[subject.id]">
                      · Debt {{ sessionSelection.debts[subject.id].debt.toFixed(2) }}
                    </template>
                    · {{ subject.rootPath }}
                  </p>
                </div>

                <!-- Include / Exclude Switch -->
                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-xs text-[#63635E]">
                    {{ subject.excluded ? 'Excluded' : 'Active' }}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="!subject.excluded"
                    :aria-label="`Toggle ${subject.name} in session`"
                    class="relative inline-flex min-h-[44px] min-w-[52px] items-center justify-end px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141413] cursor-pointer"
                    @click="toggleSubjectExcluded(subject.id)"
                  >
                    <span
                      class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150"
                      :class="!subject.excluded ? 'bg-[#141413]' : 'bg-[#D8D8D2]'"
                    >
                      <span
                        class="inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform duration-150"
                        :class="!subject.excluded ? 'translate-x-[22px]' : 'translate-x-[3px]'"
                      />
                    </span>
                  </button>
                </div>
              </div>

              <!-- Proportion Slider -->
              <div class="border-t border-[#EAEAE5] pt-3.5">
                <div class="flex items-center justify-between gap-4">
                  <label
                    :for="`proportion-${subject.id}`"
                    class="text-xs font-medium text-[#52524E]"
                  >
                    Subject proportion weight
                  </label>
                  <span class="font-mono text-xs text-[#141413] tabular-nums">
                    {{ subject.proportion.toFixed(1) }}× ({{ normalizedShares[subject.id] ?? 0 }}%)
                  </span>
                </div>
                <input
                  :id="`proportion-${subject.id}`"
                  type="range"
                  min="0.1"
                  max="5"
                  step="0.1"
                  :disabled="subject.excluded"
                  :value="subject.proportion"
                  class="mt-2 h-2 w-full accent-[#141413] disabled:cursor-not-allowed cursor-pointer"
                  @input="handleProportionInput(subject.id, $event)"
                />
              </div>

              <!-- Footer Actions: State JSON inspector + Remove -->
              <div class="flex items-center justify-between gap-3 border-t border-[#EAEAE5] pt-3">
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
                  type="button"
                  class="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[#9E2A21] transition-colors hover:bg-[#FEF4F3] cursor-pointer"
                  @click="removeSubject(subject.id)"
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
                  formatStateJson(subject.state)
                }}</pre>
              </div>
            </div>
          </article>
        </div>
      </section>
    </main>
  </div>
</template>
