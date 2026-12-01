import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic, type SqlValue } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';

export type DeckSqlMethod = 'all' | 'get' | 'run' | 'values';

export interface DeckSqlRequest {
  sql: string;
  params: unknown[];
  method?: DeckSqlMethod;
}

export interface DeckSqlResponse {
  rows: Record<string, unknown>[];
  rawRows: unknown[][];
}

const IDB_NAME = 'quadsort-deck-dbs';
const IDB_STORE = 'deck_sqlite_bytes';
const SAFE_SUBJECT_ID = /^[a-z0-9][a-z0-9_-]{1,64}$/;

let sqlJsPromise: Promise<SqlJsStatic> | null = null;
let nativeSqliteManager: SQLiteConnection | null = null;

const openWebDeckDbs = new Map<string, SqlJsDatabase>();
const openNativeDeckDbs = new Map<string, SQLiteDBConnection>();
const persistTimers = new Map<string, number>();

function assertSafeSubjectId(subjectId: string): string {
  if (!SAFE_SUBJECT_ID.test(subjectId)) {
    throw new Error(`Invalid subject ID: ${subjectId}`);
  }
  return subjectId;
}

export function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs({
      locateFile: () => sqlWasmUrl,
    });
  }
  return sqlJsPromise;
}

function openDeckIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readDeckDbBytes(subjectId: string): Promise<Uint8Array | null> {
  const idb = await openDeckIdb();
  if (!idb) return null;

  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(subjectId);
      req.onsuccess = () => {
        const res = req.result;
        idb.close();
        if (res instanceof Uint8Array) resolve(res);
        else if (res instanceof ArrayBuffer) resolve(new Uint8Array(res));
        else resolve(null);
      };
      req.onerror = () => {
        idb.close();
        resolve(null);
      };
    } catch {
      idb.close();
      resolve(null);
    }
  });
}

async function writeDeckDbBytes(subjectId: string, bytes: Uint8Array): Promise<void> {
  const idb = await openDeckIdb();
  if (!idb) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(bytes, subjectId);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      idb.close();
      resolve();
    }
  });
}

async function removeDeckDbBytes(subjectId: string): Promise<void> {
  const idb = await openDeckIdb();
  if (!idb) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(subjectId);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      idb.close();
      resolve();
    }
  });
}

function schedulePersistWebDeck(subjectId: string, db: SqlJsDatabase) {
  const existing = persistTimers.get(subjectId);
  if (existing !== undefined) {
    window.clearTimeout(existing);
  }
  const timer = window.setTimeout(() => {
    persistTimers.delete(subjectId);
    const snapshot = db.export();
    void writeDeckDbBytes(subjectId, snapshot);
  }, 60);
  persistTimers.set(subjectId, timer);
}

function normalizeParams(params: unknown[]): SqlValue[] {
  if (!Array.isArray(params)) return [];
  return params.map((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'number' || typeof value === 'string') return value;
    if (value instanceof Uint8Array) return value;
    return String(value);
  });
}

async function getWebDeckDb(subjectId: string): Promise<SqlJsDatabase> {
  const safeId = assertSafeSubjectId(subjectId);
  const cached = openWebDeckDbs.get(safeId);
  if (cached) return cached;

  const SQL = await getSqlJs();
  const bytes = await readDeckDbBytes(safeId);
  const db = bytes ? new SQL.Database(bytes) : new SQL.Database();
  openWebDeckDbs.set(safeId, db);
  return db;
}

async function getNativeDeckDb(subjectId: string): Promise<SQLiteDBConnection | null> {
  const safeId = assertSafeSubjectId(subjectId);
  const cached = openNativeDeckDbs.get(safeId);
  if (cached) return cached;

  try {
    if (!nativeSqliteManager) {
      nativeSqliteManager = new SQLiteConnection(CapacitorSQLite);
    }
    const dbName = `deck_${safeId}`;
    const existing = await nativeSqliteManager.isConnection(dbName, false);
    const conn = existing.result
      ? await nativeSqliteManager.retrieveConnection(dbName, false)
      : await nativeSqliteManager.createConnection(dbName, false, 'no-encryption', 1, false);
    await conn.open();
    openNativeDeckDbs.set(safeId, conn);
    return conn;
  } catch {
    return null;
  }
}

/**
 * Registers the binary `database.db` extracted from an imported ZIP deck so its
 * isolated Algorithm Worker can immediately execute parameterized SQL against it.
 */
export async function registerDeckDatabaseBytes(
  subjectId: string,
  dbBytes: Uint8Array,
): Promise<void> {
  const safeId = assertSafeSubjectId(subjectId);
  await closeDeckDatabase(safeId);

  const SQL = await getSqlJs();
  const db = new SQL.Database(dbBytes);
  openWebDeckDbs.set(safeId, db);
  await writeDeckDbBytes(safeId, dbBytes);
}

/**
 * Executes a single parameterized SQL query (`{ sql, params }` from Drizzle `.toSQL()`)
 * scoped exclusively to the given subject's isolated `database.db` connection.
 */
export async function executeDeckSql(
  subjectId: string,
  request: DeckSqlRequest,
): Promise<DeckSqlResponse> {
  const safeId = assertSafeSubjectId(subjectId);
  const sqlText = typeof request.sql === 'string' ? request.sql.trim() : '';
  if (!sqlText) {
    throw new Error('SQL query cannot be empty.');
  }

  const boundParams = normalizeParams(request.params ?? []);
  const method: DeckSqlMethod = request.method ?? 'all';

  // Use native CapacitorSQLite if a native deck connection is active, otherwise use
  // the imported deck's SQLite binary loaded in sql.js (which works identically on web & native).
  if (Capacitor.isNativePlatform() && !openWebDeckDbs.has(safeId)) {
    const existingBytes = await readDeckDbBytes(safeId);
    if (!existingBytes) {
      const nativeDb = await getNativeDeckDb(safeId);
      if (nativeDb) {
        if (method === 'run') {
          await nativeDb.run(sqlText, boundParams);
          return { rows: [], rawRows: [] };
        }
        const res = await nativeDb.query(sqlText, boundParams);
        const rows = (res.values ?? []) as Record<string, unknown>[];
        const rawRows = rows.map((row) => Object.values(row));
        return {
          rows: method === 'get' ? rows.slice(0, 1) : rows,
          rawRows: method === 'get' ? rawRows.slice(0, 1) : rawRows,
        };
      }
    }
  }

  const db = await getWebDeckDb(safeId);

  if (method === 'run') {
    db.run(sqlText, boundParams);
    schedulePersistWebDeck(safeId, db);
    return { rows: [], rawRows: [] };
  }

  const stmt = db.prepare(sqlText);
  try {
    stmt.bind(boundParams);
    const columnNames = stmt.getColumnNames();
    const rows: Record<string, unknown>[] = [];
    const rawRows: unknown[][] = [];

    while (stmt.step()) {
      const values = stmt.get();
      rawRows.push(values);
      const record: Record<string, unknown> = {};
      for (let i = 0; i < columnNames.length; i++) {
        record[columnNames[i]] = values[i];
      }
      rows.push(record);
      if (method === 'get') {
        break;
      }
    }

    // Persist if the query included a RETURNING mutation or write statement.
    if (/^(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|REPLACE)\b/i.test(sqlText)) {
      schedulePersistWebDeck(safeId, db);
    }

    return { rows, rawRows };
  } finally {
    stmt.free();
  }
}

export async function closeDeckDatabase(subjectId: string): Promise<void> {
  const safeId = assertSafeSubjectId(subjectId);

  const pendingTimer = persistTimers.get(safeId);
  if (pendingTimer !== undefined) {
    window.clearTimeout(pendingTimer);
    persistTimers.delete(safeId);
  }

  const webDb = openWebDeckDbs.get(safeId);
  if (webDb) {
    try {
      await writeDeckDbBytes(safeId, webDb.export());
    } catch {
      // Ignore export failures on close.
    }
    webDb.close();
    openWebDeckDbs.delete(safeId);
  }

  const nativeDb = openNativeDeckDbs.get(safeId);
  if (nativeDb && nativeSqliteManager) {
    try {
      await nativeDb.close();
      await nativeSqliteManager.closeConnection(`deck_${safeId}`, false);
    } catch {
      // Ignore native close errors.
    }
    openNativeDeckDbs.delete(safeId);
  }
}

export async function deleteDeckDatabase(subjectId: string): Promise<void> {
  const safeId = assertSafeSubjectId(subjectId);
  await closeDeckDatabase(safeId);
  await removeDeckDbBytes(safeId);
}
