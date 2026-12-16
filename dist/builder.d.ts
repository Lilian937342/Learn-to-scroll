/**
 * Quadsort Deck SDK — Deck Build Engine (`builder.ts`)
 *
 * Node.js programmatic builder powering `quadsort-deck build`.
 * Compiles a deck source project (Vanilla TS/JS, React, Vue, Svelte, Tailwind, etc.)
 * into a Quadsort-ready `dist-deck/` directory and an importable `deck.zip` archive.
 */
import { type DeckMetadata } from './metadata.js';
export interface BuildDeckOptions {
    /** Path to the deck project root directory (defaults to `process.cwd()`). */
    rootDir?: string;
    /** Optional explicit path to `quadsort.config.{ts,mjs,js,cjs}`. */
    configFile?: string;
    /** Override output directory (default: `dist-deck`). */
    outDir?: string;
    /** Override output zip file path, or `false` to skip zipping (default: `deck.zip`). */
    zipFile?: string | false;
    /** Override minification (default: `true`). */
    minify?: boolean;
    /** Suppress informational console output. */
    quiet?: boolean;
}
export interface BuiltHtmlEntrySummary {
    kind: 'model' | 'settings';
    /** Relative source path from `rootDir`. */
    source: string;
    /** Relative output path inside `outDir` (e.g. `models/flashcard/front.html`). */
    output: string;
}
export interface DeckValidationResult {
    valid: boolean;
    errors: string[];
    warnings: string[];
    modelDirs: string[];
    hasSettings: boolean;
    dbFileName: string | null;
}
export interface BuildDeckResult {
    rootDir: string;
    outDir: string;
    zipPath: string | null;
    zipSizeBytes: number | null;
    metadata: DeckMetadata;
    dbFileName: string;
    entries: BuiltHtmlEntrySummary[];
    mediaFileCount: number;
    warnings: string[];
    durationMs: number;
}
/**
 * Validates an unpacked deck directory against Quadsort's runtime and `.zip` importer rules.
 */
export declare function validateBuiltDeck(outDir: string): Promise<DeckValidationResult>;
/**
 * Packages an unpacked `dist-deck/` directory into a Quadsort-compatible `.zip` archive.
 */
export declare function packageDeckZip(outDir: string, zipPath: string): Promise<number>;
/**
 * Builds a complete Quadsort deck project into `dist-deck/` and packages `deck.zip`.
 */
export declare function buildDeck(options?: BuildDeckOptions): Promise<BuildDeckResult>;
//# sourceMappingURL=builder.d.ts.map