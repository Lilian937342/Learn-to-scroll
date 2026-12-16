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
      class="pointer-events-auto w-full rounded-[var(--qs-radius)] border border-[var(--qs-border)] bg-[var(--qs-surface)] px-4 py-3.5 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.22)]"
      role="status"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 items-start gap-2.5">
          <Loader2 class="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--qs-text)]" />
          <div class="min-w-0">
            <p class="truncate text-xs font-semibold text-[var(--qs-text)]">
              Importing media · {{ job.deckName }}
            </p>
            <p class="mt-0.5 font-mono text-[11px] text-[var(--qs-text-muted)] tabular-nums">
              {{ job.completedFiles }} / {{ job.totalFiles }} files · {{ jobPercent(job) }}%
            </p>
          </div>
        </div>

        <button
          type="button"
          class="-mt-1.5 -mr-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--qs-text-muted)] transition-colors hover:bg-[var(--qs-surface-muted)] hover:text-[var(--qs-text)] cursor-pointer shrink-0"
          :aria-label="`Cancel media import for ${job.deckName}`"
          @click="cancelImportJob(job.id)"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <div class="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--qs-surface-muted)]">
        <div
          class="h-full rounded-full bg-[var(--qs-accent)] transition-[width] duration-150"
          :style="{ width: `${jobPercent(job)}%` }"
        />
      </div>

      <p
        v-if="job.currentFile"
        class="mt-1.5 truncate font-mono text-[10px] text-[var(--qs-text-muted)]"
      >
        {{ job.currentFile }}
      </p>
    </div>

    <!-- Completion / error toast notifications -->
    <div
      v-for="note in notifications"
      :key="note.id"
      class="pointer-events-auto flex w-full items-start justify-between gap-3 rounded-[var(--qs-radius)] border px-4 py-3 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.22)]"
      :class="
        note.tone === 'error'
          ? 'border-[var(--qs-danger)] bg-[var(--qs-surface)] text-[var(--qs-danger)]'
          : 'border-[var(--qs-border)] bg-[var(--qs-surface)] text-[var(--qs-text)]'
      "
      :role="note.tone === 'error' ? 'alert' : 'status'"
    >
      <div class="flex min-w-0 items-start gap-2.5 pt-0.5">
        <AlertCircle
          v-if="note.tone === 'error'"
          class="mt-0.5 h-4 w-4 shrink-0 text-[var(--qs-danger)]"
        />
        <CheckCircle2
          v-else-if="note.tone === 'success'"
          class="mt-0.5 h-4 w-4 shrink-0 text-[var(--qs-success)]"
        />
        <Info v-else class="mt-0.5 h-4 w-4 shrink-0 text-[var(--qs-text-muted)]" />
        <div class="min-w-0">
          <p class="text-xs font-semibold leading-snug">
            {{ note.title }}
          </p>
          <p
            class="mt-0.5 text-xs leading-relaxed"
            :class="note.tone === 'error' ? 'text-[var(--qs-danger)] opacity-90' : 'text-[var(--qs-text-muted)]'"
          >
            {{ note.message }}
          </p>
        </div>
      </div>

      <button
        type="button"
        class="-mt-1.5 -mr-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors hover:bg-[var(--qs-surface-muted)] cursor-pointer shrink-0"
        aria-label="Dismiss notification"
        @click="dismissNotification(note.id)"
      >
        <X class="h-4 w-4" />
      </button>
    </div>
  </div>
</template>
