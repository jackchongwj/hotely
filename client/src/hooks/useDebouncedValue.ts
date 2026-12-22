import { useEffect, useState } from 'react';

/** Follows `value` after it has stopped changing for `delay` ms, so typing does not hit the server on every key. */
export function useDebouncedValue<T>(value: T, delay = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}
