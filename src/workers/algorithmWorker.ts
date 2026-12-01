import { asc, desc, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { integer, QueryBuilder, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const drizzleOrmHelpers = {
  sqliteTable,
  text,
  integer,
  real,
  eq,
  asc,
  desc,
  sql,
};

type DeckSqlMethod = 'all' | 'get' | 'run' | 'values';

interface SqlQueryInput {
  sql: string;
  params: unknown[];
}

interface DeckSqlResult {
  rows: Record<string, unknown>[];
  rawRows: unknown[][];
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: number;
}

interface DeckAlgorithmInstance {
  getQueue: () => Promise<unknown> | unknown;
  review: (payload: unknown) => Promise<unknown> | unknown;
}

type DeckAlgorithmCtor = new (context: {
  state: Record<string, unknown>;
  metadata: Record<string, unknown>;
  updateState: (nextState: Record<string, unknown>) => Promise<void>;
  querySql: (query: SqlQueryInput, method?: DeckSqlMethod) => Promise<DeckSqlResult>;
  qb: QueryBuilder;
  db: ReturnType<typeof drizzle>;
  drizzleOrm: typeof drizzleOrmHelpers;
}) => DeckAlgorithmInstance;

const HOST_CALL_TIMEOUT_MS = 10000;
const pendingHostRequests = new Map<string, PendingRequest>();

let requestCounter = 0;
let currentState: Record<string, unknown> = {};
let algorithmInstance: DeckAlgorithmInstance | null = null;

function nextRequestId(prefix: string): string {
  requestCounter += 1;
  return `${prefix}-${Date.now()}-${requestCounter}`;
}

function callHost<T>(message: Record<string, unknown>, prefix: string): Promise<T> {
  const requestId = nextRequestId(prefix);

  return new Promise<T>((resolve, reject) => {
    const timer = self.setTimeout(() => {
      pendingHostRequests.delete(requestId);
      reject(new Error(`Host RPC timed out (${String(message.type)})`));
    }, HOST_CALL_TIMEOUT_MS);

    pendingHostRequests.set(requestId, {
      resolve: (value) => resolve(value as T),
      reject,
      timer,
    });

    self.postMessage({
      ...message,
      requestId,
    });
  });
}

async function querySql(
  query: SqlQueryInput,
  method: DeckSqlMethod = 'all',
): Promise<DeckSqlResult> {
  if (!query || typeof query.sql !== 'string') {
    throw new Error('querySql expects a { sql, params } object (such as Drizzle .toSQL()).');
  }

  return callHost<DeckSqlResult>(
    {
      type: 'db:query',
      sql: query.sql,
      params: Array.isArray(query.params) ? query.params : [],
      method,
    },
    'db',
  );
}

async function updateState(nextState: Record<string, unknown>): Promise<void> {
  if (!nextState || typeof nextState !== 'object' || Array.isArray(nextState)) {
    throw new Error('updateState expects a plain JSON object.');
  }
  currentState = nextState;
  await callHost<void>(
    {
      type: 'state:update',
      state: nextState,
    },
    'state',
  );
}

function createDatabaselessDrizzleProxy() {
  return drizzle(async (sqlText, params, method) => {
    const res = await querySql({ sql: sqlText, params }, method);
    if (method === 'get') {
      return { rows: (res.rawRows[0] as unknown[]) ?? (undefined as unknown as unknown[]) };
    }
    if (method === 'run') {
      return { rows: [] };
    }
    return { rows: res.rawRows };
  });
}

function normalizeQueueItems(raw: unknown): Array<{ subfolder: string; data: Record<string, unknown> }> {
  if (!Array.isArray(raw)) {
    throw new Error('algorithm.getQueue() must return an array of { subfolder, data } items.');
  }

  const normalized: Array<{ subfolder: string; data: Record<string, unknown> }> = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const subfolder = typeof item.subfolder === 'string' ? item.subfolder.trim() : '';
    if (!subfolder || subfolder.includes('..') || subfolder.startsWith('/')) continue;

    const data =
      item.data && typeof item.data === 'object' && !Array.isArray(item.data)
        ? (item.data as Record<string, unknown>)
        : {};

    normalized.push({ subfolder, data });
  }
  return normalized;
}

async function handleInit(payload: {
  algorithmSource: string;
  state: Record<string, unknown>;
  metadata: Record<string, unknown>;
}) {
  currentState =
    payload.state && typeof payload.state === 'object' && !Array.isArray(payload.state)
      ? payload.state
      : {};

  const blob = new Blob([payload.algorithmSource], { type: 'text/javascript' });
  const moduleUrl = URL.createObjectURL(blob);

  try {
    const imported = (await import(/* @vite-ignore */ moduleUrl)) as {
      default?: DeckAlgorithmCtor;
      Algorithm?: DeckAlgorithmCtor;
    };
    const AlgorithmClass = imported.default ?? imported.Algorithm;

    if (typeof AlgorithmClass !== 'function') {
      throw new Error('algorithm.js must export a default class.');
    }

    const qb = new QueryBuilder();
    const db = createDatabaselessDrizzleProxy();

    algorithmInstance = new AlgorithmClass({
      state: currentState,
      metadata: payload.metadata ?? {},
      updateState,
      querySql,
      qb,
      db,
      drizzleOrm: drizzleOrmHelpers,
    });

    if (
      typeof algorithmInstance.getQueue !== 'function' ||
      typeof algorithmInstance.review !== 'function'
    ) {
      throw new Error('algorithm.js class must implement getQueue() and review(payload).');
    }
  } finally {
    URL.revokeObjectURL(moduleUrl);
  }
}

self.onmessage = async (event: MessageEvent) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
    return;
  }

  // Correlated host responses to worker-initiated RPC calls (db:query, state:update)
  if (msg.type === 'db:result' || msg.type === 'state:result') {
    const pending = pendingHostRequests.get(msg.requestId);
    if (!pending) return;

    self.clearTimeout(pending.timer);
    pendingHostRequests.delete(msg.requestId);

    if (msg.ok) {
      if (msg.type === 'db:result') {
        pending.resolve({
          rows: Array.isArray(msg.rows) ? msg.rows : [],
          rawRows: Array.isArray(msg.rawRows) ? msg.rawRows : [],
        });
      } else {
        pending.resolve(undefined);
      }
    } else {
      pending.reject(new Error(typeof msg.error === 'string' ? msg.error : 'Host RPC failed'));
    }
    return;
  }

  // Host -> Worker commands correlated by requestId
  const requestId = typeof msg.requestId === 'string' ? msg.requestId : '';
  if (!requestId) return;

  try {
    if (msg.type === 'algo:init') {
      await handleInit({
        algorithmSource: String(msg.algorithmSource ?? ''),
        state: (msg.state as Record<string, unknown>) ?? {},
        metadata: (msg.metadata as Record<string, unknown>) ?? {},
      });
      self.postMessage({ type: 'algo:result', requestId, ok: true, data: { ready: true } });
    } else if (msg.type === 'algo:getQueue') {
      if (!algorithmInstance) {
        throw new Error('Algorithm worker is not initialized.');
      }
      const rawQueue = await algorithmInstance.getQueue();
      const queue = normalizeQueueItems(rawQueue);
      self.postMessage({ type: 'algo:result', requestId, ok: true, data: queue });
    } else if (msg.type === 'algo:review') {
      if (!algorithmInstance) {
        throw new Error('Algorithm worker is not initialized.');
      }
      const reviewResult = await algorithmInstance.review(msg.payload);
      self.postMessage({
        type: 'algo:result',
        requestId,
        ok: true,
        data: {
          result: reviewResult ?? null,
          state: currentState,
        },
      });
    } else {
      throw new Error(`Unknown worker command: ${msg.type}`);
    }
  } catch (error) {
    self.postMessage({
      type: 'algo:result',
      requestId,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
