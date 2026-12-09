import { eq } from 'drizzle-orm';
import { db, initDatabase } from '@/db/client';
import {
  sessionsTable,
  subjectsTable,
  type NewSubjectRow,
  type SessionRow,
  type SubjectRow,
} from '@/db/schema';

export type SubjectWithSessions = SubjectRow & {
  sessions: SessionRow[];
};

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

export async function getSubjectById(subjectId: string): Promise<SubjectWithSessions | null> {
  await initDatabase();
  const found = await db.query.subjects.findFirst({
    where: eq(subjectsTable.id, subjectId),
    with: {
      sessions: true,
    },
  });
  return found ?? null;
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
