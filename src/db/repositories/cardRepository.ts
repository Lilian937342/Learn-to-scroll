import { asc, desc, eq } from 'drizzle-orm';
import { db, initDatabase } from '@/db/client';
import { appStateTable, cardsTable, type CardRow, type NewCardRow } from '@/db/schema';
import { DIRECTIONS, type DeckCard, type SortedEntry, type SwipeDirection } from '@/types/card';

function isSwipeDirection(value: string | null): value is SwipeDirection {
  return value !== null && (DIRECTIONS as string[]).includes(value);
}

function rowToDeckCard(row: CardRow): DeckCard {
  return {
    id: row.id,
    sequence: row.sequence,
    title: row.title,
    summary: row.summary,
    category: row.category,
    source: row.source,
    readTime: row.readTime,
    imageUrl: row.imageUrl ?? undefined,
    imageAlt: row.imageAlt ?? undefined,
    accentTone: row.accentTone,
    miniApp: row.miniAppSlug
      ? {
          slug: row.miniAppSlug,
          entryFile: row.miniAppEntry ?? 'index.html',
          storage: row.miniAppStorage === 'filesystem' ? 'filesystem' : 'bundled',
          filesLabel: row.miniAppFilesLabel ?? '3 files',
        }
      : undefined,
    bridgeSummary: row.bridgeSummary ?? undefined,
  };
}

function deckCardToInsertRow(card: DeckCard, now: number): NewCardRow {
  return {
    id: card.id,
    sequence: card.sequence,
    title: card.title,
    summary: card.summary,
    category: card.category,
    source: card.source,
    readTime: card.readTime,
    imageUrl: card.imageUrl ?? null,
    imageAlt: card.imageAlt ?? null,
    accentTone: card.accentTone,
    miniAppSlug: card.miniApp?.slug ?? null,
    miniAppEntry: card.miniApp?.entryFile ?? null,
    miniAppStorage: card.miniApp?.storage ?? null,
    miniAppFilesLabel: card.miniApp?.filesLabel ?? null,
    status: 'queued',
    sortedDirection: null,
    sortedAt: null,
    bridgeSummary: card.bridgeSummary ?? null,
    bridgeStateJson: null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function loadQueuedCards(): Promise<DeckCard[]> {
  await initDatabase();
  const rows = await db
    .select()
    .from(cardsTable)
    .where(eq(cardsTable.status, 'queued'))
    .orderBy(asc(cardsTable.sequence));

  return rows.map(rowToDeckCard);
}

export async function loadSortedEntries(): Promise<SortedEntry[]> {
  await initDatabase();
  const rows = await db
    .select()
    .from(cardsTable)
    .where(eq(cardsTable.status, 'sorted'))
    .orderBy(desc(cardsTable.sortedAt));

  const entries: SortedEntry[] = [];
  for (const row of rows) {
    if (!isSwipeDirection(row.sortedDirection)) continue;
    entries.push({
      card: rowToDeckCard(row),
      direction: row.sortedDirection,
      sortedAt: row.sortedAt ?? row.updatedAt,
    });
  }
  return entries;
}

export async function insertCards(cards: DeckCard[]): Promise<void> {
  if (cards.length === 0) return;
  await initDatabase();
  const now = Date.now();
  const rows = cards.map((card) => deckCardToInsertRow(card, now));

  for (const row of rows) {
    await db.insert(cardsTable).values(row).onConflictDoNothing({ target: cardsTable.id });
  }
}

export async function markCardSorted(
  cardId: string,
  direction: SwipeDirection,
  sortedAt: number,
  bridgeSummary?: string,
): Promise<void> {
  await initDatabase();
  await db
    .update(cardsTable)
    .set({
      status: 'sorted',
      sortedDirection: direction,
      sortedAt,
      bridgeSummary: bridgeSummary ?? null,
      updatedAt: Date.now(),
    })
    .where(eq(cardsTable.id, cardId));
}

export async function restoreCardToQueue(cardId: string): Promise<void> {
  await initDatabase();
  await db
    .update(cardsTable)
    .set({
      status: 'queued',
      sortedDirection: null,
      sortedAt: null,
      updatedAt: Date.now(),
    })
    .where(eq(cardsTable.id, cardId));
}

export async function updateCardBridgeState(
  cardId: string,
  summary: string,
  data?: Record<string, unknown>,
): Promise<void> {
  await initDatabase();
  await db
    .update(cardsTable)
    .set({
      bridgeSummary: summary.slice(0, 80),
      bridgeStateJson: data ? JSON.stringify(data).slice(0, 4096) : null,
      updatedAt: Date.now(),
    })
    .where(eq(cardsTable.id, cardId));
}

export async function clearAllCards(): Promise<void> {
  await initDatabase();
  await db.delete(cardsTable);
}

export async function getAppStateValue<T>(key: string): Promise<T | null> {
  await initDatabase();
  const row = await db
    .select()
    .from(appStateTable)
    .where(eq(appStateTable.key, key))
    .get();

  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function setAppStateValue(key: string, value: unknown): Promise<void> {
  await initDatabase();
  const now = Date.now();
  const serialized = JSON.stringify(value);

  await db
    .insert(appStateTable)
    .values({
      key,
      value: serialized,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: appStateTable.key,
      set: {
        value: serialized,
        updatedAt: now,
      },
    });
}
