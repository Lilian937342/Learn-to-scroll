import { computed, reactive, ref } from 'vue';
import { generateCardBatch } from '@/data/cardGenerator';
import { triggerSortHaptic, triggerUndoHaptic } from '@/services/capacitor';
import type { DeckCard, SortedEntry, SwipeDirection } from '@/types/card';

const INITIAL_BATCH_SIZE = 16;
const REFILL_THRESHOLD = 8;
const REFILL_BATCH_SIZE = 12;
const VISIBLE_DEPTH = 4;

const nextSequence = ref(1);
const batchesLoaded = ref(0);
const queue = ref<DeckCard[]>([]);
const history = ref<SortedEntry[]>([]);

const buckets = reactive<Record<SwipeDirection, SortedEntry[]>>({
  up: [],
  right: [],
  down: [],
  left: [],
});

function loadMoreCards(count: number) {
  const batch = generateCardBatch(nextSequence.value, count);
  nextSequence.value += count;
  batchesLoaded.value += 1;
  queue.value.push(...batch);
}

function ensureBuffer() {
  if (queue.value.length < REFILL_THRESHOLD) {
    loadMoreCards(REFILL_BATCH_SIZE);
  }
}

// Seed initial pile once per app session.
loadMoreCards(INITIAL_BATCH_SIZE);

export function useInfiniteDeck() {

  const visibleCards = computed(() => queue.value.slice(0, VISIBLE_DEPTH));
  const topCard = computed<DeckCard | null>(() => queue.value[0] ?? null);
  const totalSorted = computed(() => history.value.length);
  const canUndo = computed(() => history.value.length > 0);
  const lastAction = computed<SortedEntry | null>(() => history.value[0] ?? null);

  function sortTopCard(direction: SwipeDirection): SortedEntry | null {
    const current = queue.value.shift();
    if (!current) return null;

    const entry: SortedEntry = {
      card: current,
      direction,
      sortedAt: Date.now(),
    };

    buckets[direction].unshift(entry);
    history.value.unshift(entry);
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
    void triggerUndoHaptic();
    return true;
  }

  function updateCardBridgeSummary(cardId: string, summary: string) {
    const target = queue.value.find((item) => item.id === cardId);
    if (target) {
      target.bridgeSummary = summary;
    }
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
    loadMoreCards(INITIAL_BATCH_SIZE);
  }

  return {
    visibleCards,
    topCard,
    buckets,
    history,
    totalSorted,
    batchesLoaded,
    canUndo,
    lastAction,
    queueLength: computed(() => queue.value.length),
    sortTopCard,
    undoLastSort,
    restoreFromBucket,
    updateCardBridgeSummary,
    resetDeck,
  };
}
