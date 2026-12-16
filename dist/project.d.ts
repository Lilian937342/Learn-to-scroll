/**
 * Quadsort Deck SDK — Shared Project Discovery & Vite Loader (`project.ts`)
 *
 * Shared by both `quadsort-deck build` and `quadsort-deck dev` so both commands
 * enforce the exact same folder architecture, config loading, and project Vite resolution.
 */
import type { DeckViteOptions, QuadsortDeckConfig } from './config.js';
import { type DeckMetadata } from './metadata.js';
export interface DiscoveredHtmlEntry {
    kind: 'model' | 'settings';
    absSourcePath: string;
    relOutDir: string;
    htmlFileName: string;
}
export interface DiscoveredModelGroup {
    /** Path relative to deck root, e.g. `models/flashcard` or `models/audio/quiz`. */
    versoPath: string;
    /** Short model name relative to `models/`, e.g. `flashcard` or `audio/quiz`. */
    name: string;
    mode: 'single' | 'flip';
    front: DiscoveredHtmlEntry;
    back: DiscoveredHtmlEntry | null;
}
export interface ViteDevServerLike {
    listen: (port?: number, isRestart?: boolean) => Promise<ViteDevServerLike>;
    close: () => Promise<void>;
    printUrls?: () => void;
    resolvedUrls?: {
        local: string[];
        network: string[];
    } | null;
    httpServer?: {
        address: () => string | {
            port: number;
            address: string;
        } | null;
    } | null;
    ws?: {
        send: (payload: Record<string, unknown>) => void;
    };
    watcher?: {
        on: (event: string, listener: (filePath: string) => void) => void;
    };
}
export interface ViteModuleLike {
    version?: string;
    build: (inlineConfig: Record<string, unknown>) => Promise<unknown>;
    createServer: (inlineConfig: Record<string, unknown>) => Promise<ViteDevServerLike>;
    loadConfigFromFile: (configEnv: {
        command: 'build' | 'serve';
        mode: string;
    }, configFile?: string, configRoot?: string, logLevel?: string) => Promise<{
        path: string;
        config: Record<string, unknown>;
        dependencies: string[];
    } | null>;
}
export declare const CONFIG_CANDIDATES: readonly ["quadsort.config.ts", "quadsort.config.mts", "quadsort.config.mjs", "quadsort.config.js", "quadsort.config.cjs"];
export declare const VITE_CONFIG_CANDIDATES: readonly ["vite.config.ts", "vite.config.mts", "vite.config.mjs", "vite.config.js", "vite.config.cjs"];
export declare const ALGORITHM_EXTENSIONS: readonly [".ts", ".mts", ".js", ".mjs"];
export declare const DB_EXTENSION_RE: RegExp;
export declare const MODEL_PRIMARY_FILES: Set<string>;
export declare const MODEL_PRIMARY_ORDER: readonly ["front.html", "app.html", "index.html"];
export declare const MODEL_HTML_FILES: Set<string>;
export declare const SETTINGS_ENTRY_ORDER: readonly ["index.html", "app.html", "front.html"];
export declare const IGNORED_DIRS: Set<string>;
export declare const IGNORED_FILES: Set<string>;
export declare function toPosix(filePath: string): string;
export declare function isDirectory(target: string): Promise<boolean>;
export declare function isFile(target: string): Promise<boolean>;
/**
 * Resolves `vite` from the deck project's own `node_modules` first (walking upward for monorepos),
 * then falls back to the SDK's module resolution path. Handles ESM-only Vite 6/7/8 packages cleanly.
 */
export declare function resolveAndLoadVite(rootDir: string): Promise<ViteModuleLike | null>;
export declare function getViteMajorVersion(vite: ViteModuleLike): number;
export declare function findFirstExistingFile(dir: string, candidates: readonly string[]): Promise<string | null>;
export declare function loadQuadsortConfig(rootDir: string, explicitConfigFile: string | undefined, vite: ViteModuleLike | null, command?: 'build' | 'serve'): Promise<{
    configPath: string | null;
    config: QuadsortDeckConfig;
}>;
export declare function loadProjectViteConfig(rootDir: string, viteConfigFile: string | false | undefined, vite: ViteModuleLike, command?: 'build' | 'serve'): Promise<DeckViteOptions>;
export declare function mergeViteOptions(base: DeckViteOptions, override?: DeckViteOptions): DeckViteOptions;
export declare function readValidatedMetadata(rootDir: string, config: QuadsortDeckConfig): Promise<{
    metadataPath: string;
    metadata: DeckMetadata;
}>;
export declare function discoverAlgorithmEntry(rootDir: string, config: QuadsortDeckConfig): Promise<string>;
export declare function discoverDatabaseFile(rootDir: string, config: QuadsortDeckConfig, warnings: string[]): Promise<string>;
export declare function discoverModelsDir(rootDir: string, config: QuadsortDeckConfig): Promise<string>;
export declare function discoverModelsDirOptional(rootDir: string, config: QuadsortDeckConfig): Promise<string | null>;
export declare function discoverSettingsDir(rootDir: string, config: QuadsortDeckConfig): Promise<string | null>;
export declare function discoverMediaDir(rootDir: string, config: QuadsortDeckConfig): Promise<string | null>;
export declare function walkHtmlEntriesInModels(modelsDir: string): Promise<DiscoveredHtmlEntry[]>;
/**
 * Groups discovered model HTML entries by model directory into Quadsort's exact
 * `single` (`front.html`/`app.html`/`index.html`) or `flip` (`front` + `back.html`) pairs.
 */
export declare function discoverModelGroups(modelsDir: string): Promise<DiscoveredModelGroup[]>;
export declare function discoverSettingsEntry(settingsDir: string): Promise<DiscoveredHtmlEntry | null>;
//# sourceMappingURL=project.d.ts.map