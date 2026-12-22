/** Tab-memory only: never persist financial responses to browser storage. */
export const RESPONSE_CACHE_TTL_MS = 2 * 60 * 1000;

export class ResponseCache {
  private entries = new Map<string, { expires: number; value: unknown }>();
  private generation = 0;
  private pending = new Map<string, {
    controller: AbortController;
    consumers: number;
    promise: Promise<unknown>;
  }>();

  clear() {
    this.generation += 1;
    this.entries.clear();
    // Detach old work. Existing callers retain their own session/abort checks.
    this.pending.clear();
  }

  async load<T>(key: string, loader: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal | null): Promise<T> {
    signal?.throwIfAborted();
    const cached = this.entries.get(key);
    if (cached && cached.expires > Date.now()) return structuredClone(cached.value) as T;
    this.entries.delete(key);

    let request = this.pending.get(key);
    if (!request) {
      const generation = this.generation;
      const controller = new AbortController();
      const promise = loader(controller.signal).then(value => {
        if (generation === this.generation && !controller.signal.aborted) {
          if (this.entries.size >= 100) this.entries.delete(this.entries.keys().next().value!);
          this.entries.set(key, { expires: Date.now() + RESPONSE_CACHE_TTL_MS, value });
        }
        return value;
      }).finally(() => {
        if (this.pending.get(key)?.controller === controller) this.pending.delete(key);
      });
      request = { controller, consumers: 0, promise };
      this.pending.set(key, request);
    }

    const shared = request;
    shared.consumers++;
    // Navigating away cancels this consumer only. Another view or a preload
    // may still need the very same query.
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        if (--shared.consumers === 0 && this.pending.get(key) === shared) {
          this.pending.delete(key);
          shared.controller.abort();
        }
        reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
      };
      shared.promise.then(value => {
        if (!signal?.aborted) resolve(structuredClone(value) as T);
      }).catch(reject).finally(() => signal?.removeEventListener("abort", abort));
      if (signal?.aborted) abort();
      else signal?.addEventListener("abort", abort, { once: true });
    });
  }
}
