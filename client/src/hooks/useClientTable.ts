import { useEffect, useMemo, useState } from 'react';
import { useSort, type SortState } from './useSort';

/**
 * Sorting and paging for a table whose rows are all loaded already.
 * Returns the props the shared <SortableTh> and <Pagination> expect.
 */
export function useClientTable<T, K extends string>(
  rows: T[],
  value: (row: T, key: K) => string | number | null | undefined,
  initial: SortState<K> | null,
  initialLimit = 10,
) {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(initialLimit);
  const { sort, toggle, sortRows } = useSort<K>(initial, () => setPage(1));

  const sorted = useMemo(() => sortRows(rows, value), [rows, sortRows, value]);
  const pages = Math.max(1, Math.ceil(sorted.length / limit));
  const safePage = Math.min(page, pages);
  const pageRows = useMemo(() => sorted.slice((safePage - 1) * limit, safePage * limit), [sorted, safePage, limit]);

  // A filter that shrinks the list should not leave the user on a page that no longer exists.
  useEffect(() => { if (page > pages) setPage(pages); }, [page, pages]);

  return {
    pageRows,
    sort,
    toggle,
    resetPage: () => setPage(1),
    pagination: {
      page: safePage, pages, total: sorted.length, limit,
      onPageChange: setPage,
      onLimitChange: (l: number) => { setLimit(l); setPage(1); },
    },
  };
}
