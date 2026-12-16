/**
 * Quadsort Deck SDK — Dev Server SQLite Runner (`dev-sqlite.ts`)
 *
 * Executes real SQL queries against a deck's `.sqlite` / `.sqlite3` / `.db` file
 * inside `quadsort-deck dev` using a safe temporary copy (so dev experiments never
 * corrupt the source database file, with instant reset support).
 *
 * Uses Node.js built-in `node:sqlite` (`DatabaseSync`, Node >= 22.5) with an automatic
 * `sql.js` fallback for older Node versions when `sql.js` is installed in the workspace.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export type DevSqlMethod = 'run' | 'all' | 'get' | 'values';

interface NodeSqliteStatementLike {
  setReturnArrays?: (enabled: boolean) => void;
  all: (...params: unknown[]) => unknown[];
  get: (...params: unknown[]) => unknown;
  run: (...params: unknown[]) => unknown;
}

interface NodeSqliteDatabaseLike {
  prepare: (sql: string) => NodeSqliteStatementLike;
  close: () => void;
}

interface SqlJsDatabaseLike {
  prepare: (sql: string) => {
    bind: (params?: unknown[]) => boolean;
    step: () => boolean;
    get: () => unknown[];
    free: () => void;
  };
  run: (sql: string, params?: unknown[]) => void;
  close: () => void;
}

export interface DevSqliteSession {
  readonly engine: 'node:sqlite' | 'sql.js';
  readonly sourcePath: string;
  query: (sql: string, params: unknown[], method: DevSqlMethod) => unknown;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

function normalizeSqlParams(params: unknown[]): unknown[] {
  return params.map((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') return value;
    if (value instanceof Uint8Array) return value;
    if (Array.isArray(value) && value.every((n) => typeof n === 'number')) {
      return new Uint8Array(value);
    }
    return JSON.stringify(value);
  });
}

function rowToPositionalArray(row: unknown): unknown[] {
  if (Array.isArray(row)) return row;
  if (row && typeof row === 'object') {
    return Object.values(row as Record<string, unknown>);
  }
  return [row];
}

async function tryLoadNodeSqlite(): Promise<
  (new (location: string) => NodeSqliteDatabaseLike) | null
> {
  try {
    const specifier = 'node:sqlite';
    const mod = (await import(specifier)) as {
      DatabaseSync?: new (location: string) => NodeSqliteDatabaseLike;
    };
    return typeof mod.DatabaseSync === 'function' ? mod.DatabaseSync : null;
  } catch {
    return null;
  }
}

async function tryLoadSqlJs(): Promise<
  ((config?: Record<string, unknown>) => Promise<{ Database: new (data?: Uint8Array) => SqlJsDatabaseLike }>) | null
> {
  try {
    const specifier = 'sql.js';
    const mod = (await import(specifier)) as {
      default?: (config?: Record<string, unknown>) => Promise<{
        Database: new (data?: Uint8Array) => SqlJsDatabaseLike;
      }>;
    };
    return typeof mod.default === 'function' ? mod.default : null;
  } catch {
    return null;
  }
}

/**
 * Opens the deck's `.sqlite` database in a safe temporary copy for dev queries.
 * Returns `null` if no SQLite engine is available in the current Node runtime.
 */
export async function openDevSqliteSession(sourcePath: string): Promise<DevSqliteSession | null> {
  const DatabaseSyncCtor = await tryLoadNodeSqlite();
  if (DatabaseSyncCtor) {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quadsort-dev-db-'));
    const tempDbPath = path.join(tempDir, path.basename(sourcePath));
    await fs.copyFile(sourcePath, tempDbPath);
    let db: NodeSqliteDatabaseLike = new DatabaseSyncCtor(tempDbPath);

    return {
      engine: 'node:sqlite',
      sourcePath,
      query(sql: string, params: unknown[], method: DevSqlMethod): unknown {
        const bound = normalizeSqlParams(params);
        const stmt = db.prepare(sql);
        if (typeof stmt.setReturnArrays === 'function') {
          stmt.setReturnArrays(true);
        }

        if (method === 'run') {
          stmt.run(...bound);
          return [];
        }

        if (method === 'get') {
          const row = stmt.get(...bound);
          return row === undefined ? undefined : rowToPositionalArray(row);
        }

        const rows = stmt.all(...bound);
        return rows.map(rowToPositionalArray);
      },
      async reset(): Promise<void> {
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
        await fs.copyFile(sourcePath, tempDbPath);
        db = new DatabaseSyncCtor(tempDbPath);
      },
      async close(): Promise<void> {
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
        await fs.rm(tempDir, { recursive: true, force: true });
      },
    };
  }

  const initSqlJs = await tryLoadSqlJs();
  if (initSqlJs) {
    const SQL = await initSqlJs();
    const initialBytes = new Uint8Array(await fs.readFile(sourcePath));
    let db: SqlJsDatabaseLike = new SQL.Database(initialBytes);

    return {
      engine: 'sql.js',
      sourcePath,
      query(sql: string, params: unknown[], method: DevSqlMethod): unknown {
        const bound = normalizeSqlParams(params);
        if (method === 'run') {
          db.run(sql, bound);
          return [];
        }

        const stmt = db.prepare(sql);
        try {
          if (bound.length > 0) stmt.bind(bound);
          if (method === 'get') {
            return stmt.step() ? stmt.get() : undefined;
          }
          const rows: unknown[][] = [];
          while (stmt.step()) {
            rows.push(stmt.get());
          }
          return rows;
        } finally {
          stmt.free();
        }
      },
      async reset(): Promise<void> {
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
        const freshBytes = new Uint8Array(await fs.readFile(sourcePath));
        db = new SQL.Database(freshBytes);
      },
      async close(): Promise<void> {
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
      },
    };
  }

  return null;
}
