import { asc, eq } from 'drizzle-orm';
import { db, initDatabase } from '@/db/client';
import { getAppStateValue, setAppStateValue } from '@/db/repositories/cardRepository';
import { subjectsTable, type NewSubjectRow, type SubjectRow } from '@/db/schema';

export interface SubjectMetadata {
  name: string;
  description?: string;
  version?: string;
  estimatedCardSeconds?: number;
  baseState?: Record<string, unknown>;
  state?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface SubjectRecord {
  id: string;
  name: string;
  description: string;
  rootPath: string;
  dbPath: string;
  algorithmPath: string;
  metadata: SubjectMetadata;
  state: Record<string, unknown>;
  excluded: boolean;
  proportion: number;
  cardCount: number;
  importedAt: number;
  updatedAt: number;
}

export interface SessionConfig {
  sessionTimeMinutes: number;
  lambda: number;
}

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  sessionTimeMinutes: 15,
  lambda: 0.5,
};

const SESSION_CONFIG_KEY = 'session:config';
const SCHEDULER_SESSIONS_KEY = 'session:history';

export interface PersistedSchedulerSession {
  deckId: string;
  /** Session duration in milliseconds (matches scroll-scheduler SchedulerSession.time) */
  time: number;
  recordedAt: number;
}

function parseJsonObject<T extends Record<string, unknown>>(raw: string, fallback: T): T {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function rowToSubject(row: SubjectRow): SubjectRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    rootPath: row.rootPath,
    dbPath: row.dbPath,
    algorithmPath: row.algorithmPath,
    metadata: parseJsonObject<SubjectMetadata>(row.metadataJson, { name: row.name }),
    state: parseJsonObject<Record<string, unknown>>(row.stateJson, {}),
    excluded: row.excluded === 1,
    proportion: Number.isFinite(row.proportion) && row.proportion > 0 ? row.proportion : 1,
    cardCount: row.cardCount,
    importedAt: row.importedAt,
    updatedAt: row.updatedAt,
  };
}

export async function listSubjects(): Promise<SubjectRecord[]> {
  await initDatabase();
  const rows = await db.select().from(subjectsTable).orderBy(asc(subjectsTable.importedAt));
  return rows.map(rowToSubject);
}

export async function getSubjectById(subjectId: string): Promise<SubjectRecord | null> {
  await initDatabase();
  const row = await db
    .select()
    .from(subjectsTable)
    .where(eq(subjectsTable.id, subjectId))
    .get();
  return row ? rowToSubject(row) : null;
}

export async function insertSubject(record: SubjectRecord): Promise<void> {
  await initDatabase();
  const row: NewSubjectRow = {
    id: record.id,
    name: record.name,
    description: record.description,
    rootPath: record.rootPath,
    dbPath: record.dbPath,
    algorithmPath: record.algorithmPath,
    metadataJson: JSON.stringify(record.metadata),
    stateJson: JSON.stringify(record.state),
    excluded: record.excluded ? 1 : 0,
    proportion: record.proportion,
    cardCount: record.cardCount,
    importedAt: record.importedAt,
    updatedAt: record.updatedAt,
  };

  await db
    .insert(subjectsTable)
    .values(row)
    .onConflictDoUpdate({
      target: subjectsTable.id,
      set: {
        name: row.name,
        description: row.description,
        rootPath: row.rootPath,
        dbPath: row.dbPath,
        algorithmPath: row.algorithmPath,
        metadataJson: row.metadataJson,
        stateJson: row.stateJson,
        excluded: row.excluded,
        proportion: row.proportion,
        cardCount: row.cardCount,
        updatedAt: row.updatedAt,
      },
    });
}

export async function updateSubjectState(
  subjectId: string,
  state: Record<string, unknown>,
): Promise<void> {
  await initDatabase();
  await db
    .update(subjectsTable)
    .set({
      stateJson: JSON.stringify(state),
      updatedAt: Date.now(),
    })
    .where(eq(subjectsTable.id, subjectId));
}

export async function updateSubjectSettings(
  subjectId: string,
  updates: { excluded?: boolean; proportion?: number; cardCount?: number },
): Promise<void> {
  await initDatabase();
  const patch: Partial<NewSubjectRow> = {
    updatedAt: Date.now(),
  };
  if (typeof updates.excluded === 'boolean') {
    patch.excluded = updates.excluded ? 1 : 0;
  }
  if (typeof updates.proportion === 'number' && Number.isFinite(updates.proportion)) {
    patch.proportion = Math.max(0.1, Math.min(10, Number(updates.proportion.toFixed(2))));
  }
  if (typeof updates.cardCount === 'number' && Number.isFinite(updates.cardCount)) {
    patch.cardCount = Math.max(0, Math.round(updates.cardCount));
  }

  await db.update(subjectsTable).set(patch).where(eq(subjectsTable.id, subjectId));
}

export async function deleteSubjectRow(subjectId: string): Promise<void> {
  await initDatabase();
  await db.delete(subjectsTable).where(eq(subjectsTable.id, subjectId));
}

export async function loadSessionConfig(): Promise<SessionConfig> {
  const stored = await getAppStateValue<Partial<SessionConfig>>(SESSION_CONFIG_KEY);
  if (!stored) return { ...DEFAULT_SESSION_CONFIG };

  return {
    sessionTimeMinutes:
      typeof stored.sessionTimeMinutes === 'number' && Number.isFinite(stored.sessionTimeMinutes)
        ? Math.max(1, Math.min(120, Math.round(stored.sessionTimeMinutes)))
        : DEFAULT_SESSION_CONFIG.sessionTimeMinutes,
    lambda:
      typeof stored.lambda === 'number' && Number.isFinite(stored.lambda)
        ? Math.max(0, Math.min(1, Number(stored.lambda.toFixed(2))))
        : DEFAULT_SESSION_CONFIG.lambda,
  };
}

export async function saveSessionConfig(config: SessionConfig): Promise<void> {
  await setAppStateValue(SESSION_CONFIG_KEY, {
    sessionTimeMinutes: Math.max(1, Math.min(120, Math.round(config.sessionTimeMinutes))),
    lambda: Math.max(0, Math.min(1, Number(config.lambda.toFixed(2)))),
  });
}

export async function loadSchedulerSessions(): Promise<PersistedSchedulerSession[]> {
  const stored = await getAppStateValue<PersistedSchedulerSession[]>(SCHEDULER_SESSIONS_KEY);
  if (!Array.isArray(stored)) return [];
  return stored.filter(
    (entry): entry is PersistedSchedulerSession =>
      Boolean(entry) &&
      typeof entry.deckId === 'string' &&
      typeof entry.time === 'number' &&
      Number.isFinite(entry.time) &&
      entry.time > 0,
  );
}

export async function appendSchedulerSession(
  deckId: string,
  timeMs: number,
): Promise<PersistedSchedulerSession[]> {
  const existing = await loadSchedulerSessions();
  const next: PersistedSchedulerSession[] = [
    ...existing.slice(-199),
    {
      deckId,
      time: Math.max(1000, Math.round(timeMs)),
      recordedAt: Date.now(),
    },
  ];
  await setAppStateValue(SCHEDULER_SESSIONS_KEY, next);
  return next;
}
