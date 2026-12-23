// Sliding-window counter: at most `limit` hits per `windowMs` for each key. Refused attempts are not
// recorded, so hammering a locked key does not extend the lockout.
export const createThrottle = ({ limit, windowMs, now = Date.now }) => {
  const hits = new Map();

  const live = (key, at) => {
    const recent = (hits.get(key) ?? []).filter((t) => at - t < windowMs);
    if (recent.length) hits.set(key, recent); else hits.delete(key);
    return recent;
  };

  // Forget idle keys so the map cannot grow without bound.
  const sweep = setInterval(() => { const at = now(); for (const key of [...hits.keys()]) live(key, at); }, Math.max(windowMs, 60_000));
  sweep.unref?.();

  return {
    take(key) {
      const at = now();
      const recent = live(key, at);
      if (recent.length >= limit) return { ok: false, retryAfterMs: recent[0] + windowMs - at };
      recent.push(at);
      hits.set(key, recent);
      return { ok: true, retryAfterMs: 0 };
    },
  };
};
