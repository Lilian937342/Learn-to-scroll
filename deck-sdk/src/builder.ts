/**
 * Quadsort Deck SDK — Deck Build Engine (`builder.ts`)
 *
 * Node.js programmatic builder powering `quadsort-deck build`.
 * Compiles a deck source project (Vanilla TS/JS, React, Vue, Svelte, Tailwind, etc.)
 * into a Quadsort-ready `dist-deck/` directory and an importable `deck.zip` archive.
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import type { DeckViteOptions, QuadsortDeckConfig } from './config.js';
import { parseDeckMetadataJson, type DeckMetadata } from './metadata.js';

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

interface DiscoveredHtmlEntry {
  kind: 'model' | 'settings';
  absSourcePath: string;
  relOutDir: string;
  htmlFileName: string;
}

interface ViteModuleLike {
  version?: string;
  build: (inlineConfig: Record<string, unknown>) => Promise<unknown>;
  loadConfigFromFile: (
    configEnv: { command: 'build' | 'serve'; mode: string },
    configFile?: string,
    configRoot?: string,
    logLevel?: string,
  ) => Promise<{ path: string; config: Record<string, unknown>; dependencies: string[] } | null>;
}

const CONFIG_CANDIDATES = [
  'quadsort.config.ts',
  'quadsort.config.mts',
  'quadsort.config.mjs',
  'quadsort.config.js',
  'quadsort.config.cjs',
] as const;

const VITE_CONFIG_CANDIDATES = [
  'vite.config.ts',
  'vite.config.mts',
  'vite.config.mjs',
  'vite.config.js',
  'vite.config.cjs',
] as const;

const ALGORITHM_EXTENSIONS = ['.ts', '.mts', '.js', '.mjs'] as const;
const DB_EXTENSION_RE = /\.(sqlite|sqlite3|db)$/i;
const MODEL_PRIMARY_FILES = new Set(['front.html', 'app.html', 'index.html']);
const MODEL_HTML_FILES = new Set(['front.html', 'back.html', 'app.html', 'index.html']);
const SETTINGS_ENTRY_ORDER = ['index.html', 'app.html', 'front.html'] as const;
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-deck', '.vite']);
const IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db']);
const PRECOMPRESSED_MEDIA_RE =
  /\.(mp3|mp4|m4a|ogg|oga|ogv|webm|webp|png|jpg|jpeg|gif|avif|woff2|zip|gz|br|pdf)$/i;
const EXTERNAL_URL_RE = /^(https?:|data:|javascript:|mailto:|blob:|file:|\/\/)/i;

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    const stat = await fs.stat(target);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

async function isFile(target: string): Promise<boolean> {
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
async function resolveAndLoadVite(rootDir: string): Promise<ViteModuleLike | null> {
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

function getViteMajorVersion(vite: ViteModuleLike): number {
  const raw = typeof vite.version === 'string' ? vite.version : '';
  const match = raw.match(/^(\d+)/);
  return match ? Number(match[1]) : 5;
}

async function findFirstExistingFile(
  dir: string,
  candidates: readonly string[],
): Promise<string | null> {
  for (const name of candidates) {
    const abs = path.join(dir, name);
    if (await isFile(abs)) return abs;
  }
  return null;
}

async function loadQuadsortConfig(
  rootDir: string,
  explicitConfigFile: string | undefined,
  vite: ViteModuleLike | null,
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
      { command: 'build', mode: 'production' },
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

async function loadProjectViteConfig(
  rootDir: string,
  viteConfigFile: string | false | undefined,
  vite: ViteModuleLike,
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
    { command: 'build', mode: 'production' },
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

function mergeViteOptions(base: DeckViteOptions, override?: DeckViteOptions): DeckViteOptions {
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

async function discoverAlgorithmEntry(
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

async function discoverDatabaseFile(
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

async function discoverModelsDir(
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

async function discoverSettingsDir(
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

async function discoverMediaDir(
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

async function walkHtmlEntriesInModels(
  modelsDir: string,
): Promise<DiscoveredHtmlEntry[]> {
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

async function discoverSettingsEntry(settingsDir: string): Promise<DiscoveredHtmlEntry | null> {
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

async function copyDirectoryRecursive(srcDir: string, destDir: string): Promise<number> {
  let fileCount = 0;
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });

  for (const entry of entries) {
    if (IGNORED_FILES.has(entry.name) || entry.name === '__MACOSX') continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);

    if (entry.isDirectory()) {
      fileCount += await copyDirectoryRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, destPath);
      fileCount += 1;
    }
  }

  return fileCount;
}

function extractHtmlLocalRefs(html: string): Array<{ tag: 'script' | 'link'; ref: string }> {
  const refs: Array<{ tag: 'script' | 'link'; ref: string }> = [];

  const scriptRe = /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi;
  for (const match of html.matchAll(scriptRe)) {
    const ref = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (ref) refs.push({ tag: 'script', ref });
  }

  const linkRe = /<link\b[^>]*>/gi;
  for (const match of html.matchAll(linkRe)) {
    const tagText = match[0];
    if (!/\brel\s*=\s*(?:"[^"]*\bstylesheet\b[^"]*"|'[^']*\bstylesheet\b[^']*'|stylesheet\b)/i.test(tagText)) {
      continue;
    }
    const hrefMatch = tagText.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    const ref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim();
    if (ref) refs.push({ tag: 'link', ref });
  }

  return refs;
}

function stripQueryAndHash(ref: string): string {
  return ref.split('?')[0].split('#')[0].trim();
}

function resolveConfinedRelativePath(
  baseDirRel: string,
  rawRef: string,
  maxAncestorDepth = 2,
): { ok: true; resolved: string } | { ok: false; reason: 'external' | 'root-relative' | 'escape' } {
  const cleaned = stripQueryAndHash(rawRef);
  if (!cleaned || EXTERNAL_URL_RE.test(cleaned)) {
    return { ok: false, reason: 'external' };
  }
  if (cleaned.startsWith('/')) {
    return { ok: false, reason: 'root-relative' };
  }

  const baseParts = toPosix(baseDirRel).split('/').filter(Boolean);
  const minDepth = Math.max(0, baseParts.length - maxAncestorDepth);
  const relParts = cleaned.replace(/\\/g, '/').split('/').filter(Boolean);
  const stack = [...baseParts];

  for (const part of relParts) {
    if (part === '.') continue;
    if (part === '..') {
      if (stack.length <= minDepth) {
        return { ok: false, reason: 'escape' };
      }
      stack.pop();
    } else {
      stack.push(part);
    }
  }

  if (stack.length === 0) {
    return { ok: false, reason: 'escape' };
  }

  return { ok: true, resolved: stack.join('/') };
}

/**
 * Copies any plain classic `<script src="./local.js">` or `<link rel="stylesheet" href="./local.css">`
 * assets that Vite leaves untouched (for example in vanilla HTML/JS cards without `type="module"`).
 */
async function copyUnbundledClassicRefs(
  builtHtml: string,
  srcHtmlDir: string,
  destHtmlRelDir: string,
  outDir: string,
  rootDir: string,
): Promise<void> {
  const refs = extractHtmlLocalRefs(builtHtml);
  for (const { ref } of refs) {
    const check = resolveConfinedRelativePath(destHtmlRelDir, ref, 2);
    if (!check.ok) continue;

    const destAbs = path.resolve(outDir, check.resolved);
    if (await isFile(destAbs)) continue;

    const cleaned = stripQueryAndHash(ref);
    const srcCandidate = path.resolve(srcHtmlDir, cleaned);
    const relToRoot = path.relative(rootDir, srcCandidate);
    if (relToRoot.startsWith('..') || path.isAbsolute(relToRoot)) continue;

    if (await isFile(srcCandidate)) {
      await fs.mkdir(path.dirname(destAbs), { recursive: true });
      await fs.copyFile(srcCandidate, destAbs);
    }
  }
}

async function buildAlgorithmWorker(options: {
  vite: ViteModuleLike;
  rootDir: string;
  outDir: string;
  algorithmPath: string;
  viteConfig: DeckViteOptions;
  algorithmVite?: DeckViteOptions;
  minify: boolean;
  quiet: boolean;
}): Promise<void> {
  const { vite, rootDir, outDir, algorithmPath, viteConfig, algorithmVite, minify, quiet } = options;
  const isVite8 = getViteMajorVersion(vite) >= 8;

  const algoBaseConfig: DeckViteOptions = {
    resolve: viteConfig.resolve,
    define: viteConfig.define,
    esbuild: viteConfig.esbuild,
    oxc: viteConfig.oxc,
  };
  const mergedAlgoConfig = mergeViteOptions(algoBaseConfig, algorithmVite);

  const outputConfig: Record<string, unknown> = isVite8
    ? { codeSplitting: false }
    : { inlineDynamicImports: true };

  await vite.build({
    configFile: false,
    root: rootDir,
    publicDir: false,
    logLevel: quiet ? 'silent' : 'warn',
    ...mergedAlgoConfig,
    build: {
      outDir,
      emptyOutDir: false,
      minify,
      sourcemap: false,
      cssCodeSplit: false,
      lib: {
        entry: algorithmPath,
        name: '__QuadsortAlgorithm__',
        formats: ['iife'],
        fileName: () => 'algorithm.js',
      },
      rollupOptions: {
        output: outputConfig,
      },
    },
  });
}

/**
 * Rewrites `<script src="...">` and `<link rel="stylesheet" href="...">` URLs emitted by Vite
 * that resolve to files inside `entryTempOut` into clean depth-0 `./...` relative paths
 * matching where those assets are copied alongside the built HTML file.
 */
function rewriteEmittedHtmlRefs(
  html: string,
  builtHtmlDir: string,
  entryTempOut: string,
  emittedFiles: Set<string>,
): string {
  const rewriteRef = (rawRef: string): string => {
    const trimmed = rawRef.trim();
    if (!trimmed || EXTERNAL_URL_RE.test(trimmed) || trimmed.startsWith('/')) {
      return rawRef;
    }

    const cleaned = stripQueryAndHash(trimmed);
    const suffix = trimmed.slice(cleaned.length);
    const resolvedAbs = path.resolve(builtHtmlDir, cleaned);
    const relFromTemp = toPosix(path.relative(entryTempOut, resolvedAbs));

    if (!relFromTemp || relFromTemp.startsWith('..') || path.isAbsolute(relFromTemp)) {
      return rawRef;
    }

    if (emittedFiles.has(relFromTemp)) {
      return `./${relFromTemp}${suffix}`;
    }

    return rawRef;
  };

  let nextHtml = html.replace(
    /(<script\b[^>]*\bsrc\s*=\s*)(?:"([^"]+)"|'([^']+)')/gi,
    (full, prefix: string, dq?: string, sq?: string) => {
      const quote = dq !== undefined ? '"' : "'";
      const ref = dq ?? sq ?? '';
      return `${prefix}${quote}${rewriteRef(ref)}${quote}`;
    },
  );

  nextHtml = nextHtml.replace(/<link\b[^>]*>/gi, (tagText) => {
    if (!/\brel\s*=\s*(?:"[^"]*\bstylesheet\b[^"]*"|'[^']*\bstylesheet\b[^']*'|stylesheet\b)/i.test(tagText)) {
      return tagText;
    }
    return tagText.replace(
      /(\bhref\s*=\s*)(?:"([^"]+)"|'([^']+)')/i,
      (_m, prefix: string, dq?: string, sq?: string) => {
        const quote = dq !== undefined ? '"' : "'";
        const ref = dq ?? sq ?? '';
        return `${prefix}${quote}${rewriteRef(ref)}${quote}`;
      },
    );
  });

  return nextHtml;
}

async function buildSingleHtmlEntry(options: {
  vite: ViteModuleLike;
  rootDir: string;
  outDir: string;
  tempDir: string;
  entry: DiscoveredHtmlEntry;
  entryIndex: number;
  viteConfig: DeckViteOptions;
  minify: boolean;
  quiet: boolean;
}): Promise<BuiltHtmlEntrySummary> {
  const { vite, rootDir, outDir, tempDir, entry, entryIndex, viteConfig, minify, quiet } = options;
  const isVite8 = getViteMajorVersion(vite) >= 8;

  const entryStem = path.basename(entry.htmlFileName, path.extname(entry.htmlFileName));
  const srcHtmlDir = path.dirname(entry.absSourcePath);
  const srcHtmlRelDir = toPosix(path.relative(rootDir, srcHtmlDir) || '.');

  const entryTempOut = path.join(tempDir, `entry-${entryIndex}`);
  await fs.mkdir(entryTempOut, { recursive: true });

  const outputConfig: Record<string, unknown> = {
    entryFileNames: `${entryStem}.bundle.js`,
    chunkFileNames: `${entryStem}.chunk-[hash].js`,
    assetFileNames: (assetInfo: { name?: string; names?: string[] }) => {
      const assetName = assetInfo.names?.[0] ?? assetInfo.name ?? '';
      if (assetName.endsWith('.css')) {
        return `${entryStem}.bundle.css`;
      }
      return `${entryStem}.[name]-[hash][extname]`;
    },
    ...(isVite8 ? { codeSplitting: false } : { inlineDynamicImports: true }),
  };

  await vite.build({
    configFile: false,
    root: rootDir,
    base: './',
    publicDir: false,
    logLevel: quiet ? 'silent' : 'warn',
    ...viteConfig,
    build: {
      outDir: entryTempOut,
      emptyOutDir: true,
      minify,
      sourcemap: false,
      cssCodeSplit: false,
      modulePreload: false,
      // Inline JS/CSS-imported assets so they never break when `<base href>` points to `media/`
      assetsInlineLimit: 100 * 1024 * 1024,
      rollupOptions: {
        input: {
          [entryStem]: entry.absSourcePath,
        },
        output: outputConfig,
      },
    },
  });

  const builtEntryDir =
    srcHtmlRelDir === '.' ? entryTempOut : path.join(entryTempOut, srcHtmlRelDir);
  const builtHtmlPath = path.join(builtEntryDir, entry.htmlFileName);

  if (!(await isFile(builtHtmlPath))) {
    throw new Error(
      `Vite build did not emit expected HTML file for "${toPosix(path.relative(rootDir, entry.absSourcePath))}".`,
    );
  }

  const destDir = path.join(outDir, entry.relOutDir);
  await fs.mkdir(destDir, { recursive: true });

  // Copy all non-HTML emitted assets from entryTempOut directly into destDir (depth 0)
  const emittedFiles = new Set<string>();
  const builtHtmlAbs = path.resolve(builtHtmlPath);

  async function collectAndCopyEmittedAssets(currentDir: string): Promise<void> {
    const items = await fs.readdir(currentDir, { withFileTypes: true });
    for (const item of items) {
      if (IGNORED_FILES.has(item.name)) continue;
      const abs = path.join(currentDir, item.name);
      if (item.isDirectory()) {
        await collectAndCopyEmittedAssets(abs);
      } else if (item.isFile()) {
        if (path.resolve(abs) === builtHtmlAbs) continue;
        const relFromTemp = toPosix(path.relative(entryTempOut, abs));
        emittedFiles.add(relFromTemp);
        const destAbs = path.join(destDir, relFromTemp);
        await fs.mkdir(path.dirname(destAbs), { recursive: true });
        await fs.copyFile(abs, destAbs);
      }
    }
  }
  await collectAndCopyEmittedAssets(entryTempOut);

  // Rewrite Vite's relative `../../../` paths into clean depth-0 `./<bundle>` paths
  const rawBuiltHtml = await fs.readFile(builtHtmlPath, 'utf8');
  const rewrittenHtml = rewriteEmittedHtmlRefs(
    rawBuiltHtml,
    builtEntryDir,
    entryTempOut,
    emittedFiles,
  );
  await fs.writeFile(path.join(destDir, entry.htmlFileName), rewrittenHtml, 'utf8');

  // Handle plain vanilla classic `<script src>` / `<link href>` references Vite did not bundle
  await copyUnbundledClassicRefs(rewrittenHtml, srcHtmlDir, entry.relOutDir, outDir, rootDir);

  return {
    kind: entry.kind,
    source: toPosix(path.relative(rootDir, entry.absSourcePath)),
    output: toPosix(path.join(entry.relOutDir, entry.htmlFileName)),
  };
}

/**
 * Validates an unpacked deck directory against Quadsort's runtime and `.zip` importer rules.
 */
export async function validateBuiltDeck(outDir: string): Promise<DeckValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const modelDirs = new Set<string>();
  let hasSettings = false;
  let dbFileName: string | null = null;

  // 1. metadata.json
  const metadataPath = path.join(outDir, 'metadata.json');
  if (!(await isFile(metadataPath))) {
    errors.push('Missing required "metadata.json" at deck root.');
  } else {
    const rawMeta = await fs.readFile(metadataPath, 'utf8');
    const parsed = parseDeckMetadataJson(rawMeta);
    if (!parsed.valid) {
      errors.push(...parsed.errors);
    }
  }

  // 2. algorithm.js
  const algoPath = path.join(outDir, 'algorithm.js');
  if (!(await isFile(algoPath))) {
    errors.push('Missing required "algorithm.js" at deck root.');
  } else {
    const algoText = await fs.readFile(algoPath, 'utf8');
    if (!algoText.trim()) {
      errors.push('"algorithm.js" is empty.');
    } else if (/^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"][^'"]+['"]/m.test(algoText)) {
      errors.push(
        '"algorithm.js" contains a top-level ES module "import" statement, which will fail in Quadsort\'s Blob Web Worker. Bundle it as a standalone IIFE.',
      );
    }
  }

  // 3. SQLite DB at deck root
  const rootEntries = await fs.readdir(outDir, { withFileTypes: true });
  const dbFiles = rootEntries
    .filter((entry) => entry.isFile() && DB_EXTENSION_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  if (dbFiles.length === 0) {
    errors.push('Missing required SQLite database file (.sqlite, .sqlite3, or .db) at deck root.');
  } else {
    dbFileName = dbFiles[0];
  }

  // 4. models/ and HTML reference checks
  const modelsRoot = path.join(outDir, 'models');
  const htmlFilesToVerify: Array<{ absPath: string; relDir: string }> = [];

  if (!(await isDirectory(modelsRoot))) {
    errors.push('Missing required "models/" folder.');
  } else {
    async function scanModels(currentDir: string): Promise<void> {
      const items = await fs.readdir(currentDir, { withFileTypes: true });
      for (const item of items) {
        const abs = path.join(currentDir, item.name);
        if (item.isDirectory()) {
          await scanModels(abs);
        } else if (item.isFile() && item.name.toLowerCase().endsWith('.html')) {
          const relDir = toPosix(path.relative(outDir, currentDir));
          htmlFilesToVerify.push({ absPath: abs, relDir });
          if (MODEL_PRIMARY_FILES.has(item.name.toLowerCase())) {
            const modelName = toPosix(path.relative(modelsRoot, currentDir)) || 'models';
            modelDirs.add(modelName);
          }
        }
      }
    }
    await scanModels(modelsRoot);

    if (modelDirs.size === 0) {
      errors.push(
        'No card model entry HTML ("front.html", "app.html", or "index.html") found under "models/".',
      );
    }
  }

  // 5. Optional settings/ or dashboard/
  for (const folder of ['settings', 'dashboard'] as const) {
    const dir = path.join(outDir, folder);
    if (!(await isDirectory(dir))) continue;
    for (const candidate of SETTINGS_ENTRY_ORDER) {
      const candidatePath = path.join(dir, candidate);
      if (await isFile(candidatePath)) {
        hasSettings = true;
        htmlFilesToVerify.push({ absPath: candidatePath, relDir: folder });
        break;
      }
    }
  }

  // 6. Verify every local <script src> and <link rel="stylesheet" href> in built HTML files
  for (const { absPath, relDir } of htmlFilesToVerify) {
    const relHtml = toPosix(path.relative(outDir, absPath));
    const html = await fs.readFile(absPath, 'utf8');
    const refs = extractHtmlLocalRefs(html);

    for (const { tag, ref } of refs) {
      const check = resolveConfinedRelativePath(relDir, ref, 2);
      if (!check.ok) {
        if (check.reason === 'external') continue;
        if (check.reason === 'root-relative') {
          errors.push(
            `"${relHtml}" references root-relative <${tag}> "${ref}". Quadsort iframes require relative paths (e.g. "./bundle.js").`,
          );
        } else if (check.reason === 'escape') {
          errors.push(
            `"${relHtml}" references <${tag}> "${ref}" which exceeds Quadsort's 2-level "../" ancestor limit.`,
          );
        }
        continue;
      }

      const targetAbs = path.resolve(outDir, check.resolved);
      if (!(await isFile(targetAbs))) {
        warnings.push(
          `"${relHtml}" references local <${tag}> "${ref}" (resolved to "${check.resolved}"), which was not found in "${path.basename(outDir)}/".`,
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    modelDirs: Array.from(modelDirs).sort(),
    hasSettings,
    dbFileName,
  };
}

/**
 * Packages an unpacked `dist-deck/` directory into a Quadsort-compatible `.zip` archive.
 */
export async function packageDeckZip(outDir: string, zipPath: string): Promise<number> {
  const zip = new JSZip();

  async function addDir(currentDir: string): Promise<void> {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (IGNORED_FILES.has(entry.name) || entry.name === '__MACOSX') continue;
      const abs = path.join(currentDir, entry.name);
      const rel = toPosix(path.relative(outDir, abs));

      if (entry.isDirectory()) {
        await addDir(abs);
      } else if (entry.isFile()) {
        const buffer = await fs.readFile(abs);
        const alreadyCompressed = PRECOMPRESSED_MEDIA_RE.test(entry.name);
        zip.file(rel, buffer, {
          compression: alreadyCompressed ? 'STORE' : 'DEFLATE',
          compressionOptions: alreadyCompressed ? undefined : { level: 6 },
        });
      }
    }
  }

  await addDir(outDir);

  await fs.mkdir(path.dirname(zipPath), { recursive: true });
  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    platform: 'UNIX',
  });
  await fs.writeFile(zipPath, zipBuffer);
  return zipBuffer.byteLength;
}

/**
 * Builds a complete Quadsort deck project into `dist-deck/` and packages `deck.zip`.
 */
export async function buildDeck(options: BuildDeckOptions = {}): Promise<BuildDeckResult> {
  const startedAt = Date.now();
  const rootDir = path.resolve(options.rootDir ?? process.cwd());
  const quiet = Boolean(options.quiet);
  const warnings: string[] = [];

  if (!(await isDirectory(rootDir))) {
    throw new Error(`Deck root directory does not exist: ${rootDir}`);
  }

  const vite = await resolveAndLoadVite(rootDir);
  const { config } = await loadQuadsortConfig(rootDir, options.configFile, vite);

  const outDir = path.resolve(rootDir, options.outDir ?? config.outDir ?? 'dist-deck');
  const resolvedZipSetting = options.zipFile !== undefined ? options.zipFile : (config.zipFile ?? 'deck.zip');
  const zipPath = resolvedZipSetting === false ? null : path.resolve(rootDir, resolvedZipSetting);
  const minify = options.minify ?? config.minify ?? true;
  const bundler = config.bundler ?? 'vite';

  // Ensure output directory does not accidentally wipe rootDir
  if (outDir === rootDir) {
    throw new Error('Output directory ("outDir") cannot be the same as the deck project root.');
  }

  // Run optional beforeBuild hook (e.g. generate or seed SQLite database)
  if (config.hooks?.beforeBuild) {
    await config.hooks.beforeBuild({ rootDir, outDir });
  }

  // 1. Validate metadata.json early
  const metadataPath = path.resolve(rootDir, config.metadata ?? 'metadata.json');
  if (!(await isFile(metadataPath))) {
    throw new Error(`Missing required "metadata.json" at ${metadataPath}`);
  }
  const metadataRaw = await fs.readFile(metadataPath, 'utf8');
  const metadataResult = parseDeckMetadataJson(metadataRaw);
  if (!metadataResult.valid) {
    throw new Error(`Invalid metadata.json:\n  - ${metadataResult.errors.join('\n  - ')}`);
  }
  const metadata = metadataResult.metadata;

  // 2. Locate SQLite database & optional media folder
  const dbPath = await discoverDatabaseFile(rootDir, config, warnings);
  const dbFileName = path.basename(dbPath);
  const mediaDir = await discoverMediaDir(rootDir, config);

  let mediaFileCount = 0;

  // Clean and recreate outDir
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });

  const copyStaticAssets = async (): Promise<void> => {
    await fs.writeFile(
      path.join(outDir, 'metadata.json'),
      `${JSON.stringify(metadata, null, 2)}\n`,
      'utf8',
    );
    await fs.copyFile(dbPath, path.join(outDir, dbFileName));
    if (mediaDir) {
      mediaFileCount = await copyDirectoryRecursive(mediaDir, path.join(outDir, 'media'));
    }
  };

  const builtEntries: BuiltHtmlEntrySummary[] = [];

  if (bundler === 'custom') {
    if (typeof config.customBuild !== 'function') {
      throw new Error(
        `"bundler: 'custom'" requires a "customBuild(ctx)" function in quadsort.config.ts.`,
      );
    }
    await config.customBuild({
      rootDir,
      outDir,
      metadata,
      copyStaticAssets,
    });
  } else {
    if (!vite) {
      throw new Error(
        `Vite is required for building decks with the default bundler, but "vite" was not found.\n` +
          `Run "npm install -D vite" inside "${rootDir}" (plus any framework plugins such as @vitejs/plugin-react, @vitejs/plugin-vue, @sveltejs/vite-plugin-svelte, or @tailwindcss/vite).`,
      );
    }

    // 3. Discover algorithm, models/**, and optional settings/
    const algorithmPath = await discoverAlgorithmEntry(rootDir, config);
    const modelsDir = await discoverModelsDir(rootDir, config);
    const modelEntries = await walkHtmlEntriesInModels(modelsDir);

    if (modelEntries.length === 0) {
      throw new Error(
        `No card HTML entries ("front.html", "app.html", or "index.html") found under "${toPosix(path.relative(rootDir, modelsDir))}".`,
      );
    }

    const settingsDir = await discoverSettingsDir(rootDir, config);
    const settingsEntry = settingsDir ? await discoverSettingsEntry(settingsDir) : null;
    if (settingsDir && !settingsEntry) {
      warnings.push(
        `Found settings directory "${toPosix(path.relative(rootDir, settingsDir))}" without index.html, app.html, or front.html; skipping.`,
      );
    }

    const allHtmlEntries: DiscoveredHtmlEntry[] = settingsEntry
      ? [...modelEntries, settingsEntry]
      : modelEntries;

    // 4. Load project vite.config.* + inline config.vite overrides
    const projectViteConfig = await loadProjectViteConfig(rootDir, config.viteConfigFile, vite);
    const mergedViteConfig = mergeViteOptions(projectViteConfig, config.vite);

    // 5. Build algorithm.js as standalone IIFE Web Worker
    await buildAlgorithmWorker({
      vite,
      rootDir,
      outDir,
      algorithmPath,
      viteConfig: mergedViteConfig,
      algorithmVite: config.algorithmVite,
      minify,
      quiet,
    });

    // 6. Build every HTML entry (models/** and optional settings/)
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quadsort-deck-build-'));
    try {
      for (let i = 0; i < allHtmlEntries.length; i += 1) {
        const summary = await buildSingleHtmlEntry({
          vite,
          rootDir,
          outDir,
          tempDir,
          entry: allHtmlEntries[i],
          entryIndex: i,
          viteConfig: mergedViteConfig,
          minify,
          quiet,
        });
        builtEntries.push(summary);
      }
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }

    // 7. Copy metadata.json, SQLite DB, and optional media/
    await copyStaticAssets();
  }

  // 8. Validate final dist-deck/ against Quadsort's importer rules
  const validation = await validateBuiltDeck(outDir);
  warnings.push(...validation.warnings);
  if (!validation.valid) {
    throw new Error(
      `Built deck failed Quadsort validation:\n  - ${validation.errors.join('\n  - ')}`,
    );
  }

  // 9. Package deck.zip
  let zipSizeBytes: number | null = null;
  if (zipPath) {
    zipSizeBytes = await packageDeckZip(outDir, zipPath);
  }

  // 10. Optional afterBuild hook
  if (config.hooks?.afterBuild) {
    await config.hooks.afterBuild({ rootDir, outDir, zipPath, metadata });
  }

  return {
    rootDir,
    outDir,
    zipPath,
    zipSizeBytes,
    metadata,
    dbFileName,
    entries: builtEntries,
    mediaFileCount,
    warnings,
    durationMs: Date.now() - startedAt,
  };
}
