import { useState, type ReactNode } from 'react';
import { TableIcon, BarChart3Icon } from 'lucide-react';

export interface LegendItem { label: string; color: string; kind?: 'bar' | 'line' | 'area' }
export interface Stat { label: string; value: string; note?: string }
export interface TableData { columns: string[]; rows: (string | number)[][] }

const LegendMark = ({ item }: { item: LegendItem }) =>
  item.kind === 'line'
    ? <span className="inline-block w-4 h-0.5 rounded" style={{ background: item.color }} aria-hidden />
    : <span className="inline-block w-3 h-3 rounded-sm" style={{ background: item.color }} aria-hidden />;

/**
 * A chart's frame: title, what is plotted, a legend when there is more than one series, the figures that matter
 * under the plot, and a switch to read the same numbers as a table.
 */
export const ChartCard = ({ title, subtitle, legend, stats, table, height = 360, children }: {
  title: string; subtitle?: string; legend?: LegendItem[]; stats?: Stat[]; table?: TableData; height?: number; children: ReactNode;
}) => {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="bg-white dark:bg-gray-800 rounded-lg shadow" aria-label={title}>
      <div className="px-6 pt-5 pb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-gray-800 dark:text-white">{title}</h3>
          {subtitle && <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-4">
          {legend && legend.length > 1 && (
            <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-700 dark:text-gray-300">
              {legend.map((item) => <li key={item.label} className="inline-flex items-center gap-2"><LegendMark item={item} />{item.label}</li>)}
            </ul>
          )}
          {table && (
            <button type="button" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
              {asTable ? <><BarChart3Icon className="h-3.5 w-3.5" />Chart</> : <><TableIcon className="h-3.5 w-3.5" />Table</>}
            </button>
          )}
        </div>
      </div>

      <div className="px-4 pb-4 sm:px-6">
        {asTable && table ? (
          <div className="overflow-auto rounded-md border border-gray-200 dark:border-gray-700" style={{ maxHeight: height }}>
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-700 sticky top-0">
                <tr>{table.columns.map((c, i) => <th key={c} className={`px-4 py-2 text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-gray-300 ${i === 0 ? 'text-left' : 'text-right'}`}>{c}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {table.rows.map((row, r) => (
                  <tr key={r}>{row.map((cell, i) => <td key={i} className={`px-4 py-2 tabular-nums text-gray-800 dark:text-gray-200 ${i === 0 ? 'text-left' : 'text-right'}`}>{cell}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ height }}>{children}</div>
        )}
      </div>

      {stats && stats.length > 0 && (
        <dl className="grid grid-cols-2 sm:grid-cols-4 border-t dark:border-gray-700 divide-x divide-gray-200 dark:divide-gray-700">
          {stats.map((s) => (
            <div key={s.label} className="px-6 py-3">
              <dt className="text-xs uppercase tracking-wider text-gray-600 dark:text-gray-400">{s.label}</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums text-gray-900 dark:text-white">{s.value}</dd>
              {s.note && <dd className="text-xs text-gray-600 dark:text-gray-400">{s.note}</dd>}
            </div>
          ))}
        </dl>
      )}
    </section>
  );
};
