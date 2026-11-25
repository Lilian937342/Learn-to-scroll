import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { INITIAL_MIGRATION_STATEMENTS } from '@/db/migrations';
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
    return executeProxyQuery(sqlText, params, method);
  },
  { schema },
);

let migrated = false;
let bootstrapPromise: Promise<void> | null = null;

export async function initDatabase(): Promise<void> {
  if (migrated) return;
  if (bootstrapPromise) return bootstrapPromise;

  bootstrapPromise = (async () => {
    await openSqliteAdapter();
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
