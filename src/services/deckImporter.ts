import JSZip from 'jszip';
import { registerDeckDatabaseBytes } from '@/db/deckSqlitePool';
import {
  insertSubject,
  type SubjectMetadata,
  type SubjectRecord,
} from '@/db/repositories/subjectRepository';
import { getSubjectQueue } from '@/services/algorithmRuntime';
import { normalizeDeckEntryPath, saveDeckFiles } from '@/services/deckStorage';

const textDecoder = new TextDecoder('utf-8');
const SQLITE_HEADER = 'SQLite format 3\0';

function slugifyName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${slug || 'deck'}-${suffix}`;
}

function stripCommonRootFolder(paths: string[]): Map<string, string> {
  const map = new Map<string, string>();
  if (paths.length === 0) return map;

  const firstSegments = new Set(paths.map((p) => p.split('/')[0]));
  const allNested = paths.every((p) => p.includes('/'));
  const hasRootManifestDirectly = paths.some((p) => p === 'metadata.json');

  if (firstSegments.size === 1 && allNested && !hasRootManifestDirectly) {
    const prefix = `${Array.from(firstSegments)[0]}/`;
    for (const p of paths) {
      map.set(p, p.slice(prefix.length));
    }
  } else {
    for (const p of paths) {
      map.set(p, p);
    }
  }
  return map;
}

function parseMetadata(bytes: Uint8Array): {
  metadata: SubjectMetadata;
  baseState: Record<string, unknown>;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(textDecoder.decode(bytes));
  } catch {
    throw new Error('metadata.json is not valid JSON.');
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('metadata.json must export a JSON object.');
  }

  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) {
    throw new Error('metadata.json must include a non-empty "name" field.');
  }

  const candidateState = obj.baseState ?? obj.state ?? {};
  const baseState =
    candidateState && typeof candidateState === 'object' && !Array.isArray(candidateState)
      ? (candidateState as Record<string, unknown>)
      : {};

  return {
    metadata: {
      ...obj,
      name: name.slice(0, 80),
      description:
        typeof obj.description === 'string' ? obj.description.trim().slice(0, 240) : undefined,
      estimatedCardSeconds:
        typeof obj.estimatedCardSeconds === 'number' && obj.estimatedCardSeconds > 0
          ? obj.estimatedCardSeconds
          : undefined,
    },
    baseState,
  };
}

function looksLikeSqliteHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  const header = textDecoder.decode(bytes.subarray(0, 16));
  return header === SQLITE_HEADER;
}

/**
 * Unpacks, validates, and locally persists a deck `.zip` archive containing:
 * - `metadata.json` (name, metadata, and base state JSON)
 * - `algorithm.js` (default class with `getQueue()` and `review(payload)`)
 * - `database.db` (or `*.sqlite` / `*.sqlite3`)
 * - Subfolders containing multi-file webapps rooted in `index.html`
 */
export async function importDeckZip(
  input: File | Blob | ArrayBuffer,
  options?: { forcedId?: string; defaultProportion?: number },
): Promise<SubjectRecord> {
  const zip = await JSZip.loadAsync(input);

  const rawEntries: Array<{ normalized: string; file: JSZip.JSZipObject }> = [];
  for (const [entryPath, zipObj] of Object.entries(zip.files)) {
    if (zipObj.dir) continue;
    const normalized = normalizeDeckEntryPath(entryPath);
    if (!normalized) continue;
    rawEntries.push({ normalized, file: zipObj });
  }

  if (rawEntries.length === 0) {
    throw new Error('The selected ZIP archive is empty.');
  }

  const strippedMap = stripCommonRootFolder(rawEntries.map((e) => e.normalized));
  const files: Record<string, Uint8Array> = {};

  for (const entry of rawEntries) {
    const cleanRelative = strippedMap.get(entry.normalized);
    if (!cleanRelative) continue;
    files[cleanRelative] = await entry.file.async('uint8array');
  }

  // 1. Validate metadata.json
  const metadataBytes = files['metadata.json'];
  if (!metadataBytes) {
    throw new Error('Missing required "metadata.json" in deck archive.');
  }
  const { metadata, baseState } = parseMetadata(metadataBytes);

  // 2. Validate algorithm.js
  const algorithmBytes = files['algorithm.js'];
  if (!algorithmBytes || algorithmBytes.length === 0) {
    throw new Error('Missing required "algorithm.js" in deck archive.');
  }

  // 3. Validate database.db / *.sqlite
  const dbFileName =
    (files['database.db'] && 'database.db') ||
    Object.keys(files).find((name) => !name.includes('/') && /\.(db|sqlite|sqlite3)$/i.test(name));

  if (!dbFileName) {
    throw new Error('Missing required SQLite file ("database.db" or "*.sqlite") in deck archive.');
  }
  const dbBytes = files[dbFileName];
  if (!looksLikeSqliteHeader(dbBytes)) {
    throw new Error(`"${dbFileName}" does not appear to be a valid SQLite 3 database.`);
  }

  // 4. Validate at least one subfolder webapp rooted in index.html
  const webappFolders = Object.keys(files).filter((path) => /^[^/]+\/index\.html$/i.test(path));
  if (webappFolders.length === 0) {
    throw new Error(
      'Deck archive must include at least one webapp subfolder containing "index.html".',
    );
  }

  const subjectId = options?.forcedId ?? slugifyName(metadata.name);
  const now = Date.now();

  // Persist local files & register deck SQLite database
  const rootPath = await saveDeckFiles(subjectId, files);
  await registerDeckDatabaseBytes(subjectId, dbBytes);

  const initialProportion =
    typeof options?.defaultProportion === 'number'
      ? options.defaultProportion
      : typeof metadata.defaultProportion === 'number' && metadata.defaultProportion > 0
        ? metadata.defaultProportion
        : 1;

  const record: SubjectRecord = {
    id: subjectId,
    name: metadata.name,
    description: metadata.description ?? '',
    rootPath,
    dbPath: `${rootPath}/${dbFileName}`,
    algorithmPath: `${rootPath}/algorithm.js`,
    metadata,
    state: baseState,
    excluded: false,
    proportion: initialProportion,
    cardCount: 0,
    importedAt: now,
    updatedAt: now,
  };

  await insertSubject(record);

  // Boot the isolated Algorithm Worker to validate algorithm.js and compute initial card count.
  try {
    const queue = await getSubjectQueue(record);
    record.cardCount = queue.length;
  } catch (error) {
    throw new Error(
      `Imported files saved, but algorithm.js failed to initialize: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  return record;
}
