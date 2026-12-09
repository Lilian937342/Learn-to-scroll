import { Directory, Filesystem } from '@capacitor/filesystem';
import initSqlJs, {
  type Database as SqlJsDatabase,
  type SqlJsStatic,
  type SqlValue,
} from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { writeFileSafe } from '@/services/fsSafe';

export type LocalSqlMethod = 'run' | 'get' | 'all' | 'values';

export interface LocalDatabaseUri {
  directory: Directory;
  path: string;
}

export interface LocalSqlResult {
  rows: unknown[] | unknown[][] | undefined;
  objects?: Record<string, unknown>[];
}

const SQLITE_HEADER = 'SQLite format 3\0';
const textDecoder = new TextDecoder('utf-8');

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

export function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs({
      locateFile: () => sqlWasmUrl,
    }).catch((error) => {
      sqlJsPromise = null;
      throw error;
    });
  }
  return sqlJsPromise;
}

function decodeBase64(base64: string): Uint8Array {
  const cleaned = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function isValidSqliteBytes(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true; // Empty file initializes a blank SQLite DB
  if (bytes.length < 16) return false;
  return textDecoder.decode(bytes.subarray(0, 16)) === SQLITE_HEADER;
}

function normalizeParams(params: unknown[]): SqlValue[] {
  return params.map((value) => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new TypeError(`Non-finite numeric SQLite parameter: ${String(value)}`);
      }
      return value;
    }
    if (typeof value === 'string' || value instanceof Uint8Array) {
      return value;
    }
    throw new TypeError(`Unsupported SQLite parameter type: ${typeof value}`);
  });
}

export class LocalDatabase {
  database: SqlJsDatabase | null = null;
  readonly uri: LocalDatabaseUri;

  private loadPromise: Promise<void> | null = null;
  private saveTimer: number | null = null;
  private isClosed = false;

  constructor(uri: LocalDatabaseUri) {
    this.uri = {
      directory: uri.directory,
      path: uri.path.replace(/\/{2,}/g, '/'),
    };
  }

  get isLoaded(): boolean {
    return this.database !== null && !this.isClosed;
  }

  async load(): Promise<void> {
    if (this.database && !this.isClosed) return;
    if (this.loadPromise) return this.loadPromise;

    this.isClosed = false;
    this.loadPromise = (async () => {
      const [fileResult, SQL] = await Promise.all([
        Filesystem.readFile({ ...this.uri }),
        getSqlJs(),
      ]);

      const { data } = fileResult;
      const bytes =
        data instanceof Blob
          ? new Uint8Array(await data.arrayBuffer())
          : decodeBase64(data);

      if (!isValidSqliteBytes(bytes)) {
        throw new Error(`File "${this.uri.path}" is not a valid SQLite 3 database.`);
      }

      if (this.database) {
        this.database.close();
      }
      this.database = bytes.length > 0 ? new SQL.Database(bytes) : new SQL.Database();
    })();

    try {
      await this.loadPromise;
    } finally {
      this.loadPromise = null;
    }
  }

  async save(): Promise<void> {
    if (!this.database || this.isClosed) {
      return;
    }

    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    await writeFileSafe({
      ...this.uri,
      data: encodeBase64(this.database.export()),
    });
  }

  scheduleSave(delayMs = 200): void {
    if (!this.database || this.isClosed || typeof window === 'undefined') return;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
    }
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.save().catch((error) => {
        console.error(`[LocalDatabase] Failed to persist "${this.uri.path}":`, error);
      });
    }, delayMs);
  }

  async execute(
    sql: string,
    params: unknown[] = [],
    method: LocalSqlMethod = 'all',
  ): Promise<LocalSqlResult> {
    if (typeof sql !== 'string' || !sql.trim()) {
      throw new Error('SQL statement must be a non-empty string.');
    }

    if (!this.database) {
      await this.load();
    }
    if (!this.database) {
      throw new Error(`LocalDatabase "${this.uri.path}" could not be opened.`);
    }

    const values = normalizeParams(Array.isArray(params) ? params : []);

    if (method === 'run') {
      this.database.run(sql, values);
      this.scheduleSave();
      return { rows: [] };
    }

    const stmt = this.database.prepare(sql);
    try {
      stmt.bind(values);
      const rows: unknown[][] = [];
      const objects: Record<string, unknown>[] = [];
      const columns = stmt.getColumnNames();

      while (stmt.step()) {
        const positional = stmt.get();
        rows.push(positional);
        const obj: Record<string, unknown> = {};
        for (let i = 0; i < columns.length; i += 1) {
          obj[columns[i]] = positional[i];
        }
        objects.push(obj);
      }

      if (method === 'get') {
        return { rows: rows[0], objects: objects.slice(0, 1) };
      }
      return { rows, objects };
    } finally {
      stmt.free();
    }
  }

  async close(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      await this.save().catch(() => {});
    }
    this.isClosed = true;
    if (this.database) {
      this.database.close();
      this.database = null;
    }
  }
}
