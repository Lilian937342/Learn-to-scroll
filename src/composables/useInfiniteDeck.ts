import { computed, reactive, ref } from 'vue';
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
import type { DeckCard, SortedEntry, SwipeDirection } from '@/types/card';

const INITIAL_BATCH_SIZE = 16;
const REFILL_THRESHOLD = 8;
const REFILL_BATCH_SIZE = 12;
const VISIBLE_DEPTH = 4;

const STATE_KEY_NEXT_SEQUENCE = 'deck:next_sequence';
const STATE_KEY_BATCHES_LOADED = 'deck:batches_loaded';

const nextSequence = ref(1);
const batchesLoaded = ref(0);
const queue = ref<DeckCard[]>([]);
const history = ref<SortedEntry[]>([]);
const hydrated = ref(false);

const buckets = reactive<Record<SwipeDirection, SortedEntry[]>>({
  up: [],
  right: [],
  down: [],
  left: [],
});

let writeQueue: Promise<void> = Promise.resolve();

function enqueueDbWrite(task: () => Promise<void>) {
  writeQueue = writeQueue
    .then(task)
    .catch(() => {
      // Keep UI responsive even if local persistence fails in restricted webviews.
    });
}

function appendBatch(count: number, persist: boolean) {
  const batch = generateCardBatch(nextSequence.value, count);
  nextSequence.value += count;
  batchesLoaded.value += 1;
  queue.value.push(...batch);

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

function ensureBuffer() {
  if (queue.value.length < REFILL_THRESHOLD) {
    appendBatch(REFILL_BATCH_SIZE, true);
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
      queue.value = storedQueued;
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

      if (queue.value.length < REFILL_THRESHOLD) {
        appendBatch(REFILL_BATCH_SIZE, true);
      }
    } else {
      queue.value = [];
      history.value = [];
      nextSequence.value = 1;
      batchesLoaded.value = 0;
      appendBatch(INITIAL_BATCH_SIZE, true);
    }
  } catch {
    // Fallback cleanly to in-memory seed if SQLite initialization fails.
    if (queue.value.length === 0) {
      appendBatch(INITIAL_BATCH_SIZE, false);
    }
  } finally {
    hydrated.value = true;
  }
}

export function useInfiniteDeck() {
  const visibleCards = computed(() => queue.value.slice(0, VISIBLE_DEPTH));
  const topCard = computed<DeckCard | null>(() => queue.value[0] ?? null);
  const totalSorted = computed(() => history.value.length);
  const totalStoredCards = computed(() => queue.value.length + history.value.length);
  const canUndo = computed(() => history.value.length > 0);
  const lastAction = computed<SortedEntry | null>(() => history.value[0] ?? null);

  function sortTopCard(direction: SwipeDirection): SortedEntry | null {
    const current = queue.value.shift();
    if (!current) return null;

    const sortedAt = Date.now();
    const entry: SortedEntry = {
      card: current,
      direction,
      sortedAt,
    };

    buckets[direction].unshift(entry);
    history.value.unshift(entry);

    enqueueDbWrite(async () => {
      await markCardSorted(current.id, direction, sortedAt, current.bridgeSummary);
    });

    ensureBuffer();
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

    queue.value.unshift(last.card);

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

    queue.value.unshift(entry.card);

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
    const target = queue.value.find((item) => item.id === cardId);
    if (target) {
      target.bridgeSummary = summary;
    }

    enqueueDbWrite(async () => {
      await updateCardBridgeState(cardId, summary, data);
    });
  }

  function resetDeck() {
    queue.value = [];
    history.value = [];
    buckets.up = [];
    buckets.right = [];
    buckets.down = [];
    buckets.left = [];
    nextSequence.value = 1;
    batchesLoaded.value = 0;

    const initialBatch = generateCardBatch(1, INITIAL_BATCH_SIZE);
    nextSequence.value = INITIAL_BATCH_SIZE + 1;
    batchesLoaded.value = 1;
    queue.value.push(...initialBatch);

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
    queueLength: computed(() => queue.value.length),
    sortTopCard,
    undoLastSort,
    restoreFromBucket,
    updateCardBridgeSummary,
    resetDeck,
  };
}
