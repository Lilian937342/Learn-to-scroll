import { computed, reactive, ref } from 'vue';
import {
  onSessionRebuilt,
  rebuildSessionQueue,
  useSubjects,
} from '@/composables/useSubjects';
import { generateCardBatch } from '@/data/cardGenerator';
import {
  clearAllCards,
  getAppStateValue,
  insertCards,
  loadQueuedCards,
  loadSortedEntries,
  markCardSorted,
  restoreCardToQueue,
  setAppStateValue,
  updateCardBridgeState,
} from '@/db/repositories/cardRepository';
import { triggerSortHaptic, triggerUndoHaptic } from '@/services/capacitor';
import type { SessionSelectionResult } from '@/services/sessionSelector';
import type { DeckCard, SortedEntry, SwipeDirection } from '@/types/card';

const INITIAL_BATCH_SIZE = 16;
const REFILL_THRESHOLD = 8;
const REFILL_BATCH_SIZE = 12;
const VISIBLE_DEPTH = 4;

const STATE_KEY_NEXT_SEQUENCE = 'deck:next_sequence';
const STATE_KEY_BATCHES_LOADED = 'deck:batches_loaded';

const nextSequence = ref(1);
const batchesLoaded = ref(0);
const fallbackQueue = ref<DeckCard[]>([]);
const sessionQueue = ref<DeckCard[]>([]);
const history = ref<SortedEntry[]>([]);
const hydrated = ref(false);
const sessionRunCounter = ref(0);

const buckets = reactive<Record<SwipeDirection, SortedEntry[]>>({
  up: [],
  right: [],
  down: [],
  left: [],
});

let writeQueue: Promise<void> = Promise.resolve();

function enqueueDbWrite(task: () => Promise<void>) {
  writeQueue = writeQueue.then(task).catch(() => {
    // Keep UI responsive even if local persistence fails in restricted webviews.
  });
}

function deriveCardTitle(data: Record<string, unknown>, subjectName: string, subfolder: string): string {
  const candidate = data.front ?? data.question ?? data.title ?? data.label;
  if (typeof candidate === 'string' && candidate.trim()) {
    return candidate.trim().slice(0, 72);
  }
  return `${subjectName} · ${subfolder}`;
}

function applySessionSelection(selection: SessionSelectionResult) {
  sessionRunCounter.value += 1;
  const runId = sessionRunCounter.value;

  sessionQueue.value = selection.cards.map((item, idx) => ({
    id: `session-${runId}-${item.subjectId}-${item.slotIndex}`,
    sequence: idx + 1,
    title: deriveCardTitle(item.data, item.subjectName, item.subfolder),
    summary: `${item.subjectName} · ${item.subfolder}`,
    category: item.subjectName,
    source: item.subfolder,
    readTime: 'Local',
    accentTone: '#F2F2EE',
    subjectId: item.subjectId,
    subjectName: item.subjectName,
    deckSubfolder: item.subfolder,
    deckData: item.data,
    miniApp: {
      slug: item.subfolder,
      entryFile: 'index.html',
      storage: 'filesystem',
      filesLabel: item.subjectName,
    },
  }));
}

onSessionRebuilt((result) => {
  applySessionSelection(result);
});

function appendFallbackBatch(count: number, persist: boolean) {
  const batch = generateCardBatch(nextSequence.value, count);
  nextSequence.value += count;
  batchesLoaded.value += 1;
  fallbackQueue.value.push(...batch);

  if (persist) {
    const seqSnapshot = nextSequence.value;
    const batchesSnapshot = batchesLoaded.value;
    enqueueDbWrite(async () => {
      await insertCards(batch);
      await setAppStateValue(STATE_KEY_NEXT_SEQUENCE, seqSnapshot);
      await setAppStateValue(STATE_KEY_BATCHES_LOADED, batchesSnapshot);
    });
  }
}

export async function hydrateDeckFromDb(): Promise<void> {
  if (hydrated.value) return;

  try {
    const [storedQueued, storedSorted, storedNextSeq, storedBatches] = await Promise.all([
      loadQueuedCards(),
      loadSortedEntries(),
      getAppStateValue<number>(STATE_KEY_NEXT_SEQUENCE),
      getAppStateValue<number>(STATE_KEY_BATCHES_LOADED),
    ]);

    buckets.up = [];
    buckets.right = [];
    buckets.down = [];
    buckets.left = [];

    if (storedQueued.length > 0 || storedSorted.length > 0) {
      fallbackQueue.value = storedQueued;
      history.value = storedSorted;

      for (const entry of storedSorted) {
        buckets[entry.direction].push(entry);
      }

      const maxKnownSeq = Math.max(
        0,
        ...storedQueued.map((c) => c.sequence),
        ...storedSorted.map((e) => e.card.sequence),
      );
      nextSequence.value = Math.max(storedNextSeq ?? 1, maxKnownSeq + 1);
      batchesLoaded.value = storedBatches ?? 1;

      if (fallbackQueue.value.length < REFILL_THRESHOLD) {
        appendFallbackBatch(REFILL_BATCH_SIZE, true);
      }
    } else {
      fallbackQueue.value = [];
      history.value = [];
      nextSequence.value = 1;
      batchesLoaded.value = 0;
      appendFallbackBatch(INITIAL_BATCH_SIZE, true);
    }
  } catch {
    if (fallbackQueue.value.length === 0) {
      appendFallbackBatch(INITIAL_BATCH_SIZE, false);
    }
  } finally {
    hydrated.value = true;
  }
}

export function useInfiniteDeck() {
  const { hasSubjects, hasActiveSubjects } = useSubjects();

  const isSubjectSessionMode = computed(() => hasSubjects.value);
  const activeQueue = computed(() =>
    isSubjectSessionMode.value ? sessionQueue.value : fallbackQueue.value,
  );

  const visibleCards = computed(() => activeQueue.value.slice(0, VISIBLE_DEPTH));
  const topCard = computed<DeckCard | null>(() => activeQueue.value[0] ?? null);
  const totalSorted = computed(() => history.value.length);
  const totalStoredCards = computed(() => fallbackQueue.value.length + history.value.length);
  const canUndo = computed(() => history.value.length > 0);
  const lastAction = computed<SortedEntry | null>(() => history.value[0] ?? null);

  function sortTopCard(direction: SwipeDirection): SortedEntry | null {
    const targetList = isSubjectSessionMode.value ? sessionQueue : fallbackQueue;
    const current = targetList.value.shift();
    if (!current) return null;

    const sortedAt = Date.now();
    const entry: SortedEntry = {
      card: current,
      direction,
      sortedAt,
    };

    buckets[direction].unshift(entry);
    history.value.unshift(entry);

    if (isSubjectSessionMode.value) {
      // Persist session card record into sorted log so Piles history survives reloads.
      enqueueDbWrite(async () => {
        await insertCards([current]);
        await markCardSorted(current.id, direction, sortedAt, current.bridgeSummary);
      });

      // Automatically replenish session queue from workers when empty.
      if (sessionQueue.value.length === 0 && hasActiveSubjects.value) {
        void rebuildSessionQueue();
      }
    } else {
      enqueueDbWrite(async () => {
        await markCardSorted(current.id, direction, sortedAt, current.bridgeSummary);
      });

      if (fallbackQueue.value.length < REFILL_THRESHOLD) {
        appendFallbackBatch(REFILL_BATCH_SIZE, true);
      }
    }

    void triggerSortHaptic(direction);
    return entry;
  }

  function undoLastSort(): SortedEntry | null {
    const last = history.value.shift();
    if (!last) return null;

    const bucketList = buckets[last.direction];
    const index = bucketList.findIndex((item) => item.card.id === last.card.id);
    if (index !== -1) {
      bucketList.splice(index, 1);
    }

    if (last.card.subjectId && isSubjectSessionMode.value) {
      sessionQueue.value.unshift(last.card);
    } else {
      fallbackQueue.value.unshift(last.card);
    }

    enqueueDbWrite(async () => {
      await restoreCardToQueue(last.card.id);
    });

    void triggerUndoHaptic();
    return last;
  }

  function restoreFromBucket(direction: SwipeDirection, cardId: string): boolean {
    const bucketList = buckets[direction];
    const index = bucketList.findIndex((item) => item.card.id === cardId);
    if (index === -1) return false;

    const [entry] = bucketList.splice(index, 1);
    const historyIndex = history.value.findIndex((item) => item.card.id === cardId);
    if (historyIndex !== -1) {
      history.value.splice(historyIndex, 1);
    }

    if (entry.card.subjectId && isSubjectSessionMode.value) {
      sessionQueue.value.unshift(entry.card);
    } else {
      fallbackQueue.value.unshift(entry.card);
    }

    enqueueDbWrite(async () => {
      await restoreCardToQueue(entry.card.id);
    });

    void triggerUndoHaptic();
    return true;
  }

  function updateCardBridgeSummary(
    cardId: string,
    summary: string,
    data?: Record<string, unknown>,
  ) {
    const target =
      sessionQueue.value.find((item) => item.id === cardId) ??
      fallbackQueue.value.find((item) => item.id === cardId);
    if (target) {
      target.bridgeSummary = summary;
    }

    enqueueDbWrite(async () => {
      await updateCardBridgeState(cardId, summary, data);
    });
  }

  function resetDeck() {
    history.value = [];
    buckets.up = [];
    buckets.right = [];
    buckets.down = [];
    buckets.left = [];

    if (isSubjectSessionMode.value) {
      void rebuildSessionQueue();
      enqueueDbWrite(async () => {
        await clearAllCards();
      });
      return;
    }

    fallbackQueue.value = [];
    nextSequence.value = 1;
    batchesLoaded.value = 0;

    const initialBatch = generateCardBatch(1, INITIAL_BATCH_SIZE);
    nextSequence.value = INITIAL_BATCH_SIZE + 1;
    batchesLoaded.value = 1;
    fallbackQueue.value.push(...initialBatch);

    enqueueDbWrite(async () => {
      await clearAllCards();
      await insertCards(initialBatch);
      await setAppStateValue(STATE_KEY_NEXT_SEQUENCE, INITIAL_BATCH_SIZE + 1);
      await setAppStateValue(STATE_KEY_BATCHES_LOADED, 1);
    });
  }

  return {
    visibleCards,
    topCard,
    buckets,
    history,
    totalSorted,
    totalStoredCards,
    batchesLoaded,
    canUndo,
    lastAction,
    hydrated,
    isSubjectSessionMode,
    queueLength: computed(() => activeQueue.value.length),
    sortTopCard,
    undoLastSort,
    restoreFromBucket,
    updateCardBridgeSummary,
    resetDeck,
  };
}
