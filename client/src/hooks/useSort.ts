import { useCallback, useMemo, useState } from 'react';

export type SortDir = 'asc' | 'desc';
export interface SortState<K extends string> { key: K; dir: SortDir }

/**
 * One sorting behaviour for every table: the first click sorts ascending, the second descending.
 * Pass `null` as the start when the server has its own default order; a third click then returns to it.
 * `sortRows` sorts in the browser (for lists that are fully loaded); server-paged lists send `sort`
 * to the API instead.
 */
export function useSort<K extends string>(initial: SortState<K> | null, onChange?: () => void) {
  const [sort, setSort] = useState<SortState<K> | null>(initial);

  const toggle = useCallback((key: K) => {
    setSort((s) => {
      if (!s || s.key !== key) return { key, dir: 'asc' };
      if (s.dir === 'asc') return { key, dir: 'desc' };
      return initial === null ? null : { key, dir: 'asc' };
    });
    onChange?.();
  }, [onChange, initial]);

  const sortRows = useCallback(<T,>(rows: T[], value: (row: T, key: K) => string | number | null | undefined) => {
    if (!sort) return rows;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = value(a, sort.key);
      const bv = value(b, sort.key);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * dir;
    });
  }, [sort]);

  return useMemo(() => ({ sort, toggle, sortRows }), [sort, toggle, sortRows]);
}
