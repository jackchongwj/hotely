import { useEffect, useMemo, useState } from 'react';
import { ClipboardCheckIcon, DownloadIcon, PlusIcon, XIcon } from 'lucide-react';
import { inventoryApi, type InventoryItem, type StockCountLine, type StockCountSummary } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../context/CurrencyContext';
import { useSort } from '../../hooks/useSort';
import { confirm as confirmDialog } from '../../lib/confirm';
import { reportError, toastSuccess } from '../../lib/toast';
import EmptyState, { EmptyTableRow } from '../common/EmptyState';
import { SkeletonTableRows, SkeletonList, SkeletonRegion, SkeletonTiles } from '../common/Skeleton';
import SortableTh, { THEAD_CLASS } from '../common/SortableTh';

const inputCls = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 px-3 text-sm';
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

type CountSortKey = 'date' | 'countedBy' | 'items' | 'variances' | 'value' | 'status';
type LineSortKey = 'name' | 'expected' | 'counted' | 'variance' | 'value';

// ── New count ────────────────────────────────────────────────────────────────

const NewCountModal = ({ onClose, onDone }: { onClose: () => void; onDone: () => void }) => {
  const [items, setItems] = useState<InventoryItem[] | null>(null);
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    inventoryApi.getEvery().then(setItems).catch(reportError);
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items ?? []).filter((i) => !q || `${i.name} ${i.code}`.toLowerCase().includes(q));
  }, [items, query]);

  const entered = Object.entries(counted).filter(([, v]) => v !== '');

  const submit = async () => {
    setSubmitting(true);
    try {
      await inventoryApi.createCount({
        note,
        lines: entered.map(([inventoryId, v]) => ({ inventoryId, counted: Number(v) })),
      });
      toastSuccess('Count recorded');
      onDone();
    } catch (err) {
      reportError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="New stock count">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b dark:border-gray-700">
          <div>
            <h3 className="text-lg font-medium text-gray-800 dark:text-gray-200">New stock count</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">Enter what is physically on the shelf. Leave an item blank to skip it. Nothing changes until an administrator applies the count.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><XIcon className="w-5 h-5" /></button>
        </div>
        <div className="px-5 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input className={inputCls} placeholder="Search items…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <input className={inputCls} placeholder="Note, e.g. Month-end count" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="px-5 py-4 overflow-y-auto">
          {items === null ? (
            <SkeletonRegion label="Loading items"><SkeletonList n={6} lead={false} /></SkeletonRegion>
          ) : shown.length === 0 ? (
            <EmptyState message="No items match." />
          ) : (
            <table className="min-w-full text-sm">
              <thead className={THEAD_CLASS}>
                <tr><SortableTh label="Item" /><SortableTh label="In system" className="text-right" /><SortableTh label="Counted" className="w-32" /></tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {shown.map((i) => {
                  const v = counted[i._id];
                  const diff = v === undefined || v === '' ? null : Number(v) - i.amount;
                  return (
                    <tr key={i._id}>
                      <td className="px-4 py-2"><div className="text-gray-900 dark:text-white">{i.name}</div><div className="text-xs text-gray-600 dark:text-gray-400">{i.code}</div></td>
                      <td className="px-4 py-2 text-right tabular-nums text-gray-700 dark:text-gray-300">{i.amount}</td>
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-2">
                          <input type="number" min="0" step="1" aria-label={`Counted ${i.name}`} className={`${inputCls} w-24`} value={v ?? ''} onChange={(e) => setCounted((c) => ({ ...c, [i._id]: e.target.value }))} />
                          {diff !== null && diff !== 0 && <span className={`text-xs font-medium tabular-nums ${diff < 0 ? 'text-red-600' : 'text-green-600'}`}>{diff > 0 ? `+${diff}` : diff}</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-t dark:border-gray-700">
          <span className="text-sm text-gray-600 dark:text-gray-400">{entered.length} item{entered.length === 1 ? '' : 's'} counted</span>
          <div className="flex gap-3">
            <button onClick={onClose} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>
            <button onClick={submit} disabled={entered.length === 0 || submitting} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
              {submitting ? 'Saving…' : 'Record count'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ── Discrepancy report ───────────────────────────────────────────────────────

const ReportModal = ({ countId, isAdmin, onClose, onApplied }: { countId: string; isAdmin: boolean; onClose: () => void; onApplied: () => void }) => {
  const { money } = useCurrency();
  const [data, setData] = useState<{ count: StockCountSummary; lines: StockCountLine[] } | null>(null);
  const [onlyVariances, setOnlyVariances] = useState(true);
  const [applying, setApplying] = useState(false);
  const { sort, toggle, sortRows } = useSort<LineSortKey>({ key: 'variance', dir: 'asc' });

  const load = () => inventoryApi.getCount(countId).then(setData).catch(reportError);
  useEffect(() => { load(); }, [countId]);

  const lines = useMemo(() => {
    const base = (data?.lines ?? []).filter((l) => !onlyVariances || l.variance !== 0);
    return sortRows(base, (l, k) => ({ name: l.name, expected: l.expected, counted: l.counted, variance: l.variance, value: l.varianceValue }[k]));
  }, [data, onlyVariances, sortRows]);

  const short = (data?.lines ?? []).filter((l) => l.variance < 0).reduce((s, l) => s + l.varianceValue, 0);
  const over = (data?.lines ?? []).filter((l) => l.variance > 0).reduce((s, l) => s + l.varianceValue, 0);
  const open = data?.count.status === 'open';

  const apply = async () => {
    if (!(await confirmDialog('Move the system quantities to match this count? Each change is recorded in the item history.', { title: 'Apply count', confirmLabel: 'Apply adjustments', danger: false }))) return;
    setApplying(true);
    try {
      const { message } = await inventoryApi.applyCount(countId);
      toastSuccess(message);
      onApplied();
      await load();
    } catch (err) {
      reportError(err);
    } finally {
      setApplying(false);
    }
  };

  const exportCsv = () => {
    if (!data) return;
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [['Code', 'Item', 'Type', 'Expected', 'Counted', 'Variance', 'Unit price', 'Variance value'],
      ...data.lines.map((l) => [l.code, l.name, l.type, l.expected, l.counted, l.variance, l.unitPrice, l.varianceValue])];
    const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `stock-count-${data.count.createdAt.slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Discrepancy report">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col">
        <div className="flex items-start justify-between px-5 py-4 border-b dark:border-gray-700">
          <div>
            <h3 className="text-lg font-medium text-gray-800 dark:text-gray-200">Discrepancy report</h3>
            {data && <p className="text-sm text-gray-600 dark:text-gray-400">{when(data.count.createdAt)}{data.count.note ? ` · ${data.count.note}` : ''} · {open ? 'Not applied yet' : 'Applied'}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><XIcon className="w-5 h-5" /></button>
        </div>

        {!data ? (
          <SkeletonRegion label="Loading count" className="px-5 py-5 space-y-4"><SkeletonTiles n={3} /><SkeletonList n={5} lead={false} trail={false} /></SkeletonRegion>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-3 px-5 pt-4">
              {([['Items counted', String(data.lines.length), ''], ['Value short', money(Math.abs(short), true), short < 0 ? 'text-red-600 dark:text-red-400' : ''], ['Value over', money(over, true), over > 0 ? 'text-green-600 dark:text-green-400' : '']] as const).map(([label, value, cls]) => (
                <div key={label} className="rounded-md border border-gray-200 dark:border-gray-700 p-3">
                  <p className="text-xs text-gray-600 dark:text-gray-400">{label}</p>
                  <p className={`text-xl font-semibold tabular-nums text-gray-900 dark:text-white ${cls}`}>{value}</p>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between px-5 py-3">
              <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                <input type="checkbox" checked={onlyVariances} onChange={(e) => setOnlyVariances(e.target.checked)} /> Only items with a variance
              </label>
              <button onClick={exportCsv} className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
                <DownloadIcon className="w-4 h-4" />Export CSV
              </button>
            </div>
            <div className="px-5 pb-4 overflow-y-auto">
              <table className="min-w-full text-sm divide-y divide-gray-200 dark:divide-gray-700">
                <thead className={THEAD_CLASS}>
                  <tr>
                    <SortableTh<LineSortKey> label="Item" sortKey="name" sort={sort} onSort={toggle} />
                    <SortableTh<LineSortKey> label="Expected" sortKey="expected" sort={sort} onSort={toggle} />
                    <SortableTh<LineSortKey> label="Counted" sortKey="counted" sort={sort} onSort={toggle} />
                    <SortableTh<LineSortKey> label="Variance" sortKey="variance" sort={sort} onSort={toggle} />
                    <SortableTh<LineSortKey> label="Value" sortKey="value" sort={sort} onSort={toggle} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {lines.length === 0 ? (
                    <EmptyTableRow colSpan={5} message="No discrepancies." sub="Every counted item matched the system." />
                  ) : lines.map((l) => (
                    <tr key={l._id}>
                      <td className="px-4 py-2"><div className="text-gray-900 dark:text-white">{l.name}</div><div className="text-xs text-gray-600 dark:text-gray-400">{l.code}</div></td>
                      <td className="px-4 py-2 tabular-nums text-gray-700 dark:text-gray-300">{l.expected}</td>
                      <td className="px-4 py-2 tabular-nums text-gray-700 dark:text-gray-300">{l.counted}</td>
                      <td className={`px-4 py-2 tabular-nums font-medium ${l.variance < 0 ? 'text-red-600 dark:text-red-400' : l.variance > 0 ? 'text-green-600 dark:text-green-400' : 'text-gray-500'}`}>{l.variance > 0 ? `+${l.variance}` : l.variance}</td>
                      <td className={`px-4 py-2 tabular-nums ${l.varianceValue < 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-300'}`}>{money(l.varianceValue, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-t dark:border-gray-700">
              <span className="text-xs text-gray-600 dark:text-gray-400">{open ? (isAdmin ? 'Applying moves stock to match the count and logs each change.' : 'An administrator applies counts.') : 'Stock was adjusted when this count was applied.'}</span>
              {open && isAdmin && (
                <button onClick={apply} disabled={applying} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
                  {applying ? 'Applying…' : 'Apply adjustments'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

// ── Counts tab ───────────────────────────────────────────────────────────────

const StockCounts = ({ onStockChanged }: { onStockChanged: () => void }) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'Administrator';
  const { money } = useCurrency();
  const [counts, setCounts] = useState<StockCountSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const { sort, toggle, sortRows } = useSort<CountSortKey>({ key: 'date', dir: 'desc' });

  const load = () => inventoryApi.getCounts().then(({ counts }) => setCounts(counts)).catch(reportError);
  useEffect(() => { load(); }, []);

  const rows = useMemo(() => sortRows(counts ?? [], (c, k) => ({
    date: new Date(c.createdAt).getTime(), countedBy: c.countedBy ?? '', items: c.itemsCounted ?? 0,
    variances: c.itemsWithVariance ?? 0, value: c.netValue ?? 0, status: c.status,
  }[k])), [counts, sortRows]);

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
      <div className="px-6 py-4 border-b dark:border-gray-700 flex justify-between items-center">
        <div>
          <h2 className="text-lg font-medium text-gray-800 dark:text-white">Stock counts</h2>
          <p className="text-sm text-gray-600 dark:text-gray-400">Compare what is on the shelf with what the system expects.</p>
        </div>
        <button onClick={() => setCreating(true)} className="inline-flex items-center px-3 py-2 text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700">
          <PlusIcon className="h-4 w-4 mr-1" />New count
        </button>
      </div>
      <div className="p-6 overflow-x-auto scrollbar-hide">
        {counts === null ? (
          <table className="min-w-full"><tbody><SkeletonTableRows rows={4} cols={7} /></tbody></table>
        ) : (
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
            <thead className={THEAD_CLASS}>
              <tr>
                <SortableTh<CountSortKey> label="Date" sortKey="date" sort={sort} onSort={toggle} />
                <SortableTh<CountSortKey> label="Counted by" sortKey="countedBy" sort={sort} onSort={toggle} />
                <SortableTh<CountSortKey> label="Items" sortKey="items" sort={sort} onSort={toggle} />
                <SortableTh<CountSortKey> label="With variance" sortKey="variances" sort={sort} onSort={toggle} />
                <SortableTh<CountSortKey> label="Net value" sortKey="value" sort={sort} onSort={toggle} />
                <SortableTh<CountSortKey> label="Status" sortKey="status" sort={sort} onSort={toggle} />
                <SortableTh label="Actions" />
              </tr>
            </thead>
            <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
              {rows.length === 0 ? (
                <EmptyTableRow colSpan={7} message="No stock counts yet." sub="Record a count to find out what is missing." />
              ) : rows.map((c) => (
                <tr key={c._id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                  <td className="px-4 py-4 text-sm text-gray-900 dark:text-white">{when(c.createdAt)}{c.note && <div className="text-xs text-gray-600 dark:text-gray-400">{c.note}</div>}</td>
                  <td className="px-4 py-4 text-sm text-gray-700 dark:text-gray-300">{c.countedBy ?? '—'}</td>
                  <td className="px-4 py-4 text-sm tabular-nums text-gray-700 dark:text-gray-300">{c.itemsCounted}</td>
                  <td className={`px-4 py-4 text-sm tabular-nums ${c.itemsWithVariance ? 'font-medium text-amber-600 dark:text-amber-400' : 'text-gray-600'}`}>{c.itemsWithVariance}</td>
                  <td className={`px-4 py-4 text-sm tabular-nums ${(c.netValue ?? 0) < 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-300'}`}>{money(c.netValue ?? 0, true)}</td>
                  <td className="px-4 py-4">
                    <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${c.status === 'open' ? 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200' : 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'}`}>{c.status === 'open' ? 'Not applied' : 'Applied'}</span>
                  </td>
                  <td className="px-4 py-4">
                    <button onClick={() => setViewing(c._id)} className="inline-flex items-center gap-1 text-sm text-blue-600 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300">
                      <ClipboardCheckIcon className="w-4 h-4" />Report
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {creating && <NewCountModal onClose={() => setCreating(false)} onDone={() => { setCreating(false); load(); }} />}
      {viewing && <ReportModal countId={viewing} isAdmin={isAdmin} onClose={() => setViewing(null)} onApplied={() => { load(); onStockChanged(); }} />}
    </div>
  );
};

export default StockCounts;
