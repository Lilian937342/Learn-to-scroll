/**
 * Quadsort Deck SDK — Shared Project Discovery & Vite Loader (`project.ts`)
 *
 * Shared by both `quadsort-deck build` and `quadsort-deck dev` so both commands
 * enforce the exact same folder architecture, config loading, and project Vite resolution.
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { DeckViteOptions, QuadsortDeckConfig } from './config.js';
import { parseDeckMetadataJson, type DeckMetadata } from './metadata.js';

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
  resolvedUrls?: { local: string[]; network: string[] } | null;
  httpServer?: {
    address: () => string | { port: number; address: string } | null;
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
  loadConfigFromFile: (
    configEnv: { command: 'build' | 'serve'; mode: string },
    configFile?: string,
    configRoot?: string,
    logLevel?: string,
  ) => Promise<{ path: string; config: Record<string, unknown>; dependencies: string[] } | null>;
}

export const CONFIG_CANDIDATES = [
  'quadsort.config.ts',
  'quadsort.config.mts',
  'quadsort.config.mjs',
  'quadsort.config.js',
  'quadsort.config.cjs',
] as const;

export const VITE_CONFIG_CANDIDATES = [
  'vite.config.ts',
  'vite.config.mts',
  'vite.config.mjs',
  'vite.config.js',
  'vite.config.cjs',
] as const;

export const ALGORITHM_EXTENSIONS = ['.ts', '.mts', '.js', '.mjs'] as const;
export const DB_EXTENSION_RE = /\.(sqlite|sqlite3|db)$/i;
export const MODEL_PRIMARY_FILES = new Set(['front.html', 'app.html', 'index.html']);
export const MODEL_PRIMARY_ORDER = ['front.html', 'app.html', 'index.html'] as const;
export const MODEL_HTML_FILES = new Set(['front.html', 'back.html', 'app.html', 'index.html']);
export const SETTINGS_ENTRY_ORDER = ['index.html', 'app.html', 'front.html'] as const;
export const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-deck', '.vite']);
export const IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db']);

export function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

export async function isDirectory(target: string): Promise<boolean> {
  try {
    const stat = await fs.stat(target);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

export async function isFile(target: string): Promise<boolean> {
  try {
    const stat = await fs.stat(target);
    return stat.isFile();
  } catch {
    return false;
  }
}

/**
 * Resolves `vite` from the deck project's own `node_modules` first (walking upward for monorepos),
 * then falls back to the SDK's module resolution path. Handles ESM-only Vite 6/7/8 packages cleanly.
 */
export async function resolveAndLoadVite(rootDir: string): Promise<ViteModuleLike | null> {
  const sdkDir = path.dirname(fileURLToPath(import.meta.url));
  const searchOrigins = [path.resolve(rootDir), path.resolve(sdkDir)];
  const visited = new Set<string>();

  for (const origin of searchOrigins) {
    let current = origin;
    while (true) {
      if (!visited.has(current)) {
        visited.add(current);
        const vitePkgPath = path.join(current, 'node_modules', 'vite', 'package.json');
        if (fsSync.existsSync(vitePkgPath)) {
          try {
            const pkgRaw = await fs.readFile(vitePkgPath, 'utf8');
            const pkg = JSON.parse(pkgRaw) as {
              main?: string;
              module?: string;
              exports?: Record<string, unknown>;
            };
            const viteDir = path.dirname(vitePkgPath);
            let entryRel: string | undefined;

            const dotExport = pkg.exports?.['.'];
            if (typeof dotExport === 'string') {
              entryRel = dotExport;
            } else if (dotExport && typeof dotExport === 'object') {
              const obj = dotExport as Record<string, unknown>;
              if (typeof obj.import === 'string') {
                entryRel = obj.import;
              } else if (
                obj.import &&
                typeof obj.import === 'object' &&
                typeof (obj.import as Record<string, unknown>).default === 'string'
              ) {
                entryRel = (obj.import as Record<string, unknown>).default as string;
              } else if (typeof obj.default === 'string') {
                entryRel = obj.default;
              }
            }

            if (!entryRel) {
              entryRel = pkg.module ?? pkg.main ?? 'dist/node/index.js';
            }

            const entryAbs = path.resolve(viteDir, entryRel);
            const mod = (await import(pathToFileURL(entryAbs).href)) as ViteModuleLike;
            if (typeof mod.build === 'function') {
              return mod;
            }
          } catch {
            // Try next candidate
          }
        }
      }

      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }

  try {
    const viteSpecifier = 'vite';
    const mod = (await import(viteSpecifier)) as ViteModuleLike;
    if (typeof mod.build === 'function') return mod;
  } catch {
    // Vite not installed
  }

  return null;
}

export function getViteMajorVersion(vite: ViteModuleLike): number {
  const raw = typeof vite.version === 'string' ? vite.version : '';
  const match = raw.match(/^(\d+)/);
  return match ? Number(match[1]) : 5;
}

export async function findFirstExistingFile(
  dir: string,
  candidates: readonly string[],
): Promise<string | null> {
  for (const name of candidates) {
    const abs = path.join(dir, name);
    if (await isFile(abs)) return abs;
  }
  return null;
}

export async function loadQuadsortConfig(
  rootDir: string,
  explicitConfigFile: string | undefined,
  vite: ViteModuleLike | null,
  command: 'build' | 'serve' = 'build',
): Promise<{ configPath: string | null; config: QuadsortDeckConfig }> {
  let configPath: string | null = null;
  if (explicitConfigFile) {
    const resolved = path.resolve(rootDir, explicitConfigFile);
    if (!(await isFile(resolved))) {
      throw new Error(`Config file not found: ${resolved}`);
    }
    configPath = resolved;
  } else {
    configPath = await findFirstExistingFile(rootDir, CONFIG_CANDIDATES);
  }

  if (!configPath) {
    return { configPath: null, config: {} };
  }

  if (vite && typeof vite.loadConfigFromFile === 'function') {
    const loaded = await vite.loadConfigFromFile(
      { command, mode: command === 'serve' ? 'development' : 'production' },
      configPath,
      rootDir,
      'error',
    );
    return {
      configPath,
      config: (loaded?.config ?? {}) as QuadsortDeckConfig,
    };
  }

  if (/\.(mjs|js|cjs)$/i.test(configPath)) {
    const mod = (await import(pathToFileURL(configPath).href)) as {
      default?: QuadsortDeckConfig | (() => QuadsortDeckConfig | Promise<QuadsortDeckConfig>);
    };
    const raw = mod.default;
    const resolved = typeof raw === 'function' ? await raw() : raw;
    return {
      configPath,
      config: resolved ?? {},
    };
  }

  throw new Error(
    `Cannot load TypeScript config "${path.basename(configPath)}" without Vite installed. ` +
      `Install Vite ("npm install -D vite") or use a .mjs config file.`,
  );
}

export async function loadProjectViteConfig(
  rootDir: string,
  viteConfigFile: string | false | undefined,
  vite: ViteModuleLike,
  command: 'build' | 'serve' = 'build',
): Promise<DeckViteOptions> {
  if (viteConfigFile === false) return {};

  let targetPath: string | null = null;
  if (typeof viteConfigFile === 'string') {
    targetPath = path.resolve(rootDir, viteConfigFile);
    if (!(await isFile(targetPath))) {
      throw new Error(`Vite config file not found: ${targetPath}`);
    }
  } else {
    targetPath = await findFirstExistingFile(rootDir, VITE_CONFIG_CANDIDATES);
  }

  if (!targetPath) return {};

  const loaded = await vite.loadConfigFromFile(
    { command, mode: command === 'serve' ? 'development' : 'production' },
    targetPath,
    rootDir,
    'warn',
  );
  if (!loaded?.config) return {};

  const cfg = loaded.config;
  return {
    plugins: Array.isArray(cfg.plugins) ? cfg.plugins : undefined,
    resolve: cfg.resolve as Record<string, unknown> | undefined,
    css: cfg.css as Record<string, unknown> | undefined,
    define: cfg.define as Record<string, unknown> | undefined,
    envPrefix: cfg.envPrefix as string | string[] | undefined,
    esbuild: cfg.esbuild as Record<string, unknown> | false | undefined,
    oxc: cfg.oxc as Record<string, unknown> | false | undefined,
    assetsInclude: cfg.assetsInclude as string | RegExp | Array<string | RegExp> | undefined,
  };
}

export function mergeViteOptions(base: DeckViteOptions, override?: DeckViteOptions): DeckViteOptions {
  if (!override) return { ...base };
  const mergedPlugins = [
    ...(Array.isArray(base.plugins) ? base.plugins : []),
    ...(Array.isArray(override.plugins) ? override.plugins : []),
  ];

  const mergedResolve =
    base.resolve || override.resolve
      ? {
          ...(base.resolve ?? {}),
          ...(override.resolve ?? {}),
          alias:
            base.resolve?.alias && override.resolve?.alias
              ? Array.isArray(base.resolve.alias) || Array.isArray(override.resolve.alias)
                ? [
                    ...(Array.isArray(base.resolve.alias)
                      ? base.resolve.alias
                      : Object.entries(base.resolve.alias as Record<string, string>).map(
                          ([find, replacement]) => ({ find, replacement }),
                        )),
                    ...(Array.isArray(override.resolve.alias)
                      ? override.resolve.alias
                      : Object.entries(override.resolve.alias as Record<string, string>).map(
                          ([find, replacement]) => ({ find, replacement }),
                        )),
                  ]
                : {
                    ...(base.resolve.alias as Record<string, unknown>),
                    ...(override.resolve.alias as Record<string, unknown>),
                  }
              : (override.resolve?.alias ?? base.resolve?.alias),
        }
      : undefined;

  return {
    ...base,
    ...override,
    ...(mergedPlugins.length > 0 ? { plugins: mergedPlugins } : {}),
    ...(mergedResolve ? { resolve: mergedResolve } : {}),
    ...(base.css || override.css ? { css: { ...(base.css ?? {}), ...(override.css ?? {}) } } : {}),
    ...(base.define || override.define
      ? { define: { ...(base.define ?? {}), ...(override.define ?? {}) } }
      : {}),
  };
}

export async function readValidatedMetadata(
  rootDir: string,
  config: QuadsortDeckConfig,
): Promise<{ metadataPath: string; metadata: DeckMetadata }> {
  const metadataPath = path.resolve(rootDir, config.metadata ?? 'metadata.json');
  if (!(await isFile(metadataPath))) {
    throw new Error(`Missing required "metadata.json" at ${metadataPath}`);
  }
  const metadataRaw = await fs.readFile(metadataPath, 'utf8');
  const metadataResult = parseDeckMetadataJson(metadataRaw);
  if (!metadataResult.valid) {
    throw new Error(`Invalid metadata.json:\n  - ${metadataResult.errors.join('\n  - ')}`);
  }
  return { metadataPath, metadata: metadataResult.metadata };
}

export async function discoverAlgorithmEntry(
  rootDir: string,
  config: QuadsortDeckConfig,
): Promise<string> {
  if (config.algorithm) {
    const abs = path.resolve(rootDir, config.algorithm);
    if (!(await isFile(abs))) {
      throw new Error(`Configured algorithm entry not found: ${abs}`);
    }
    return abs;
  }

  const searchDirs = config.srcDir
    ? [path.resolve(rootDir, config.srcDir)]
    : [path.join(rootDir, 'src'), rootDir];

  for (const dir of searchDirs) {
    for (const ext of ALGORITHM_EXTENSIONS) {
      const candidate = path.join(dir, `algorithm${ext}`);
      if (await isFile(candidate)) return candidate;
    }
  }

  throw new Error(
    `Could not find an algorithm entry file. Create "src/algorithm.ts" (or "algorithm.ts") ` +
      `or set "algorithm" in quadsort.config.ts.`,
  );
}

export async function discoverDatabaseFile(
  rootDir: string,
  config: QuadsortDeckConfig,
  warnings: string[],
): Promise<string> {
  if (config.database) {
    const abs = path.resolve(rootDir, config.database);
    if (!(await isFile(abs))) {
      throw new Error(`Configured SQLite database file not found: ${abs}`);
    }
    if (!DB_EXTENSION_RE.test(abs)) {
      throw new Error(
        `SQLite database file must end with .sqlite, .sqlite3, or .db (got "${path.basename(abs)}").`,
      );
    }
    return abs;
  }

  const searchDirs = [rootDir, path.join(rootDir, 'db')];
  for (const dir of searchDirs) {
    if (!(await isDirectory(dir))) continue;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const matches = entries
      .filter((entry) => entry.isFile() && DB_EXTENSION_RE.test(entry.name))
      .map((entry) => path.join(dir, entry.name))
      .sort();

    if (matches.length > 0) {
      if (matches.length > 1) {
        warnings.push(
          `Multiple SQLite files found in "${toPosix(path.relative(rootDir, dir) || '.')}" ` +
            `(${matches.map((m) => path.basename(m)).join(', ')}). Using "${path.basename(matches[0])}". ` +
            `Set "database" in quadsort.config.ts to choose explicitly.`,
        );
      }
      return matches[0];
    }
  }

  throw new Error(
    `Could not find a SQLite database file (.sqlite, .sqlite3, or .db) at the project root (or in "db/").`,
  );
}

export async function discoverModelsDir(
  rootDir: string,
  config: QuadsortDeckConfig,
): Promise<string> {
  if (config.modelsDir) {
    const abs = path.resolve(rootDir, config.modelsDir);
    if (!(await isDirectory(abs))) {
      throw new Error(`Configured models directory not found: ${abs}`);
    }
    return abs;
  }

  const candidates = config.srcDir
    ? [path.resolve(rootDir, config.srcDir, 'models')]
    : [path.join(rootDir, 'src', 'models'), path.join(rootDir, 'models')];

  for (const dir of candidates) {
    if (await isDirectory(dir)) return dir;
  }

  throw new Error(
    `Could not find a models directory. Create "src/models/<model>/front.html" (or "models/<model>/front.html") ` +
      `or set "modelsDir" in quadsort.config.ts.`,
  );
}

export async function discoverModelsDirOptional(
  rootDir: string,
  config: QuadsortDeckConfig,
): Promise<string | null> {
  try {
    return await discoverModelsDir(rootDir, config);
  } catch {
    return null;
  }
}

export async function discoverSettingsDir(
  rootDir: string,
  config: QuadsortDeckConfig,
): Promise<string | null> {
  if (config.settingsDir) {
    const abs = path.resolve(rootDir, config.settingsDir);
    if (!(await isDirectory(abs))) {
      throw new Error(`Configured settings directory not found: ${abs}`);
    }
    return abs;
  }

  const candidates = config.srcDir
    ? [
        path.resolve(rootDir, config.srcDir, 'settings'),
        path.resolve(rootDir, config.srcDir, 'dashboard'),
      ]
    : [
        path.join(rootDir, 'src', 'settings'),
        path.join(rootDir, 'settings'),
        path.join(rootDir, 'src', 'dashboard'),
        path.join(rootDir, 'dashboard'),
      ];

  for (const dir of candidates) {
    if (await isDirectory(dir)) return dir;
  }
  return null;
}

export async function discoverMediaDir(
  rootDir: string,
  config: QuadsortDeckConfig,
): Promise<string | null> {
  if (config.mediaDir === false) return null;
  if (typeof config.mediaDir === 'string') {
    const abs = path.resolve(rootDir, config.mediaDir);
    if (!(await isDirectory(abs))) {
      throw new Error(`Configured media directory not found: ${abs}`);
    }
    return abs;
  }

  const candidates = [path.join(rootDir, 'media'), path.join(rootDir, 'public', 'media')];
  for (const dir of candidates) {
    if (await isDirectory(dir)) return dir;
  }
  return null;
}

export async function walkHtmlEntriesInModels(modelsDir: string): Promise<DiscoveredHtmlEntry[]> {
  const discovered: DiscoveredHtmlEntry[] = [];

  async function walk(currentDir: string): Promise<void> {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    const htmlFilesHere = entries
      .filter((entry) => entry.isFile() && MODEL_HTML_FILES.has(entry.name.toLowerCase()))
      .map((entry) => entry.name);

    const hasPrimary = htmlFilesHere.some((name) => MODEL_PRIMARY_FILES.has(name.toLowerCase()));
    const hasBackOnly = htmlFilesHere.length > 0 && !hasPrimary;

    if (hasBackOnly) {
      const rel = toPosix(path.relative(modelsDir, currentDir) || '.');
      throw new Error(
        `Model folder "models/${rel}" contains "back.html" without a front entry ` +
          `("front.html", "app.html", or "index.html").`,
      );
    }

    for (const fileName of htmlFilesHere) {
      const relDir = toPosix(path.relative(modelsDir, currentDir));
      const relOutDir = relDir ? `models/${relDir}` : 'models';
      discovered.push({
        kind: 'model',
        absSourcePath: path.join(currentDir, fileName),
        relOutDir,
        htmlFileName: fileName,
      });
    }

    for (const entry of entries) {
      if (entry.isDirectory() && !IGNORED_DIRS.has(entry.name)) {
        await walk(path.join(currentDir, entry.name));
      }
    }
  }

  await walk(modelsDir);
  return discovered;
}

/**
 * Groups discovered model HTML entries by model directory into Quadsort's exact
 * `single` (`front.html`/`app.html`/`index.html`) or `flip` (`front` + `back.html`) pairs.
 */
export async function discoverModelGroups(modelsDir: string): Promise<DiscoveredModelGroup[]> {
  const entries = await walkHtmlEntriesInModels(modelsDir);
  const byDir = new Map<string, DiscoveredHtmlEntry[]>();

  for (const entry of entries) {
    const list = byDir.get(entry.relOutDir) ?? [];
    list.push(entry);
    byDir.set(entry.relOutDir, list);
  }

  const groups: DiscoveredModelGroup[] = [];
  for (const [versoPath, files] of Array.from(byDir.entries()).sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    let front: DiscoveredHtmlEntry | null = null;
    for (const candidate of MODEL_PRIMARY_ORDER) {
      const found = files.find((f) => f.htmlFileName.toLowerCase() === candidate);
      if (found) {
        front = found;
        break;
      }
    }
    if (!front) continue;

    const back = files.find((f) => f.htmlFileName.toLowerCase() === 'back.html') ?? null;
    const name = versoPath.startsWith('models/') ? versoPath.slice('models/'.length) : versoPath;

    groups.push({
      versoPath,
      name,
      mode: back ? 'flip' : 'single',
      front,
      back,
    });
  }

  return groups;
}

export async function discoverSettingsEntry(settingsDir: string): Promise<DiscoveredHtmlEntry | null> {
  const entries = await fs.readdir(settingsDir, { withFileTypes: true });
  const fileNames = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));

  for (const candidate of SETTINGS_ENTRY_ORDER) {
    if (fileNames.has(candidate)) {
      return {
        kind: 'settings',
        absSourcePath: path.join(settingsDir, candidate),
        relOutDir: 'settings',
        htmlFileName: candidate,
      };
    }
  }

  return null;
}
