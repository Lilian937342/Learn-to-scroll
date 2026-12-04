import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import initSqlJs, { type Database as SqlJsDatabase, type SqlValue } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';

export type ProxyMethod = 'run' | 'all' | 'values' | 'get';
export type SqliteEngine = 'capacitor-sqlite' | 'sql.js-web';

export interface DatabaseRuntimeInfo {
  dbName: string;
  engine: SqliteEngine;
  ready: boolean;
  persisted: boolean;
}

const DB_NAME = 'quadsort';
const IDB_NAME = 'quadsort-sqlite-web';
const IDB_STORE = 'snapshots';
const IDB_KEY = 'quadsort.db';

let nativeConnection: SQLiteConnection | null = null;
let nativeDb: SQLiteDBConnection | null = null;
let webDb: SqlJsDatabase | null = null;
let activeEngine: SqliteEngine = Capacitor.isNativePlatform() ? 'capacitor-sqlite' : 'sql.js-web';
let isReady = false;
let isPersisted = false;
let initPromise: Promise<void> | null = null;
let persistTimer: number | null = null;

function openIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readWebSnapshot(): Promise<Uint8Array | null> {
  const idb = await openIndexedDb();
  if (!idb) return null;

  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => {
        const result = req.result;
        idb.close();
        if (result instanceof Uint8Array) {
          resolve(result);
        } else if (result instanceof ArrayBuffer) {
          resolve(new Uint8Array(result));
        } else {
          resolve(null);
        }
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

async function writeWebSnapshot(bytes: Uint8Array): Promise<boolean> {
  const idb = await openIndexedDb();
  if (!idb) return false;

  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(bytes, IDB_KEY);
      tx.oncomplete = () => {
        idb.close();
        resolve(true);
      };
      tx.onerror = () => {
        idb.close();
        resolve(false);
      };
    } catch {
      idb.close();
      resolve(false);
    }
  });
}

function scheduleWebPersist() {
  if (!webDb || typeof window === 'undefined') return;
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
  }
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    if (!webDb) return;
    const exported = webDb.export();
    void writeWebSnapshot(exported).then((ok) => {
      if (ok) isPersisted = true;
    });
  }, 80);
}

function normalizeSqlParams(params: unknown[]): SqlValue[] {
  return params.map((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'number' || typeof value === 'string') return value;
    if (value instanceof Uint8Array) return value;
    return String(value);
  });
}

async function openNativeSqlite(): Promise<void> {
  nativeConnection = new SQLiteConnection(CapacitorSQLite);
  const consistency = await nativeConnection.checkConnectionsConsistency();
  const existing = await nativeConnection.isConnection(DB_NAME, false);

  if (consistency.result && existing.result) {
    nativeDb = await nativeConnection.retrieveConnection(DB_NAME, false);
  } else {
    nativeDb = await nativeConnection.createConnection(
      DB_NAME,
      false,
      'no-encryption',
      1,
      false,
    );
  }

  await nativeDb.open();
  activeEngine = 'capacitor-sqlite';
  isPersisted = true;
}

async function openWebSqlite(): Promise<void> {
  const SQL = await initSqlJs({
    locateFile: () => sqlWasmUrl,
  });

  const savedBytes = await readWebSnapshot();
  webDb = savedBytes ? new SQL.Database(savedBytes) : new SQL.Database();
  activeEngine = 'sql.js-web';
  isPersisted = typeof indexedDB !== 'undefined';
}

export async function openSqliteAdapter(): Promise<void> {
  if (isReady) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (Capacitor.isNativePlatform()) {
      await openNativeSqlite();
    } else {
      await openWebSqlite();
    }
    isReady = true;
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    throw error;
  }
}

export async function executeDdlStatements(statements: string[]): Promise<void> {
  await openSqliteAdapter();

  if (nativeDb) {
    for (const statement of statements) {
      await nativeDb.execute(statement);
    }
    return;
  }

  if (webDb) {
    for (const statement of statements) {
      webDb.run(statement);
    }
    scheduleWebPersist();
  }
}

/**
 * Executes a parameterized SQL statement for Drizzle's `sqlite-proxy` driver.
 * Returns positional row arrays matching Drizzle's SQLiteRemoteSession contract.
 */
export async function executeProxyQuery(
  sqlText: string,
  params: unknown[],
  method: ProxyMethod,
  rowMode: 'array' | 'object' = 'array',
): Promise<{ rows: unknown[] }> {
  await openSqliteAdapter();
  const boundParams = normalizeSqlParams(params);

  if (nativeDb) {
    if (method === 'run') {
      await nativeDb.run(sqlText, boundParams);
      return { rows: [] };
    }

    const result = await nativeDb.query(sqlText, boundParams);
    const values = result.values ?? [];

    if (rowMode === 'object') {
      const columns = (result as unknown as { columns?: string[] }).columns ?? [];
      const rowsAsObjects = values.map((row) => {
        if (Array.isArray(row)) {
          return Object.fromEntries(columns.map((column, index) => [column, row[index]]));
        }
        return row;
      }) as unknown[];

      if (method === 'get') {
        return { rows: rowsAsObjects[0] as unknown[] };
      }
      return { rows: rowsAsObjects };
    }

    const rowsAsArrays = values.map((row) =>
      Array.isArray(row) ? row : Object.values(row),
    );

    if (method === 'get') {
      return { rows: rowsAsArrays[0] as unknown[] };
    }
    return { rows: rowsAsArrays };
  }

  if (webDb) {
    if (method === 'run') {
      webDb.run(sqlText, boundParams);
      scheduleWebPersist();
      return { rows: [] };
    }

    const stmt = webDb.prepare(sqlText);
    try {
      stmt.bind(boundParams);
      if (rowMode === 'object') {
        const rowsAsObjects: Record<string, unknown>[] = [];
        while (stmt.step()) {
          rowsAsObjects.push(stmt.getAsObject() as Record<string, unknown>);
        }
        if (method === 'get') {
          return { rows: (rowsAsObjects[0] ?? []) as unknown as unknown[] };
        }
        return { rows: rowsAsObjects };
      }

      const rowsAsArrays: unknown[][] = [];
      while (stmt.step()) {
        rowsAsArrays.push(stmt.get());
      }

      if (method === 'get') {
        return { rows: rowsAsArrays[0] as unknown[] };
      }
      return { rows: rowsAsArrays };
    } finally {
      stmt.free();
    }
  }

  return { rows: [] };
}

export function getDatabaseRuntimeInfo(): DatabaseRuntimeInfo {
  return {
    dbName: DB_NAME,
    engine: activeEngine,
    ready: isReady,
    persisted: isPersisted,
  };
}