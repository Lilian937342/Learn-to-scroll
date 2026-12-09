import { computed, ref } from 'vue';
import { Directory, Encoding } from '@capacitor/filesystem';
import {
  listAllSubjectsWithSessions,
  upsertSubject,
  type SubjectWithSessions,
} from '@/db/repositories/subjects';
import { triggerSortHaptic } from '@/services/capacitor';
import {
  ensureDir,
  pathExists,
  removeDirSafe,
  writeFileSafe,
} from '@/services/fsSafe';
import type {
  ExtractedZipFile,
  ZipInspectionSummary,
  ZipWorkerRequest,
  ZipWorkerResponse,
} from '@/workers/zipImporterWorker';

export type ImportJobPhase =
  | 'validating'
  | 'extracting-core'
  | 'importing-media'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ImportJob {
  id: string;
  deckId: string;
  deckName: string;
  source: 'zip' | 'server';
  phase: ImportJobPhase;
  completedFiles: number;
  totalFiles: number;
  failedFiles: number;
  currentFile: string;
  errorMessage: string | null;
  startedAt: number;
  finishedAt: number | null;
}

export interface ImportNotification {
  id: string;
  title: string;
  message: string;
  tone: 'success' | 'error' | 'info';
  createdAt: number;
}

export interface ImportZipOptions {
  overwrite?: boolean;
}

export interface ImportedDeckResult {
  subjectId: string;
  name: string;
  root: string;
  modelNames: string[];
  coreFileCount: number;
  mediaTotal: number;
  mediaJobId: string | null;
  overwritten: boolean;
}

export interface ServerMediaFileSpec {
  url: string;
  relativePath: string;
}

export class DeckValidationError extends Error {
  readonly reasons: string[];

  constructor(reasons: string[]) {
    super(reasons.join(' '));
    this.name = 'DeckValidationError';
    this.reasons = reasons;
  }
}

const jobs = ref<ImportJob[]>([]);
const notifications = ref<ImportNotification[]>([]);
const serverCancelControllers = new Map<string, AbortController>();

let zipWorker: Worker | null = null;

interface PendingInspection {
  resolve: (summary: ZipInspectionSummary) => void;
  reject: (err: Error) => void;
}

interface ActiveZipMediaHandler {
  targetRoot: string;
  deckName: string;
  writing: Promise<void>;
}

const pendingInspections = new Map<string, PendingInspection>();
const activeZipMediaHandlers = new Map<string, ActiveZipMediaHandler>();

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

const TEXT_EXTENSIONS = /\.(js|mjs|cjs|ts|html|htm|css|json|svg|txt|md|xml|csv)$/i;

function updateJob(jobId: string, patch: Partial<ImportJob>): ImportJob | null {
  const index = jobs.value.findIndex((j) => j.id === jobId);
  if (index === -1) return null;
  const updated: ImportJob = { ...jobs.value[index], ...patch };
  jobs.value = [
    ...jobs.value.slice(0, index),
    updated,
    ...jobs.value.slice(index + 1),
  ];
  return updated;
}

function notifyCompletion(title: string, message: string, tone: ImportNotification['tone']): void {
  const id = createId('notif');
  notifications.value = [
    { id, title, message, tone, createdAt: Date.now() },
    ...notifications.value.slice(0, 4),
  ];

  if (tone === 'success') {
    void triggerSortHaptic('right');
  }

  // Send a native/browser notification if already granted (without prompting intrusively)
  if (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    Notification.permission === 'granted'
  ) {
    try {
      new Notification(title, { body: message });
    } catch {
      // Ignore Notification API restrictions in iframes/mobile WebViews
    }
  }

  if (tone !== 'error') {
    window.setTimeout(() => {
      dismissNotification(id);
    }, 7500);
  }
}

export function dismissNotification(id: string): void {
  notifications.value = notifications.value.filter((n) => n.id !== id);
}

async function writeExtractedFiles(
  targetRoot: string,
  files: ExtractedZipFile[],
  concurrency = 10,
): Promise<number> {
  let failed = 0;
  for (let i = 0; i < files.length; i += concurrency) {
    const batch = files.slice(i, i + concurrency);
    const results = await Promise.allSettled(
      batch.map(async (file) => {
        const fullPath = `${targetRoot}/${file.relativePath}`;
        if (file.encoding === 'utf8') {
          await writeFileSafe({
            directory: Directory.Data,
            path: fullPath,
            data: file.data,
            encoding: Encoding.UTF8,
          });
        } else {
          await writeFileSafe({
            directory: Directory.Data,
            path: fullPath,
            data: file.data,
          });
        }
      }),
    );

    for (const res of results) {
      if (res.status === 'rejected') {
        failed += 1;
        console.warn('[useImportJobs] Failed writing extracted file:', res.reason);
      }
    }
  }
  return failed;
}

function getZipWorker(): Worker {
  if (zipWorker) return zipWorker;

  const worker = new Worker(
    new URL('../workers/zipImporterWorker.ts', import.meta.url),
    { type: 'module' },
  );

  worker.onmessage = (event: MessageEvent<ZipWorkerResponse>) => {
    const msg = event.data;
    if (!msg) return;

    switch (msg.type) {
      case 'inspected': {
        const pending = pendingInspections.get(msg.jobId);
        if (!pending) return;
        pendingInspections.delete(msg.jobId);
        if (msg.valid) {
          pending.resolve(msg.summary);
        } else {
          pending.reject(new DeckValidationError(msg.errors));
        }
        return;
      }

      case 'mediaBatch': {
        const handler = activeZipMediaHandlers.get(msg.jobId);
        if (!handler) {
          worker.postMessage({ type: 'cancel', jobId: msg.jobId } satisfies ZipWorkerRequest);
          return;
        }

        handler.writing = handler.writing.then(async () => {
          const writeFailures = await writeExtractedFiles(handler.targetRoot, msg.files, 6);
          const current = jobs.value.find((j) => j.id === msg.jobId);
          updateJob(msg.jobId, {
            phase: 'importing-media',
            completedFiles: msg.processedCount,
            totalFiles: msg.totalCount,
            failedFiles: (current?.failedFiles ?? 0) + writeFailures,
            currentFile: msg.currentFile,
          });
          worker.postMessage({ type: 'ackBatch', jobId: msg.jobId } satisfies ZipWorkerRequest);
        });
        return;
      }

      case 'mediaDone': {
        const handler = activeZipMediaHandlers.get(msg.jobId);
        const finalize = async () => {
          if (handler) {
            await handler.writing;
            activeZipMediaHandlers.delete(msg.jobId);
          }
          const existing = jobs.value.find((j) => j.id === msg.jobId);
          const totalFailed = Math.max(existing?.failedFiles ?? 0, msg.failedCount);
          const deckName = handler?.deckName ?? existing?.deckName ?? 'Deck';

          if (msg.cancelled) {
            updateJob(msg.jobId, {
              phase: 'cancelled',
              completedFiles: msg.processedCount,
              totalFiles: msg.totalCount,
              failedFiles: totalFailed,
              finishedAt: Date.now(),
            });
            notifyCompletion(
              'Media import cancelled',
              `Stopped importing media for ${deckName} (${msg.processedCount}/${msg.totalCount} files).`,
              'info',
            );
            return;
          }

          updateJob(msg.jobId, {
            phase: 'completed',
            completedFiles: msg.totalCount,
            totalFiles: msg.totalCount,
            failedFiles: totalFailed,
            currentFile: '',
            finishedAt: Date.now(),
          });

          const detail =
            totalFailed > 0
              ? `${msg.totalCount - totalFailed} media files saved (${totalFailed} skipped).`
              : `${msg.totalCount} media ${msg.totalCount === 1 ? 'file' : 'files'} imported and ready.`;
          notifyCompletion(`${deckName} media ready`, detail, 'success');
        };
        void finalize();
        return;
      }

      case 'error': {
        const pending = pendingInspections.get(msg.jobId);
        if (pending) {
          pendingInspections.delete(msg.jobId);
          pending.reject(new Error(msg.message));
        }

        const handler = activeZipMediaHandlers.get(msg.jobId);
        if (handler) {
          activeZipMediaHandlers.delete(msg.jobId);
        }

        const existing = jobs.value.find((j) => j.id === msg.jobId);
        if (existing) {
          updateJob(msg.jobId, {
            phase: 'failed',
            errorMessage: msg.message,
            finishedAt: Date.now(),
          });
          notifyCompletion(
            `Media import failed (${existing.deckName})`,
            msg.message,
            'error',
          );
        }
        return;
      }
    }
  };

  worker.onerror = (err) => {
    console.error('[useImportJobs] Zip worker crashed:', err);
    for (const [id, pending] of pendingInspections) {
      pending.reject(new Error(err.message || 'ZIP worker encountered an unexpected error.'));
      pendingInspections.delete(id);
    }
    zipWorker = null;
  };

  zipWorker = worker;
  return worker;
}

async function resolveImportTarget(
  summary: ZipInspectionSummary,
  overwrite: boolean,
): Promise<{
  subjectId: string;
  root: string;
  existingSubject: SubjectWithSessions | null;
  overwritten: boolean;
}> {
  const existing = await listAllSubjectsWithSessions();
  const safeSuggestedId =
    summary.suggestedId === '__dev_server__' ? 'deck' : summary.suggestedId;

  if (overwrite) {
    const matched =
      existing.find((s) => s.id === safeSuggestedId) ??
      existing.find(
        (s) => (s.name ?? '').trim().toLowerCase() === summary.name.trim().toLowerCase(),
      ) ??
      null;

    if (matched) {
      return {
        subjectId: matched.id,
        root: matched.root || `subjects/${matched.id}`,
        existingSubject: matched,
        overwritten: true,
      };
    }

    return {
      subjectId: safeSuggestedId,
      root: `subjects/${safeSuggestedId}`,
      existingSubject: null,
      overwritten: false,
    };
  }

  const taken = new Set(existing.map((s) => s.id));
  let candidate = safeSuggestedId;
  let suffix = 2;

  while (
    taken.has(candidate) ||
    candidate === '__dev_server__' ||
    (await pathExists(`subjects/${candidate}`))
  ) {
    candidate = `${safeSuggestedId}-${suffix}`;
    suffix += 1;
  }

  return {
    subjectId: candidate,
    root: `subjects/${candidate}`,
    existingSubject: null,
    overwritten: false,
  };
}

export async function importDeckFromZip(
  file: File,
  options: ImportZipOptions = {},
): Promise<ImportedDeckResult> {
  if (!file || !file.name.toLowerCase().endsWith('.zip')) {
    throw new DeckValidationError(['Please select a valid .zip deck archive.']);
  }

  const jobId = createId('zip');
  const worker = getZipWorker();

  const summary = await new Promise<ZipInspectionSummary>((resolve, reject) => {
    pendingInspections.set(jobId, { resolve, reject });
    worker.postMessage({ type: 'inspect', jobId, file } satisfies ZipWorkerRequest);
  });

  const { subjectId, root, existingSubject, overwritten } = await resolveImportTarget(
    summary,
    Boolean(options.overwrite),
  );

  // Stop any running background media extraction for this deck and remove stale files cleanly
  cancelJobsForDeck(subjectId);
  await removeDirSafe(root, Directory.Data);

  // Ensure media folder exists immediately so <base href> always resolves cleanly
  await ensureDir(`${root}/media`, Directory.Data);

  const coreFailures = await writeExtractedFiles(root, summary.coreFiles, 10);
  if (coreFailures > 0) {
    throw new Error(`Failed to write ${coreFailures} core deck file(s) to local storage.`);
  }

  await upsertSubject({
    id: subjectId,
    name: summary.name,
    description: summary.description,
    root,
    version: summary.version,
    stateJson: JSON.stringify(summary.baseState),
    sessionDurationMs: existingSubject?.sessionDurationMs ?? 15 * 60_000,
    timeProportion: existingSubject?.timeProportion ?? 1,
    sessionProportion: existingSubject?.sessionProportion ?? 1,
    lambda: existingSubject?.lambda ?? 0.5,
    excluded: existingSubject?.excluded ?? 0,
  });

  let mediaJobId: string | null = null;

  if (summary.mediaCount > 0) {
    mediaJobId = jobId;
    const job: ImportJob = {
      id: jobId,
      deckId: subjectId,
      deckName: summary.name,
      source: 'zip',
      phase: 'importing-media',
      completedFiles: 0,
      totalFiles: summary.mediaCount,
      failedFiles: 0,
      currentFile: 'Starting media extraction…',
      errorMessage: null,
      startedAt: Date.now(),
      finishedAt: null,
    };

    jobs.value = [job, ...jobs.value];
    activeZipMediaHandlers.set(jobId, {
      targetRoot: root,
      deckName: summary.name,
      writing: Promise.resolve(),
    });

    // Launch non-blocking background extraction in the Zip Worker
    worker.postMessage({
      type: 'extractMedia',
      jobId,
      batchSize: 6,
      maxBatchBytes: 3 * 1024 * 1024,
    } satisfies ZipWorkerRequest);
  } else {
    notifyCompletion(
      overwritten ? `${summary.name} updated` : `${summary.name} imported`,
      `Deck ready (${summary.coreFiles.length} files installed).`,
      'success',
    );
  }

  return {
    subjectId,
    name: summary.name,
    root,
    modelNames: summary.modelNames,
    coreFileCount: summary.coreFiles.length,
    mediaTotal: summary.mediaCount,
    mediaJobId,
    overwritten,
  };
}

export function startServerMediaBackgroundSync(options: {
  deckId: string;
  deckName: string;
  targetRoot: string;
  files: ServerMediaFileSpec[];
}): string | null {
  if (options.files.length === 0) return null;

  // Cancel any previous server media sync running for the same deck
  for (const existing of jobs.value) {
    if (
      existing.deckId === options.deckId &&
      existing.source === 'server' &&
      existing.phase === 'importing-media'
    ) {
      cancelImportJob(existing.id);
    }
  }

  const jobId = createId('srv');
  const controller = new AbortController();
  serverCancelControllers.set(jobId, controller);

  const job: ImportJob = {
    id: jobId,
    deckId: options.deckId,
    deckName: options.deckName,
    source: 'server',
    phase: 'importing-media',
    completedFiles: 0,
    totalFiles: options.files.length,
    failedFiles: 0,
    currentFile: options.files[0]?.relativePath ?? '',
    errorMessage: null,
    startedAt: Date.now(),
    finishedAt: null,
  };
  jobs.value = [job, ...jobs.value];

  void (async () => {
    const CONCURRENCY = 4;
    let completed = 0;
    let failed = 0;

    try {
      for (let i = 0; i < options.files.length; i += CONCURRENCY) {
        if (controller.signal.aborted) break;

        const batch = options.files.slice(i, i + CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map(async (item) => {
            const response = await fetch(item.url, { signal: controller.signal });
            if (!response.ok) {
              throw new Error(`HTTP ${response.status} for ${item.relativePath}`);
            }

            const targetPath = `${options.targetRoot}/${item.relativePath}`;
            if (TEXT_EXTENSIONS.test(item.relativePath)) {
              const text = await response.text();
              await writeFileSafe({
                directory: Directory.Data,
                path: targetPath,
                data: text,
                encoding: Encoding.UTF8,
              });
            } else {
              const bytes = new Uint8Array(await response.arrayBuffer());
              await writeFileSafe({
                directory: Directory.Data,
                path: targetPath,
                data: encodeBase64(bytes),
              });
            }
            return item.relativePath;
          }),
        );

        let lastPath = batch[batch.length - 1]?.relativePath ?? '';
        for (const outcome of results) {
          completed += 1;
          if (outcome.status === 'fulfilled') {
            lastPath = outcome.value;
          } else if (!controller.signal.aborted) {
            failed += 1;
          }
        }

        updateJob(jobId, {
          completedFiles: completed,
          failedFiles: failed,
          currentFile: lastPath,
        });
      }

      if (controller.signal.aborted) {
        updateJob(jobId, {
          phase: 'cancelled',
          finishedAt: Date.now(),
        });
        notifyCompletion(
          'Server media sync cancelled',
          `Stopped syncing media for ${options.deckName} (${completed}/${options.files.length}).`,
          'info',
        );
        return;
      }

      updateJob(jobId, {
        phase: 'completed',
        completedFiles: options.files.length,
        failedFiles: failed,
        currentFile: '',
        finishedAt: Date.now(),
      });

      const detail =
        failed > 0
          ? `${options.files.length - failed} media files synced (${failed} failed).`
          : `${options.files.length} server media ${options.files.length === 1 ? 'file' : 'files'} synced.`;
      notifyCompletion(`${options.deckName} media ready`, detail, 'success');
    } catch (err) {
      if (controller.signal.aborted) {
        updateJob(jobId, { phase: 'cancelled', finishedAt: Date.now() });
        return;
      }
      const message = err instanceof Error ? err.message : 'Server media sync failed.';
      updateJob(jobId, {
        phase: 'failed',
        errorMessage: message,
        finishedAt: Date.now(),
      });
      notifyCompletion(`Media sync failed (${options.deckName})`, message, 'error');
    } finally {
      serverCancelControllers.delete(jobId);
    }
  })();

  return jobId;
}

export function cancelImportJob(jobId: string): void {
  const serverController = serverCancelControllers.get(jobId);
  if (serverController) {
    serverController.abort();
    serverCancelControllers.delete(jobId);
    return;
  }

  if (activeZipMediaHandlers.has(jobId) && zipWorker) {
    zipWorker.postMessage({ type: 'cancel', jobId } satisfies ZipWorkerRequest);
  }
}

export function cancelJobsForDeck(deckId: string): void {
  for (const job of jobs.value) {
    if (job.deckId === deckId && job.phase === 'importing-media') {
      cancelImportJob(job.id);
    }
  }
}

export function clearFinishedJobs(): void {
  jobs.value = jobs.value.filter(
    (j) =>
      j.phase === 'validating' ||
      j.phase === 'extracting-core' ||
      j.phase === 'importing-media',
  );
}

export function useImportJobs() {
  const activeJobs = computed(() =>
    jobs.value.filter(
      (j) =>
        j.phase === 'validating' ||
        j.phase === 'extracting-core' ||
        j.phase === 'importing-media',
    ),
  );

  const hasActiveJobs = computed(() => activeJobs.value.length > 0);

  function jobPercent(job: ImportJob): number {
    if (job.totalFiles <= 0) return job.phase === 'completed' ? 100 : 0;
    return Math.min(100, Math.round((job.completedFiles / job.totalFiles) * 100));
  }

  return {
    jobs,
    activeJobs,
    hasActiveJobs,
    notifications,
    importDeckFromZip,
    startServerMediaBackgroundSync,
    cancelImportJob,
    cancelJobsForDeck,
    dismissNotification,
    clearFinishedJobs,
    jobPercent,
  };
}
