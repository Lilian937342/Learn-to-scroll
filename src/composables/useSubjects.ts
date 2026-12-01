import { computed, reactive, ref } from 'vue';
import { deleteDeckDatabase } from '@/db/deckSqlitePool';
import {
  appendSchedulerSession,
  DEFAULT_SESSION_CONFIG,
  deleteSubjectRow,
  listSubjects,
  loadSchedulerSessions,
  loadSessionConfig,
  saveSessionConfig,
  updateSubjectSettings,
  type PersistedSchedulerSession,
  type SessionConfig,
  type SubjectRecord,
} from '@/db/repositories/subjectRepository';
import {
  getSubjectQueue,
  onSubjectStateChange,
  reviewInSubjectWorker,
  terminateSubjectWorker,
} from '@/services/algorithmRuntime';
import { importDeckZip } from '@/services/deckImporter';
import { deleteDeckFiles } from '@/services/deckStorage';
import { buildSampleDeckZips } from '@/services/sampleDeckBuilder';
import {
  buildSessionQueue,
  type DeckQueueItem,
  type SessionSelectionResult,
} from '@/services/sessionSelector';

const subjects = ref<SubjectRecord[]>([]);
const sessionConfig = reactive<SessionConfig>({ ...DEFAULT_SESSION_CONFIG });
const schedulerHistory = ref<PersistedSchedulerSession[]>([]);
const sessionSelection = ref<SessionSelectionResult>({
  cards: [],
  targetCardCount: 0,
  normalizedProportions: {},
  countsBySubject: {},
  selectedDeckId: null,
  debts: {},
  fallbackUsed: false,
});
const queuesBySubject = reactive<Record<string, DeckQueueItem[]>>({});
const loadingSession = ref(false);
const importing = ref(false);
const importError = ref<string | null>(null);
const importNotice = ref<string | null>(null);
const hydrated = ref(false);

const sessionListeners = new Set<(result: SessionSelectionResult) => void>();

export function onSessionRebuilt(listener: (result: SessionSelectionResult) => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

// Keep reactive Subject state synchronized when an isolated Algorithm Worker calls updateState().
onSubjectStateChange((subjectId, nextState) => {
  const target = subjects.value.find((s) => s.id === subjectId);
  if (target) {
    target.state = nextState;
    target.updatedAt = Date.now();
  }
});

function recomputeSelection() {
  const result = buildSessionQueue(
    subjects.value,
    queuesBySubject,
    {
      sessionTimeMinutes: sessionConfig.sessionTimeMinutes,
      lambda: sessionConfig.lambda,
    },
    schedulerHistory.value,
  );
  sessionSelection.value = result;

  for (const listener of sessionListeners) {
    listener(result);
  }
}

export async function rebuildSessionQueue(): Promise<SessionSelectionResult> {
  loadingSession.value = true;
  try {
    const activeSubjects = subjects.value.filter((s) => !s.excluded);
    const nextQueues: Record<string, DeckQueueItem[]> = {};

    await Promise.all(
      activeSubjects.map(async (subject) => {
        try {
          const queue = await getSubjectQueue(subject);
          nextQueues[subject.id] = queue;
          subject.cardCount = queue.length;
        } catch {
          nextQueues[subject.id] = queuesBySubject[subject.id] ?? [];
        }
      }),
    );

    for (const key of Object.keys(queuesBySubject)) {
      delete queuesBySubject[key];
    }
    for (const [id, queue] of Object.entries(nextQueues)) {
      queuesBySubject[id] = queue;
    }

    recomputeSelection();
    return sessionSelection.value;
  } finally {
    loadingSession.value = false;
  }
}

export async function hydrateSubjectsFromDb(): Promise<void> {
  if (hydrated.value) return;

  try {
    const [storedSubjects, storedConfig, storedHistory] = await Promise.all([
      listSubjects(),
      loadSessionConfig(),
      loadSchedulerSessions(),
    ]);

    subjects.value = storedSubjects;
    sessionConfig.sessionTimeMinutes = storedConfig.sessionTimeMinutes;
    sessionConfig.lambda = storedConfig.lambda;
    schedulerHistory.value = storedHistory;

    if (storedSubjects.length > 0) {
      await rebuildSessionQueue();
    } else {
      recomputeSelection();
    }
  } catch {
    subjects.value = [];
    recomputeSelection();
  } finally {
    hydrated.value = true;
  }
}

export function getSubjectByIdSync(subjectId: string): SubjectRecord | null {
  return subjects.value.find((s) => s.id === subjectId) ?? null;
}

export async function submitSubjectReview(
  subjectId: string,
  payload: Record<string, unknown>,
): Promise<{ result: unknown; state: Record<string, unknown> }> {
  const subject = subjects.value.find((s) => s.id === subjectId);
  if (!subject) {
    throw new Error(`Subject not found: ${subjectId}`);
  }

  const response = await reviewInSubjectWorker(subject, payload);
  subject.state = response.state;
  subject.updatedAt = Date.now();

  const reviewMs =
    typeof payload.timeSpentMs === 'number' && payload.timeSpentMs > 0
      ? payload.timeSpentMs
      : (typeof subject.metadata.estimatedCardSeconds === 'number'
          ? subject.metadata.estimatedCardSeconds
          : 35) * 1000;
  schedulerHistory.value = await appendSchedulerSession(subjectId, reviewMs);

  return response;
}

export function useSubjects() {
  const activeSubjects = computed(() => subjects.value.filter((s) => !s.excluded));
  const hasSubjects = computed(() => subjects.value.length > 0);
  const hasActiveSubjects = computed(() => activeSubjects.value.length > 0);

  const normalizedShares = computed<Record<string, number>>(() => {
    const active = activeSubjects.value;
    const total = active.reduce((sum, s) => sum + Math.max(0.01, s.proportion), 0);
    const shares: Record<string, number> = {};
    for (const s of subjects.value) {
      if (s.excluded || total <= 0) {
        shares[s.id] = 0;
      } else {
        shares[s.id] = Math.round((Math.max(0.01, s.proportion) / total) * 100);
      }
    }
    return shares;
  });

  async function importZip(file: File | Blob): Promise<SubjectRecord | null> {
    importing.value = true;
    importError.value = null;
    importNotice.value = null;

    try {
      const record = await importDeckZip(file);
      subjects.value = await listSubjects();
      await rebuildSessionQueue();
      importNotice.value = `Imported "${record.name}" (${record.cardCount} cards).`;
      return record;
    } catch (error) {
      importError.value = error instanceof Error ? error.message : 'Failed to import deck ZIP.';
      return null;
    } finally {
      importing.value = false;
    }
  }

  async function loadSampleDecks(): Promise<void> {
    importing.value = true;
    importError.value = null;
    importNotice.value = null;

    try {
      const zips = await buildSampleDeckZips();
      const importedNames: string[] = [];

      for (const sample of zips) {
        const record = await importDeckZip(sample.blob);
        importedNames.push(record.name);
      }

      subjects.value = await listSubjects();
      await rebuildSessionQueue();
      importNotice.value = `Loaded sample decks: ${importedNames.join(', ')}.`;
    } catch (error) {
      importError.value =
        error instanceof Error ? error.message : 'Failed to load sample ZIP decks.';
    } finally {
      importing.value = false;
    }
  }

  async function downloadSampleDeckZip(): Promise<void> {
    importError.value = null;
    try {
      const zips = await buildSampleDeckZips();
      const first = zips[0];
      if (!first) return;

      const url = URL.createObjectURL(first.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = first.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      importNotice.value = `Downloaded template archive "${first.filename}".`;
    } catch (error) {
      importError.value =
        error instanceof Error ? error.message : 'Unable to generate sample ZIP archive.';
    }
  }

  async function toggleSubjectExcluded(subjectId: string): Promise<void> {
    const target = subjects.value.find((s) => s.id === subjectId);
    if (!target) return;

    const nextExcluded = !target.excluded;
    target.excluded = nextExcluded;
    target.updatedAt = Date.now();

    if (nextExcluded) {
      terminateSubjectWorker(subjectId);
    }

    await updateSubjectSettings(subjectId, { excluded: nextExcluded });
    await rebuildSessionQueue();
  }

  async function setSubjectProportion(subjectId: string, proportion: number): Promise<void> {
    const target = subjects.value.find((s) => s.id === subjectId);
    if (!target) return;

    const clamped = Math.max(0.1, Math.min(5, Number(proportion.toFixed(2))));
    target.proportion = clamped;
    target.updatedAt = Date.now();

    await updateSubjectSettings(subjectId, { proportion: clamped });
    recomputeSelection();
  }

  async function setSessionConfig(partial: Partial<SessionConfig>): Promise<void> {
    if (typeof partial.sessionTimeMinutes === 'number') {
      sessionConfig.sessionTimeMinutes = Math.max(
        1,
        Math.min(120, Math.round(partial.sessionTimeMinutes)),
      );
    }
    if (typeof partial.lambda === 'number') {
      sessionConfig.lambda = Math.max(0, Math.min(1, Number(partial.lambda.toFixed(2))));
    }

    await saveSessionConfig({
      sessionTimeMinutes: sessionConfig.sessionTimeMinutes,
      lambda: sessionConfig.lambda,
    });
    recomputeSelection();
  }

  async function removeSubject(subjectId: string): Promise<void> {
    terminateSubjectWorker(subjectId);
    await deleteDeckDatabase(subjectId);
    await deleteDeckFiles(subjectId);
    await deleteSubjectRow(subjectId);

    delete queuesBySubject[subjectId];
    subjects.value = subjects.value.filter((s) => s.id !== subjectId);
    recomputeSelection();
  }

  return {
    subjects,
    activeSubjects,
    hasSubjects,
    hasActiveSubjects,
    normalizedShares,
    sessionConfig,
    sessionSelection,
    loadingSession,
    importing,
    importError,
    importNotice,
    hydrated,
    importZip,
    loadSampleDecks,
    downloadSampleDeckZip,
    toggleSubjectExcluded,
    setSubjectProportion,
    setSessionConfig,
    removeSubject,
    rebuildSessionQueue,
    submitSubjectReview,
  };
}
