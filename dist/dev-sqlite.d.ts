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
export type DevSqlMethod = 'run' | 'all' | 'get' | 'values';
export interface DevSqliteSession {
    readonly engine: 'node:sqlite' | 'sql.js';
    readonly sourcePath: string;
    query: (sql: string, params: unknown[], method: DevSqlMethod) => unknown;
    reset: () => Promise<void>;
    close: () => Promise<void>;
}
/**
 * Opens the deck's `.sqlite` database in a safe temporary copy for dev queries.
 * Returns `null` if no SQLite engine is available in the current Node runtime.
 */
export declare function openDevSqliteSession(sourcePath: string): Promise<DevSqliteSession | null>;
//# sourceMappingURL=dev-sqlite.d.ts.map