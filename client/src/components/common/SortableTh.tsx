import { ChevronDownIcon, ChevronUpIcon, ChevronsUpDownIcon } from 'lucide-react';
import type { SortState } from '../../hooks/useSort';

/** The one header style for every table in the app. */
export const TH_CLASS = 'px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider whitespace-nowrap';
export const THEAD_CLASS = 'bg-gray-50 dark:bg-gray-700 sticky top-0 z-10';

interface Props<K extends string> {
  label: string;
  /** Omit for a column that cannot be sorted, such as Actions. */
  sortKey?: K;
  sort?: SortState<K> | null;
  onSort?: (key: K) => void;
  className?: string;
}

function SortableTh<K extends string>({ label, sortKey, sort, onSort, className = '' }: Props<K>) {
  if (!sortKey || sort === undefined || !onSort) {
    return <th scope="col" className={`${TH_CLASS} ${className}`}>{label}</th>;
  }
  const active = sort?.key === sortKey;
  const Icon = !active ? ChevronsUpDownIcon : sort!.dir === 'asc' ? ChevronUpIcon : ChevronDownIcon;
  return (
    <th scope="col" aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={`${TH_CLASS} ${className}`}>
      <button type="button" onClick={() => onSort(sortKey)} className="group inline-flex items-center gap-1 uppercase tracking-wider hover:text-gray-800 dark:hover:text-white">
        {label}
        <Icon className={`w-3.5 h-3.5 ${active ? 'text-blue-600 dark:text-blue-400' : 'text-gray-300 dark:text-gray-500 group-hover:text-gray-500'}`} aria-hidden="true" />
      </button>
    </th>
  );
}

export default SortableTh;
