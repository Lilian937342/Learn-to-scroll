import JSZip from 'jszip';

export interface ExtractedZipFile {
  relativePath: string;
  encoding: 'utf8' | 'base64';
  data: string;
  sizeBytes: number;
}

export interface ZipInspectionSummary {
  name: string;
  description: string;
  version: string;
  suggestedId: string;
  dbFileName: string;
  modelNames: string[];
  coreFiles: ExtractedZipFile[];
  mediaCount: number;
}

export type ZipWorkerRequest =
  | { type: 'inspect'; jobId: string; file: File }
  | { type: 'extractMedia'; jobId: string; batchSize?: number; maxBatchBytes?: number }
  | { type: 'ackBatch'; jobId: string }
  | { type: 'cancel'; jobId: string };

export type ZipWorkerResponse =
  | {
      type: 'inspected';
      jobId: string;
      valid: true;
      summary: ZipInspectionSummary;
    }
  | {
      type: 'inspected';
      jobId: string;
      valid: false;
      errors: string[];
    }
  | {
      type: 'mediaBatch';
      jobId: string;
      files: ExtractedZipFile[];
      processedCount: number;
      totalCount: number;
      failedCount: number;
      currentFile: string;
    }
  | {
      type: 'mediaDone';
      jobId: string;
      processedCount: number;
      totalCount: number;
      failedCount: number;
      cancelled?: boolean;
    }
  | {
      type: 'error';
      jobId: string;
      message: string;
    };

interface MediaZipEntry {
  relativePath: string;
  entry: JSZip.JSZipObject;
}

interface ActiveZipSession {
  zip: JSZip;
  mediaEntries: MediaZipEntry[];
  cancelled: boolean;
  ackResolver: (() => void) | null;
}

const sessions = new Map<string, ActiveZipSession>();

const TEXT_EXTENSIONS = /\.(js|mjs|cjs|ts|html|htm|css|json|svg|txt|md|xml|csv)$/i;
const DB_EXTENSIONS = /\.(sqlite|sqlite3|db)$/i;
const MODEL_ENTRY_FILES = new Set(['front.html', 'app.html', 'index.html']);

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function isIgnoredZipEntry(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, '/');
  return (
    normalized.startsWith('__MACOSX/') ||
    normalized.includes('/__MACOSX/') ||
    normalized.endsWith('/.DS_Store') ||
    normalized === '.DS_Store' ||
    normalized.endsWith('/Thumbs.db') ||
    normalized === 'Thumbs.db'
  );
}

function sanitizeNormalizedPath(rawPath: string): string | null {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned) return null;

  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      return null;
    }
  }

  return segments.join('/');
}

function deriveSlug(raw: string): string {
  const base = raw
    .replace(/\.zip$/i, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || `deck-${Date.now().toString(36)}`;
}

function deriveDisplayName(fileName: string): string {
  const withoutExt = fileName.replace(/\.zip$/i, '').trim();
  if (!withoutExt) return 'Imported Deck';
  return withoutExt.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

async function extractEntry(
  relativePath: string,
  entry: JSZip.JSZipObject,
): Promise<ExtractedZipFile> {
  if (TEXT_EXTENSIONS.test(relativePath)) {
    const text = await entry.async('string');
    return {
      relativePath,
      encoding: 'utf8',
      data: text,
      sizeBytes: text.length,
    };
  }

  const bytes = await entry.async('uint8array');
  return {
    relativePath,
    encoding: 'base64',
    data: encodeBase64(bytes),
    sizeBytes: bytes.byteLength,
  };
}

async function handleInspect(jobId: string, file: File): Promise<void> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to open .zip archive.';
    postMessage({
      type: 'inspected',
      jobId,
      valid: false,
      errors: [`Invalid ZIP archive: ${message}`],
    } satisfies ZipWorkerResponse);
    return;
  }

  const rawFiles: Array<{ path: string; entry: JSZip.JSZipObject }> = [];
  let unsafePathCount = 0;

  zip.forEach((rawPath, entry) => {
    if (entry.dir || isIgnoredZipEntry(rawPath)) return;
    const safePath = sanitizeNormalizedPath(rawPath);
    if (!safePath) {
      unsafePathCount += 1;
      return;
    }
    rawFiles.push({ path: safePath, entry });
  });

  if (unsafePathCount > 0) {
    postMessage({
      type: 'inspected',
      jobId,
      valid: false,
      errors: [`Archive rejected: contains ${unsafePathCount} unsafe relative path(s).`],
    } satisfies ZipWorkerResponse);
    return;
  }

  if (rawFiles.length === 0) {
    postMessage({
      type: 'inspected',
      jobId,
      valid: false,
      errors: ['Archive is empty.'],
    } satisfies ZipWorkerResponse);
    return;
  }

  // Strip a single common wrapper folder if every file sits inside it (e.g. `my-deck/algorithm.js`)
  const firstSegments = new Set(rawFiles.map((f) => f.path.split('/')[0]));
  const hasSingleTopDir =
    firstSegments.size === 1 && rawFiles.every((f) => f.path.includes('/'));
  const wrapperPrefix = hasSingleTopDir ? `${rawFiles[0].path.split('/')[0]}/` : '';

  const normalizedFiles = rawFiles.map((f) => ({
    relativePath: wrapperPrefix ? f.path.slice(wrapperPrefix.length) : f.path,
    entry: f.entry,
  }));

  const errors: string[] = [];

  const algorithmFile = normalizedFiles.find((f) => f.relativePath === 'algorithm.js');
  if (!algorithmFile) {
    errors.push('Missing required "algorithm.js" at the deck root.');
  }

  const dbFile = normalizedFiles.find(
    (f) => !f.relativePath.includes('/') && DB_EXTENSIONS.test(f.relativePath),
  );
  if (!dbFile) {
    errors.push('Missing required SQLite database file (.sqlite, .sqlite3, or .db) at the deck root.');
  }

  const modelFiles = normalizedFiles.filter((f) => f.relativePath.startsWith('models/'));
  if (modelFiles.length === 0) {
    errors.push('Missing required "models/" folder.');
  }

  // Collect any top-level or nested model directories containing HTML entries for informational display only
  const detectedModels = new Set<string>();
  for (const fileItem of modelFiles) {
    const parts = fileItem.relativePath.split('/');
    const fileName = parts[parts.length - 1]?.toLowerCase() ?? '';
    if (MODEL_ENTRY_FILES.has(fileName) && parts.length >= 2) {
      const modelDir = parts.slice(1, -1).join('/') || 'models';
      detectedModels.add(modelDir);
    }
  }

  if (errors.length > 0) {
    postMessage({
      type: 'inspected',
      jobId,
      valid: false,
      errors,
    } satisfies ZipWorkerResponse);
    return;
  }

  const mediaEntries: MediaZipEntry[] = [];
  const coreEntries: Array<{ relativePath: string; entry: JSZip.JSZipObject }> = [];
  let manifestEntry: JSZip.JSZipObject | null = null;

  for (const fileItem of normalizedFiles) {
    if (fileItem.relativePath.startsWith('media/')) {
      mediaEntries.push(fileItem);
    } else {
      coreEntries.push(fileItem);
      if (fileItem.relativePath === 'manifest.json') {
        manifestEntry = fileItem.entry;
      }
    }
  }

  // Extract optional manifest metadata and all core files in parallel batches
  let manifestData: Record<string, unknown> = {};
  if (manifestEntry) {
    try {
      const parsed = JSON.parse(await manifestEntry.async('string'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        manifestData = parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore malformed optional manifest.json
    }
  }

  const coreFiles: ExtractedZipFile[] = [];
  const CORE_CONCURRENCY = 8;
  for (let i = 0; i < coreEntries.length; i += CORE_CONCURRENCY) {
    const slice = coreEntries.slice(i, i + CORE_CONCURRENCY);
    const extracted = await Promise.all(
      slice.map((item) => extractEntry(item.relativePath, item.entry)),
    );
    coreFiles.push(...extracted);
  }

  if (mediaEntries.length > 0) {
    sessions.set(jobId, {
      zip,
      mediaEntries,
      cancelled: false,
      ackResolver: null,
    });
  }

  const nameFromManifest =
    typeof manifestData.name === 'string' && manifestData.name.trim()
      ? manifestData.name.trim()
      : null;
  const descFromManifest =
    typeof manifestData.description === 'string' ? manifestData.description.trim() : '';
  const versionFromManifest =
    typeof manifestData.version === 'string' && manifestData.version.trim()
      ? manifestData.version.trim()
      : '1.0';
  const idFromManifest =
    typeof manifestData.id === 'string' && manifestData.id.trim()
      ? deriveSlug(manifestData.id)
      : null;

  const fallbackName = wrapperPrefix
    ? deriveDisplayName(wrapperPrefix.replace(/\/$/, ''))
    : deriveDisplayName(file.name);
  const deckName = nameFromManifest ?? fallbackName;

  postMessage({
    type: 'inspected',
    jobId,
    valid: true,
    summary: {
      name: deckName,
      description: descFromManifest || `Imported from ${file.name}.`,
      version: versionFromManifest,
      suggestedId: idFromManifest ?? deriveSlug(deckName || file.name),
      dbFileName: dbFile!.relativePath,
      modelNames: Array.from(detectedModels).sort(),
      coreFiles,
      mediaCount: mediaEntries.length,
    },
  } satisfies ZipWorkerResponse);
}

function waitForAck(session: ActiveZipSession): Promise<void> {
  return new Promise<void>((resolve) => {
    if (session.cancelled) {
      resolve();
      return;
    }
    session.ackResolver = resolve;
  });
}

async function handleExtractMedia(
  jobId: string,
  batchSize = 6,
  maxBatchBytes = 3 * 1024 * 1024,
): Promise<void> {
  const session = sessions.get(jobId);
  if (!session) {
    postMessage({
      type: 'mediaDone',
      jobId,
      processedCount: 0,
      totalCount: 0,
      failedCount: 0,
    } satisfies ZipWorkerResponse);
    return;
  }

  const totalCount = session.mediaEntries.length;
  let processedCount = 0;
  let failedCount = 0;

  try {
    let cursor = 0;
    while (cursor < totalCount) {
      if (session.cancelled) {
        postMessage({
          type: 'mediaDone',
          jobId,
          processedCount,
          totalCount,
          failedCount,
          cancelled: true,
        } satisfies ZipWorkerResponse);
        return;
      }

      const batchCandidates = session.mediaEntries.slice(cursor, cursor + batchSize);
      cursor += batchCandidates.length;

      const batchFiles: ExtractedZipFile[] = [];
      let batchBytes = 0;
      let lastFileName = batchCandidates[batchCandidates.length - 1]?.relativePath ?? '';

      // Decompress batch in parallel while capping memory growth
      const settled = await Promise.allSettled(
        batchCandidates.map((item) => extractEntry(item.relativePath, item.entry)),
      );

      for (const outcome of settled) {
        processedCount += 1;
        if (outcome.status === 'fulfilled') {
          batchFiles.push(outcome.value);
          batchBytes += outcome.value.sizeBytes;
          lastFileName = outcome.value.relativePath;
        } else {
          failedCount += 1;
        }
      }

      if (session.cancelled) {
        postMessage({
          type: 'mediaDone',
          jobId,
          processedCount,
          totalCount,
          failedCount,
          cancelled: true,
        } satisfies ZipWorkerResponse);
        return;
      }

      // Split oversized batches into smaller payloads if needed before sending to main thread
      if (batchBytes > maxBatchBytes && batchFiles.length > 1) {
        for (const singleFile of batchFiles) {
          if (session.cancelled) break;
          postMessage({
            type: 'mediaBatch',
            jobId,
            files: [singleFile],
            processedCount,
            totalCount,
            failedCount,
            currentFile: singleFile.relativePath,
          } satisfies ZipWorkerResponse);
          await waitForAck(session);
        }
      } else {
        postMessage({
          type: 'mediaBatch',
          jobId,
          files: batchFiles,
          processedCount,
          totalCount,
          failedCount,
          currentFile: lastFileName,
        } satisfies ZipWorkerResponse);
        await waitForAck(session);
      }
    }

    postMessage({
      type: 'mediaDone',
      jobId,
      processedCount,
      totalCount,
      failedCount,
      cancelled: session.cancelled,
    } satisfies ZipWorkerResponse);
  } catch (err) {
    postMessage({
      type: 'error',
      jobId,
      message: err instanceof Error ? err.message : 'Background media extraction failed.',
    } satisfies ZipWorkerResponse);
  } finally {
    sessions.delete(jobId);
  }
}

self.onmessage = (event: MessageEvent<ZipWorkerRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'inspect':
      void handleInspect(msg.jobId, msg.file);
      return;

    case 'extractMedia':
      void handleExtractMedia(msg.jobId, msg.batchSize, msg.maxBatchBytes);
      return;

    case 'ackBatch': {
      const session = sessions.get(msg.jobId);
      if (session?.ackResolver) {
        const resolve = session.ackResolver;
        session.ackResolver = null;
        resolve();
      }
      return;
    }

    case 'cancel': {
      const session = sessions.get(msg.jobId);
      if (session) {
        session.cancelled = true;
        if (session.ackResolver) {
          const resolve = session.ackResolver;
          session.ackResolver = null;
          resolve();
        }
        sessions.delete(msg.jobId);
      }
      return;
    }
  }
};
