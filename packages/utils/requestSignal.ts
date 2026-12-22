export interface RequestSignalOptions {
  signal?: AbortSignal | null;
  timeoutMs?: number;
}

export interface ManagedRequestSignal {
  signal: AbortSignal;
  dispose: () => void;
}

/** Combine a caller's cancellation with a timeout for one fetch request. */
export function createRequestSignal({ signal: source, timeoutMs = 30_000 }: RequestSignalOptions = {}): ManagedRequestSignal {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(source?.reason);
  if (source?.aborted) forwardAbort();
  else source?.addEventListener('abort', forwardAbort, { once: true });

  const timer = timeoutMs > 0
    ? setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs} ms.`)), timeoutMs)
    : undefined;

  return {
    signal: controller.signal,
    dispose: () => {
      if (timer !== undefined) clearTimeout(timer);
      source?.removeEventListener('abort', forwardAbort);
    }
  };
}
