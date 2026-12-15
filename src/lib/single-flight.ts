/** A JavaScript timeout never means a native Android Binder call ended.
 * Share the actual unsettled promise, then start a fresh call ONLY after
 * the previous one really resolves or rejects.
 */
export function createSingleFlight<T>(perform: () => Promise<T>): () => Promise<T> {
  let active: Promise<T> | null = null;
  return () => {
    if (active) return active;
    const call = Promise.resolve().then(perform);
    active = call;
    void call.then(
      () => { if (active === call) active = null; },
      () => { if (active === call) active = null; },
    );
    return call;
  };
}

/** A timed-out read can keep its actual native/browser promise pending forever.
 * Attach exactly one observer and timer per real operation. Subsequent polls
 * reuse its settled unknown result until the underlying operation truly ends.
 * No accumulating Promise.then callbacks on a stalled Android bridge. */
export function createBoundedRead<T>(read: () => Promise<T | null>, timeoutMs: number): () => Promise<T | null> {
  let active: Promise<T | null> | null = null;
  return () => {
    if (active) return active;
    let raw: Promise<T | null>;
    try { raw = read(); } catch { return Promise.resolve(null); }
    let finish!: (value: T | null) => void;
    const outcome = new Promise<T | null>(resolve => { finish = resolve; });
    active = outcome;
    const timer = setTimeout(() => finish(null), timeoutMs);
    const complete = (value: T | null) => {
      clearTimeout(timer);
      if (active === outcome) active = null;
      finish(value);
    };
    void Promise.resolve(raw).then(complete, () => complete(null));
    return outcome;
  };
}
