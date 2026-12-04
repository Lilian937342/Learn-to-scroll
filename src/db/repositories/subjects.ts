import { eq } from 'drizzle-orm';
import { db, initDatabase } from '@/db/client';
import {
  appStateTable,
  sessionsTable,
  subjectsTable,
  type NewSubjectRow,
  type SessionRow,
  type SubjectRow,
} from '@/db/schema';

export type SubjectWithSessions = SubjectRow & {
  sessions: SessionRow[];
};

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
  const serialized = JSON.stringify(value);
  const now = Date.now();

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

export async function listActiveSubjectsWithSessions(): Promise<SubjectWithSessions[]> {
  await initDatabase();
  return db.query.subjects.findMany({
    where: eq(subjectsTable.excluded, 0),
    with: {
      sessions: true,
    },
  });
}

export async function listAllSubjectsWithSessions(): Promise<SubjectWithSessions[]> {
  await initDatabase();
  return db.query.subjects.findMany({
    with: {
      sessions: true,
    },
  });
}

export async function upsertSubject(row: NewSubjectRow): Promise<void> {
  await initDatabase();
  await db
    .insert(subjectsTable)
    .values(row)
    .onConflictDoUpdate({
      target: subjectsTable.id,
      set: {
        name: row.name,
        description: row.description,
        root: row.root,
        version: row.version,
        stateJson: row.stateJson,
        sessionDurationMs: row.sessionDurationMs,
        timeProportion: row.timeProportion,
        sessionProportion: row.sessionProportion,
        lambda: row.lambda,
        excluded: row.excluded,
      },
    });
}

export async function updateSubjectStateJson(
  subjectId: string,
  state: Record<string, unknown>,
): Promise<void> {
  await initDatabase();
  await db
    .update(subjectsTable)
    .set({
      stateJson: JSON.stringify(state),
    })
    .where(eq(subjectsTable.id, subjectId));
}

export async function updateSubjectParams(
  subjectId: string,
  updates: Partial<
    Pick<
      NewSubjectRow,
      'excluded' | 'sessionDurationMs' | 'timeProportion' | 'sessionProportion' | 'lambda'
    >
  >,
): Promise<void> {
  await initDatabase();
  await db.update(subjectsTable).set(updates).where(eq(subjectsTable.id, subjectId));
}

export async function removeSubjectById(subjectId: string): Promise<void> {
  await initDatabase();
  await db.delete(sessionsTable).where(eq(sessionsTable.subjectId, subjectId));
  await db.delete(subjectsTable).where(eq(subjectsTable.id, subjectId));
}

export async function insertSessionRecord(subjectId: string, durationMs: number): Promise<void> {
  await initDatabase();
  const safeDuration = Math.max(0, Math.round(durationMs));
  await db.insert(sessionsTable).values({
    subjectId,
    durationMs: safeDuration,
    date: new Date(),
  });
}
