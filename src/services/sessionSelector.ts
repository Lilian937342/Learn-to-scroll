import {
  selectNextDeck,
  type DeckDebtResult,
  type FSRS7CardState,
  type SchedulerCard,
  type SchedulerDeck,
  type SchedulerSession,
} from 'scroll-scheduler';
import type { SessionConfig, SubjectRecord } from '@/db/repositories/subjectRepository';

export interface DeckQueueItem {
  subfolder: string;
  data: Record<string, unknown>;
}

export interface SelectedSessionCard {
  subjectId: string;
  subjectName: string;
  subfolder: string;
  data: Record<string, unknown>;
  slotIndex: number;
}

export interface SessionSelectionResult {
  cards: SelectedSessionCard[];
  targetCardCount: number;
  normalizedProportions: Record<string, number>;
  countsBySubject: Record<string, number>;
  selectedDeckId: string | null;
  debts: Record<string, DeckDebtResult>;
  fallbackUsed: boolean;
}

const DEFAULT_CARD_SECONDS = 35;

function getEstimatedCardMs(subject: SubjectRecord, item: DeckQueueItem): number {
  const fromItemMs = item.data.estimatedTime ?? item.data.estimatedTimeMs;
  if (typeof fromItemMs === 'number' && Number.isFinite(fromItemMs) && fromItemMs > 0) {
    return fromItemMs;
  }
  const fromMetaSec = subject.metadata.estimatedCardSeconds;
  if (typeof fromMetaSec === 'number' && Number.isFinite(fromMetaSec) && fromMetaSec > 0) {
    return fromMetaSec * 1000;
  }
  return DEFAULT_CARD_SECONDS * 1000;
}

function extractFsrsState(data: Record<string, unknown>): FSRS7CardState | undefined {
  const raw = data.fsrsState;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.stability === 'number' &&
    typeof candidate.stabilityFast === 'number' &&
    typeof candidate.difficulty === 'number'
  ) {
    return {
      stability: candidate.stability,
      stabilityFast: candidate.stabilityFast,
      difficulty: candidate.difficulty,
    };
  }
  return undefined;
}

function mapQueueToSchedulerCards(
  subject: SubjectRecord,
  queue: DeckQueueItem[],
): SchedulerCard[] {
  return queue.map((item) => {
    const dueCandidate = item.data.dueMs ?? item.data.dueAt;
    const lastReviewCandidate = item.data.lastReviewMs ?? item.data.lastReviewedAt;
    return {
      deckId: subject.id,
      estimatedTime: getEstimatedCardMs(subject, item),
      fsrsState: extractFsrsState(item.data),
      lastReviewMs:
        typeof lastReviewCandidate === 'number' && Number.isFinite(lastReviewCandidate)
          ? lastReviewCandidate
          : null,
      dueMs:
        typeof dueCandidate === 'number' && Number.isFinite(dueCandidate) ? dueCandidate : null,
    };
  });
}

/**
 * Adapter around the real `Scroll-Algo-Tester` (`scroll-scheduler`) submodule package.
 * Uses `selectNextDeck()` (FSRS-7 urgency eligibility + DRR session/time deficit math)
 * to pick which active subject runs next and assemble the ordered card pile.
 */
export function buildSessionQueue(
  subjects: SubjectRecord[],
  queuesBySubjectId: Record<string, DeckQueueItem[]>,
  config: SessionConfig,
  sessionHistory: readonly SchedulerSession[] = [],
): SessionSelectionResult {
  const sessionTimeMinutes = Math.max(1, config.sessionTimeMinutes || 15);
  const sessionTimeMs = sessionTimeMinutes * 60_000;
  const lambda = Math.max(0, Math.min(1, Number.isFinite(config.lambda) ? config.lambda : 0.5));

  const activeSubjects = subjects.filter(
    (subject) => !subject.excluded && (queuesBySubjectId[subject.id]?.length ?? 0) > 0,
  );

  if (activeSubjects.length === 0) {
    return {
      cards: [],
      targetCardCount: 0,
      normalizedProportions: {},
      countsBySubject: {},
      selectedDeckId: null,
      debts: {},
      fallbackUsed: false,
    };
  }

  const totalWeight = activeSubjects.reduce(
    (sum, s) => sum + Math.max(0.01, Number.isFinite(s.proportion) ? s.proportion : 1),
    0,
  );

  const normalizedProportions: Record<string, number> = {};
  for (const subject of activeSubjects) {
    const weight = Math.max(0.01, Number.isFinite(subject.proportion) ? subject.proportion : 1);
    normalizedProportions[subject.id] = weight / totalWeight;
  }

  const schedulerDecks: SchedulerDeck[] = activeSubjects.map((subject) => {
    const prop = normalizedProportions[subject.id] ?? 0;
    const deckSessionTimeMs =
      typeof subject.metadata.sessionTimeMinutes === 'number' &&
      subject.metadata.sessionTimeMinutes > 0
        ? subject.metadata.sessionTimeMinutes * 60_000
        : sessionTimeMs;

    return {
      id: subject.id,
      type: subject.metadata.type === 'drill' ? 'drill' : 'cards',
      sessionTime: deckSessionTimeMs,
      sessionProportion: prop,
      timeProportion: prop,
      lambda,
      maxNewPerDay:
        typeof subject.metadata.maxNewPerDay === 'number' &&
        Number.isFinite(subject.metadata.maxNewPerDay)
          ? subject.metadata.maxNewPerDay
          : undefined,
    };
  });

  const allSchedulerCards: SchedulerCard[] = [];
  let totalEstimatedMs = 0;
  let totalCardCount = 0;

  for (const subject of activeSubjects) {
    const queue = queuesBySubjectId[subject.id] ?? [];
    const mapped = mapQueueToSchedulerCards(subject, queue);
    allSchedulerCards.push(...mapped);
    for (const card of mapped) {
      totalEstimatedMs += card.estimatedTime;
      totalCardCount += 1;
    }
  }

  const avgCardMs = totalCardCount > 0 ? totalEstimatedMs / totalCardCount : DEFAULT_CARD_SECONDS * 1000;
  const targetCardCount = Math.max(
    activeSubjects.length,
    Math.min(totalCardCount, Math.round(sessionTimeMs / Math.max(5000, avgCardMs))),
  );

  const nowMs = Date.now();
  const initialSelection = selectNextDeck(schedulerDecks, sessionHistory, allSchedulerCards, {
    nowMs,
    enableFsrsEligibility: true,
  });

  const debtsByDeck: Record<string, DeckDebtResult> = {};
  for (const debt of initialSelection.debts) {
    debtsByDeck[debt.deckId] = debt;
  }

  // Step through Scroll-Algo-Tester's selectNextDeck() to assemble an ordered multi-subject queue
  // where each session slice is picked by FSRS-7 eligibility + DRR deficit math.
  const remainingQueues = new Map<string, DeckQueueItem[]>();
  const remainingCardsByDeck = new Map<string, SchedulerCard[]>();
  const subjectById = new Map<string, SubjectRecord>();

  for (const subject of activeSubjects) {
    const queue = queuesBySubjectId[subject.id] ?? [];
    remainingQueues.set(subject.id, [...queue]);
    remainingCardsByDeck.set(subject.id, mapQueueToSchedulerCards(subject, queue));
    subjectById.set(subject.id, subject);
  }

  const simulatedSessions: SchedulerSession[] = [...sessionHistory];
  const selectedCards: SelectedSessionCard[] = [];
  const countsBySubject: Record<string, number> = {};

  while (selectedCards.length < targetCardCount) {
    const availableDecks = schedulerDecks.filter(
      (deck) => (remainingQueues.get(deck.id)?.length ?? 0) > 0,
    );
    if (availableDecks.length === 0) break;

    const availableCards: SchedulerCard[] = [];
    for (const deck of availableDecks) {
      availableCards.push(...(remainingCardsByDeck.get(deck.id) ?? []));
    }

    const step = selectNextDeck(availableDecks, simulatedSessions, availableCards, {
      nowMs,
      enableFsrsEligibility: true,
    });

    const winner = step.selectedDeck ?? availableDecks[0];
    if (!winner) break;

    const queue = remainingQueues.get(winner.id);
    const cardList = remainingCardsByDeck.get(winner.id);
    const subject = subjectById.get(winner.id);
    if (!queue || queue.length === 0 || !subject) break;

    // Pull a balanced slice for this deck selection step so the deck leads the session
    // and DRR rotates cleanly once its deficit catches up.
    const desiredSliceCards = Math.max(
      1,
      Math.min(
        queue.length,
        targetCardCount - selectedCards.length,
        Math.max(1, Math.round(targetCardCount * (normalizedProportions[winner.id] ?? 0.5) * 0.5)),
      ),
    );

    let sliceDurationMs = 0;
    for (let i = 0; i < desiredSliceCards; i += 1) {
      const nextItem = queue.shift();
      const nextMeta = cardList?.shift();
      if (!nextItem) break;

      const cardMs = nextMeta?.estimatedTime ?? getEstimatedCardMs(subject, nextItem);
      sliceDurationMs += cardMs;

      selectedCards.push({
        subjectId: subject.id,
        subjectName: subject.name,
        subfolder: nextItem.subfolder,
        data: nextItem.data,
        slotIndex: selectedCards.length,
      });
      countsBySubject[subject.id] = (countsBySubject[subject.id] ?? 0) + 1;
    }

    simulatedSessions.push({
      deckId: winner.id,
      time: Math.max(1000, sliceDurationMs),
    });
  }

  return {
    cards: selectedCards,
    targetCardCount,
    normalizedProportions,
    countsBySubject,
    selectedDeckId: initialSelection.selectedDeck?.id ?? null,
    debts: debtsByDeck,
    fallbackUsed: initialSelection.fallbackUsed,
  };
}
