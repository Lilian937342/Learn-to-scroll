export interface PendingRequest<T = unknown> {
  requestId: string;
  target: Worker | Window;
  resolve: (res: T) => void;
  reject: (reason: Error) => void;
  timeoutId: number;
}

export interface SendRequestOptions {
  timeout?: number;
  targetOrigin?: string;
}

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Strips Vue reactive Proxies into plain structured-clone-safe JSON objects so
 * `Worker.postMessage` and `Window.postMessage` never throw `DataCloneError`.
 */
export function toPlainClone<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

function toError(reason: unknown, fallbackMessage: string): Error {
  if (reason instanceof Error) return reason;
  if (typeof reason === 'string' && reason.trim()) return new Error(reason);
  if (reason && typeof reason === 'object' && 'error' in reason) {
    const nested = (reason as { error?: unknown }).error;
    if (typeof nested === 'string' && nested.trim()) {
      return new Error(nested);
    }
  }
  return new Error(fallbackMessage);
}

class SubProcessRequestHandler {
  private readonly requests = new Map<string, PendingRequest<unknown>>();

  handle(id: string, payload: unknown, isError: boolean): boolean {
    const request = this.requests.get(id);
    if (!request) {
      return false;
    }

    this.requests.delete(id);
    window.clearTimeout(request.timeoutId);

    if (isError) {
      request.reject(toError(payload, `Subprocess request "${id}" failed`));
    } else {
      request.resolve(payload);
    }
    return true;
  }

  /**
   * Immediately rejects every in-flight request bound to a terminated/crashed Worker or Window
   * so callers don't stall until their timeout expires.
   */
  rejectAllForTarget(target: Worker | Window, reason: string | Error): number {
    const error = toError(reason, 'Target subprocess terminated');
    let rejectedCount = 0;

    for (const [id, request] of this.requests.entries()) {
      if (request.target === target) {
        this.requests.delete(id);
        window.clearTimeout(request.timeoutId);
        request.reject(error);
        rejectedCount += 1;
      }
    }

    return rejectedCount;
  }

  sendRequest<T>(
    action: string,
    payload: Record<string, unknown>,
    target: Worker | Window,
    optionsOrTimeout: number | SendRequestOptions = 10000,
  ): Promise<T> {
    const options: SendRequestOptions =
      typeof optionsOrTimeout === 'number'
        ? { timeout: optionsOrTimeout }
        : optionsOrTimeout;

    const timeoutMs =
      typeof options.timeout === 'number' && Number.isFinite(options.timeout) && options.timeout > 0
        ? options.timeout
        : 10000;

    const id = generateRequestId();
    const message = toPlainClone({
      action,
      payload,
      requestId: id,
    });

    return new Promise<T>((resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        this.handle(id, new Error(`Request "${action}" timed out after ${timeoutMs}ms`), true);
      }, timeoutMs);

      this.requests.set(id, {
        requestId: id,
        target,
        resolve: resolve as (res: unknown) => void,
        reject,
        timeoutId,
      });

      try {
        if (typeof Worker !== 'undefined' && target instanceof Worker) {
          target.postMessage(message);
        } else {
          (target as Window).postMessage(message, options.targetOrigin ?? '*');
        }
      } catch (err) {
        this.handle(id, toError(err, `Failed to dispatch "${action}" message`), true);
      }
    });
  }

  get pendingCount(): number {
    return this.requests.size;
  }
}

export const requestHandler = new SubProcessRequestHandler();