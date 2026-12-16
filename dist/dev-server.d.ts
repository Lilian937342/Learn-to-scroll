/**
 * Quadsort Deck SDK — Interactive Dev Workbench Server (`dev-server.ts`)
 *
 * Starts the deck project's own Vite dev server (preserving full framework HMR:
 * React Fast Refresh, Vue SFC HMR, Svelte HMR, Tailwind CSS live compilation, etc.)
 * wrapped in a 3-tab Quadsort Workbench UI with live iframe rendering, host bridge
 * mocking, editable shared stylesheet, and a side-by-side bridge event console.
 */
import type { DeckMetadata } from './metadata.js';
export interface StartDevServerOptions {
    /** Path to the deck project root directory (defaults to `process.cwd()`). */
    rootDir?: string;
    /** Optional explicit path to `quadsort.config.{ts,mjs,js,cjs}`. */
    configFile?: string;
    /** Port for the dev workbench server (default: 4173). */
    port?: number;
    /** Host interface to bind (default: 'localhost'; pass '0.0.0.0' or true for LAN). */
    host?: string | boolean;
    /** Open the workbench URL in the default browser on startup. */
    open?: boolean;
    /** Suppress informational console logs. */
    quiet?: boolean;
}
export interface DevManifestModel {
    versoPath: string;
    name: string;
    mode: 'single' | 'flip';
    frontUrl: string;
    backUrl: string | null;
    frontSource: string;
    backSource: string | null;
}
export interface DevManifestSettings {
    url: string;
    source: string;
}
export interface DevDeckManifest {
    rootDir: string;
    deckSlug: string;
    metadata: DeckMetadata | null;
    metadataError: string | null;
    models: DevManifestModel[];
    settings: DevManifestSettings | null;
    mediaFiles: string[];
    hasAlgorithm: boolean;
    algorithmSource: string | null;
    algorithmUrl: string | null;
    databaseName: string | null;
    sqliteEngine: 'node:sqlite' | 'sql.js' | null;
    warnings: string[];
}
export interface StartedDevServer {
    url: string;
    port: number;
    rootDir: string;
    close: () => Promise<void>;
}
/**
 * Starts the interactive Quadsort Deck Dev Workbench on top of the deck project's Vite dev server.
 */
export declare function startDevServer(options?: StartDevServerOptions): Promise<StartedDevServer>;
//# sourceMappingURL=dev-server.d.ts.map