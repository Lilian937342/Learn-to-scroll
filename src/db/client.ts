import { drizzle } from 'drizzle-orm/sqlite-proxy';
import {
  INITIAL_MIGRATION_STATEMENTS,
  REQUIRED_SESSION_COLUMNS,
  REQUIRED_SUBJECT_COLUMNS,
} from '@/db/migrations';
import { schema } from '@/db/schema';
import {
  executeDdlStatements,
  executeProxyQuery,
  getDatabaseRuntimeInfo,
  openSqliteAdapter,
  type DatabaseRuntimeInfo,
} from '@/db/sqliteAdapter';

export const db = drizzle(
  async (sqlText, params, method) => {
    return executeProxyQuery(sqlText, params, method, 'array');
  },
  { schema },
);

let migrated = false;
let bootstrapPromise: Promise<void> | null = null;

async function getTableColumns(tableName: 'subjects' | 'sessions'): Promise<string[]> {
  const result = await executeProxyQuery(`PRAGMA table_info(${tableName})`, [], 'all', 'array');
  const rows = Array.isArray(result.rows) ? result.rows : [];
  return rows
    .map((row) => (Array.isArray(row) && typeof row[1] === 'string' ? row[1] : null))
    .filter((name): name is string => name !== null);
}

async function migrateLegacyTablesIfNeeded(): Promise<void> {
  const [subjectCols, sessionCols] = await Promise.all([
    getTableColumns('subjects'),
    getTableColumns('sessions'),
  ]);

  const hasLegacySubjects =
    subjectCols.length > 0 &&
    REQUIRED_SUBJECT_COLUMNS.some((col) => !subjectCols.includes(col));

  const hasLegacySessions =
    sessionCols.length > 0 &&
    REQUIRED_SESSION_COLUMNS.some((col) => !sessionCols.includes(col));

  if (hasLegacySubjects) {
    // Drop incompatible pre-refactor tables (preserving app_state settings)
    await executeDdlStatements([
      'DROP TABLE IF EXISTS sessions;',
      'DROP TABLE IF EXISTS subjects;',
    ]);
  } else if (hasLegacySessions) {
    await executeDdlStatements(['DROP TABLE IF EXISTS sessions;']);
  }
}

export async function initDatabase(): Promise<void> {
  if (migrated) return;
  if (bootstrapPromise) return bootstrapPromise;

  bootstrapPromise = (async () => {
    await openSqliteAdapter();
    await migrateLegacyTablesIfNeeded();
    await executeDdlStatements(INITIAL_MIGRATION_STATEMENTS);
    migrated = true;
  })();

  try {
    await bootstrapPromise;
  } catch (error) {
    bootstrapPromise = null;
    throw error;
  }
}

export function getDatabaseStatus(): DatabaseRuntimeInfo {
  return getDatabaseRuntimeInfo();
}
