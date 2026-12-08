<script setup lang="ts">
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-vue-next';
import { useImportJobs } from '@/composables/useImportJobs';

const {
  activeJobs,
  notifications,
  cancelImportJob,
  dismissNotification,
  jobPercent,
} = useImportJobs();
</script>

<template>
  <div
    v-if="activeJobs.length > 0 || notifications.length > 0"
    class="pointer-events-none fixed right-4 bottom-4 left-4 z-50 flex flex-col items-end gap-2.5 pb-safe sm:left-auto sm:w-[360px]"
    aria-live="polite"
  >
    <!-- Active background media import progress cards -->
    <div
      v-for="job in activeJobs"
      :key="job.id"
      class="pointer-events-auto w-full rounded-2xl border border-[#E2E2DC] bg-white px-4 py-3.5 shadow-[0_12px_32px_-12px_rgba(20,20,19,0.18)]"
      role="status"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 items-start gap-2.5">
          <Loader2 class="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[#141413]" />
          <div class="min-w-0">
            <p class="truncate text-xs font-semibold text-[#141413]">
              Importing media · {{ job.deckName }}
            </p>
            <p class="mt-0.5 font-mono text-[11px] text-[#63635E] tabular-nums">
              {{ job.completedFiles }} / {{ job.totalFiles }} files · {{ jobPercent(job) }}%
            </p>
          </div>
        </div>

        <button
          type="button"
          class="-mt-1.5 -mr-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#63635E] transition-colors hover:bg-[#F1F1ED] hover:text-[#141413] cursor-pointer shrink-0"
          :aria-label="`Cancel media import for ${job.deckName}`"
          @click="cancelImportJob(job.id)"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <div class="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#EFEFEA]">
        <div
          class="h-full rounded-full bg-[#141413] transition-[width] duration-150"
          :style="{ width: `${jobPercent(job)}%` }"
        />
      </div>

      <p
        v-if="job.currentFile"
        class="mt-1.5 truncate font-mono text-[10px] text-[#7A7A74]"
      >
        {{ job.currentFile }}
      </p>
    </div>

    <!-- Completion / error toast notifications -->
    <div
      v-for="note in notifications"
      :key="note.id"
      class="pointer-events-auto flex w-full items-start justify-between gap-3 rounded-2xl border px-4 py-3 shadow-[0_12px_32px_-12px_rgba(20,20,19,0.18)]"
      :class="
        note.tone === 'error'
          ? 'border-[#F2C9C5] bg-[#FEF4F3] text-[#9E2A21]'
          : note.tone === 'success'
            ? 'border-[#DCE6DC] bg-white text-[#141413]'
            : 'border-[#E2E2DC] bg-white text-[#141413]'
      "
      :role="note.tone === 'error' ? 'alert' : 'status'"
    >
      <div class="flex min-w-0 items-start gap-2.5 pt-0.5">
        <AlertCircle
          v-if="note.tone === 'error'"
          class="mt-0.5 h-4 w-4 shrink-0 text-[#9E2A21]"
        />
        <CheckCircle2
          v-else-if="note.tone === 'success'"
          class="mt-0.5 h-4 w-4 shrink-0 text-[#047857]"
        />
        <Info v-else class="mt-0.5 h-4 w-4 shrink-0 text-[#52524E]" />
        <div class="min-w-0">
          <p class="text-xs font-semibold leading-snug">
            {{ note.title }}
          </p>
          <p
            class="mt-0.5 text-xs leading-relaxed"
            :class="note.tone === 'error' ? 'text-[#9E2A21]/90' : 'text-[#63635E]'"
          >
            {{ note.message }}
          </p>
        </div>
      </div>

      <button
        type="button"
        class="-mt-1 -mr-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors hover:bg-black/5 cursor-pointer shrink-0"
        aria-label="Dismiss notification"
        @click="dismissNotification(note.id)"
      >
        <X class="h-4 w-4" />
      </button>
    </div>
  </div>
</template>
