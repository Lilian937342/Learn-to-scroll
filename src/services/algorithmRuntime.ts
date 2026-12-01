import type { DeckQueueItem } from '@/services/sessionSelector';
import { executeDeckSql, type DeckSqlMethod } from '@/db/deckSqlitePool';
import {
  updateSubjectSettings,
  updateSubjectState,
  type SubjectRecord,
} from '@/db/repositories/subjectRepository';
import { readDeckAlgorithmSource } from '@/services/deckStorage';

interface PendingWorkerCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: number;
}

interface WorkerRuntimeEntry {
  subjectId: string;
  worker: Worker;
  pending: Map<string, PendingWorkerCall>;
  readyPromise: Promise<void>;
}

const WORKER_CALL_TIMEOUT_MS = 12000;
const runtimes = new Map<string, WorkerRuntimeEntry>();
const stateUpdateListeners = new Set<(subjectId: string, state: Record<string, unknown>) => void>();

let callSeq = 0;

function nextCallId(subjectId: string): string {
  callSeq += 1;
  return `algo-${subjectId}-${Date.now()}-${callSeq}`;
}

export function onSubjectStateChange(
  listener: (subjectId: string, state: Record<string, unknown>) => void,
): () => void {
  stateUpdateListeners.add(listener);
  return () => {
    stateUpdateListeners.delete(listener);
  };
}

function toPlainClone<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

function sendWorkerRequest<T>(
  entry: WorkerRuntimeEntry,
  message: Record<string, unknown>,
): Promise<T> {
  const requestId = nextCallId(entry.subjectId);

  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      entry.pending.delete(requestId);
      reject(new Error(`Algorithm worker request timed out (${String(message.type)})`));
    }, WORKER_CALL_TIMEOUT_MS);

    entry.pending.set(requestId, {
      resolve: (value) => resolve(value as T),
      reject,
      timer,
    });

    entry.worker.postMessage(
      toPlainClone({
        ...message,
        requestId,
      }),
    );
  });
}

function createRuntimeEntry(subject: SubjectRecord): WorkerRuntimeEntry {
  const worker = new Worker(new URL('../workers/algorithmWorker.ts', import.meta.url), {
    type: 'module',
  });

  const entry: WorkerRuntimeEntry = {
    subjectId: subject.id,
    worker,
    pending: new Map(),
    readyPromise: Promise.resolve(),
  };

  worker.onmessage = async (event: MessageEvent) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      return;
    }

    // Response to Host -> Worker RPC
    if (msg.type === 'algo:result') {
      const pending = entry.pending.get(msg.requestId);
      if (!pending) return;

      window.clearTimeout(pending.timer);
      entry.pending.delete(msg.requestId);

      if (msg.ok) {
        pending.resolve(msg.data);
      } else {
        pending.reject(new Error(typeof msg.error === 'string' ? msg.error : 'Worker call failed'));
      }
      return;
    }

    // Scoped SQL RPC from Worker -> Host (strictly bound to entry.subjectId)
    if (msg.type === 'db:query' && typeof msg.requestId === 'string') {
      try {
        const method: DeckSqlMethod =
          msg.method === 'get' || msg.method === 'run' || msg.method === 'values'
            ? msg.method
            : 'all';

        const result = await executeDeckSql(entry.subjectId, {
          sql: String(msg.sql ?? ''),
          params: Array.isArray(msg.params) ? msg.params : [],
          method,
        });

        worker.postMessage({
          type: 'db:result',
          requestId: msg.requestId,
          ok: true,
          rows: result.rows,
          rawRows: result.rawRows,
        });
      } catch (error) {
        worker.postMessage({
          type: 'db:result',
          requestId: msg.requestId,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }

    // State persistence RPC from Worker -> Host
    if (msg.type === 'state:update' && typeof msg.requestId === 'string') {
      try {
        const nextState =
          msg.state && typeof msg.state === 'object' && !Array.isArray(msg.state)
            ? (msg.state as Record<string, unknown>)
            : {};

        await updateSubjectState(entry.subjectId, nextState);
        for (const listener of stateUpdateListeners) {
          listener(entry.subjectId, nextState);
        }

        worker.postMessage({
          type: 'state:result',
          requestId: msg.requestId,
          ok: true,
        });
      } catch (error) {
        worker.postMessage({
          type: 'state:result',
          requestId: msg.requestId,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  worker.onerror = (errorEvent) => {
    const err = new Error(errorEvent.message || 'Algorithm worker crashed');
    for (const [reqId, pending] of entry.pending.entries()) {
      window.clearTimeout(pending.timer);
      pending.reject(err);
      entry.pending.delete(reqId);
    }
    runtimes.delete(entry.subjectId);
  };

  entry.readyPromise = (async () => {
    const algorithmSource = await readDeckAlgorithmSource(subject.id, subject.algorithmPath);
    await sendWorkerRequest(entry, {
      type: 'algo:init',
      algorithmSource,
      state: subject.state,
      metadata: subject.metadata,
    });
  })();

  runtimes.set(subject.id, entry);
  return entry;
}

async function getOrStartWorker(subject: SubjectRecord): Promise<WorkerRuntimeEntry> {
  let entry = runtimes.get(subject.id);
  if (!entry) {
    entry = createRuntimeEntry(subject);
  }
  try {
    await entry.readyPromise;
    return entry;
  } catch (error) {
    terminateSubjectWorker(subject.id);
    throw error;
  }
}

export async function getSubjectQueue(subject: SubjectRecord): Promise<DeckQueueItem[]> {
  const entry = await getOrStartWorker(subject);
  const queue = await sendWorkerRequest<DeckQueueItem[]>(entry, {
    type: 'algo:getQueue',
  });
  await updateSubjectSettings(subject.id, { cardCount: queue.length });
  return queue;
}

export async function reviewInSubjectWorker(
  subject: SubjectRecord,
  payload: unknown,
): Promise<{ result: unknown; state: Record<string, unknown> }> {
  const entry = await getOrStartWorker(subject);
  return sendWorkerRequest<{ result: unknown; state: Record<string, unknown> }>(entry, {
    type: 'algo:review',
    payload,
  });
}

export function terminateSubjectWorker(subjectId: string): void {
  const entry = runtimes.get(subjectId);
  if (!entry) return;

  for (const [, pending] of entry.pending.entries()) {
    window.clearTimeout(pending.timer);
    pending.reject(new Error('Algorithm worker terminated'));
  }
  entry.pending.clear();
  entry.worker.terminate();
  runtimes.delete(subjectId);
}

export function terminateAllSubjectWorkers(): void {
  for (const subjectId of Array.from(runtimes.keys())) {
    terminateSubjectWorker(subjectId);
  }
}
