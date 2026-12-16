/**
 * Quadsort Deck SDK — Deck Build Configuration (`config.ts`)
 *
 * Pure TypeScript definitions and helper for optional `quadsort.config.ts` files.
 * Contains zero Node.js built-ins so importing `defineDeckConfig` never pulls
 * server-only code into browser/worker bundles.
 */
import type { DeckMetadata } from './metadata.js';
/**
 * Subset of Vite's `UserConfig` accepted inside `quadsort.config.ts`.
 * Kept structurally typed so projects without `@types/vite` or using Vite 5–8 all type-check cleanly.
 */
export interface DeckViteOptions {
    plugins?: unknown[];
    resolve?: Record<string, unknown>;
    css?: Record<string, unknown>;
    define?: Record<string, unknown>;
    envPrefix?: string | string[];
    esbuild?: Record<string, unknown> | false;
    oxc?: Record<string, unknown> | false;
    assetsInclude?: string | RegExp | Array<string | RegExp>;
    [key: string]: unknown;
}
export interface CustomBuildContext {
    /** Absolute path to the deck project root directory. */
    rootDir: string;
    /** Absolute path to the output deck directory (e.g. `dist-deck`). */
    outDir: string;
    /** Validated contents of `metadata.json`. */
    metadata: DeckMetadata;
    /** Copies `metadata.json`, the SQLite database file, and optional `media/` into `outDir`. */
    copyStaticAssets: () => Promise<void>;
}
export interface DeckBuildHookContext {
    rootDir: string;
    outDir: string;
    zipPath: string | null;
    metadata: DeckMetadata;
}
export interface QuadsortDeckConfig {
    /**
     * Source directory containing `algorithm.*`, `models/`, and optional `settings/`.
     * When omitted, the builder auto-detects `src/` if present, otherwise uses the project root.
     */
    srcDir?: string;
    /**
     * Path to `metadata.json` relative to the project root.
     * @default "metadata.json"
     */
    metadata?: string;
    /**
     * Path to the algorithm Web Worker entry file (e.g. `src/algorithm.ts`).
     * Auto-discovered if omitted (`src/algorithm.{ts,mts,js,mjs}` or `algorithm.{ts,mts,js,mjs}`).
     */
    algorithm?: string;
    /**
     * Path to the deck's SQLite database file (`.sqlite`, `.sqlite3`, or `.db`).
     * Auto-discovered at project root (or `db/`) if omitted.
     */
    database?: string;
    /**
     * Directory containing card model subfolders (e.g. `src/models`).
     * Auto-discovered (`src/models` or `models`) if omitted.
     */
    modelsDir?: string;
    /**
     * Directory containing the optional deck settings/dashboard webapp (e.g. `src/settings`).
     * Auto-discovered (`src/settings`, `settings`, `src/dashboard`, `dashboard`) if omitted.
     */
    settingsDir?: string;
    /**
     * Directory containing static media assets copied verbatim to `dist-deck/media/`.
     * Auto-discovered (`media` or `public/media`) if omitted.
     */
    mediaDir?: string | false;
    /**
     * Output directory for the unpacked Quadsort deck.
     * @default "dist-deck"
     */
    outDir?: string;
    /**
     * Output `.zip` archive path relative to the project root (or `false` to skip zip creation).
     * @default "deck.zip"
     */
    zipFile?: string | false;
    /**
     * Whether to minify bundled JS/CSS outputs.
     * @default true
     */
    minify?: boolean;
    /**
     * Path to a Vite config file (`vite.config.ts`) to inherit plugins, aliases, and CSS config from,
     * or `false` to ignore any `vite.config.*` in the project root.
     * @default auto-detected from project root
     */
    viteConfigFile?: string | false;
    /**
     * Inline Vite configuration merged on top of any detected `vite.config.*`
     * (e.g., `plugins: [react(), tailwindcss()]`, `resolve.alias`, `css`, `define`).
     */
    vite?: DeckViteOptions;
    /**
     * Optional Vite overrides applied specifically when bundling `algorithm.js`.
     * By default, inherits `resolve` and `define` from `vite` / `vite.config.*`.
     */
    algorithmVite?: DeckViteOptions;
    /**
     * Bundler engine to use:
     * - `'vite'` (default): Uses the deck project's Vite + framework plugins to build `algorithm.js` and all HTML entries.
     * - `'custom'`: Delegates compilation to `customBuild(ctx)` (for Webpack, Parcel, Rspack, or prebuilt decks),
     *   then runs Quadsort validation and `deck.zip` packaging automatically.
     * @default "vite"
     */
    bundler?: 'vite' | 'custom';
    /**
     * Custom build function invoked when `bundler: 'custom'`.
     * Must populate `ctx.outDir` with `algorithm.js` and `models/**` (and call `await ctx.copyStaticAssets()`
     * or write `metadata.json`, `.sqlite`, and `media/` directly).
     */
    customBuild?: (ctx: CustomBuildContext) => Promise<void> | void;
    /**
     * Optional lifecycle hooks (e.g. generate/seed the `.sqlite` file in `beforeBuild`).
     */
    hooks?: {
        beforeBuild?: (ctx: {
            rootDir: string;
            outDir: string;
        }) => Promise<void> | void;
        afterBuild?: (ctx: DeckBuildHookContext) => Promise<void> | void;
    };
}
/**
 * Identity helper providing full TypeScript autocomplete for `quadsort.config.ts`.
 */
export declare function defineDeckConfig(config: QuadsortDeckConfig): QuadsortDeckConfig;
//# sourceMappingURL=config.d.ts.map