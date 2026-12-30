import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { paymentApi, OtaPayout, OtaPayoutTotals } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';
import { useAuth } from '../../context/AuthContext';
import { useClientTable } from '../../hooks/useClientTable';
import EmptyState, { EmptyTableRow } from '../common/EmptyState';
import { SkeletonTableRows } from '../common/Skeleton';
import Pagination from '../common/Pagination';
import SortableTh, { THEAD_CLASS } from '../common/SortableTh';

const field = 'border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1 px-2 text-sm';
type Tab = 'pending' | 'received';
type SortKey = 'platform' | 'guest' | 'reference' | 'collected' | 'amount' | 'received';

const dateOf = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-MY', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

const valueOf = (row: OtaPayout, key: SortKey) => {
  switch (key) {
    case 'platform': return row.otaName;
    case 'guest': return row.guestName;
    case 'reference': return row.reference;
    case 'collected': return row.paidAt;
    case 'amount': return row.amount;
    case 'received': return row.payoutReceivedAt;
  }
};

interface TableProps { tab: Tab; rows: OtaPayout[] | null; onReceived: () => void }

/** One tab's rows. Mounted fresh per tab so each starts in its own order: oldest owed first, latest received first. */
const PayoutTable = ({ tab, rows, onReceived }: TableProps) => {
  const { money } = useCurrency();
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const table = useClientTable<OtaPayout, SortKey>(rows ?? [], valueOf, tab === 'pending' ? { key: 'collected', dir: 'asc' } : { key: 'received', dir: 'desc' });

  const receive = async (e: React.FormEvent, row: OtaPayout) => {
    e.preventDefault();
    setBusy(row.paymentId);
    try {
      await paymentApi.receivePayout(row.invoiceId, row.paymentId, refs[row.paymentId]?.trim() ?? '');
      toastSuccess(`${money(row.amount, true)} from ${row.otaName} marked as received`);
      onReceived();
    } catch (err) { reportError(err); } finally { setBusy(null); }
  };

  const last = tab === 'pending' ? 'Bank reference' : 'Received';
  const lastKey = tab === 'pending' ? undefined : 'received';
  const colSpan = 6;

  return (
    <>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
          <thead className={THEAD_CLASS}>
            <tr>
              <SortableTh<SortKey> label="Platform" sortKey="platform" sort={table.sort} onSort={table.toggle} />
              <SortableTh<SortKey> label="Guest" sortKey="guest" sort={table.sort} onSort={table.toggle} />
              <SortableTh<SortKey> label="Their reference" sortKey="reference" sort={table.sort} onSort={table.toggle} />
              <SortableTh<SortKey> label="Collected" sortKey="collected" sort={table.sort} onSort={table.toggle} />
              <SortableTh<SortKey> label="Amount" sortKey="amount" sort={table.sort} onSort={table.toggle} />
              {lastKey
                ? <SortableTh<SortKey> label={last} sortKey={lastKey} sort={table.sort} onSort={table.toggle} />
                : <SortableTh label={last} />}
            </tr>
          </thead>
          <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
            {rows === null ? <SkeletonTableRows rows={4} cols={colSpan} /> : table.pageRows.length === 0 ? (
              <EmptyTableRow colSpan={colSpan}
                message={tab === 'pending' ? 'Nothing is waiting on Booking.com or Agoda.' : 'No payouts have been marked as received yet.'}
                sub={tab === 'pending' ? 'Prepaid bookings appear here until their payout is received.' : undefined} />
            ) : table.pageRows.map(row => (
              <tr key={row.paymentId} className="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-white whitespace-nowrap">{row.otaName}</td>
                <td className="px-4 py-3 text-sm whitespace-nowrap">
                  <p className="text-gray-900 dark:text-white">{row.guestName}</p>
                  <p className="font-mono text-xs text-gray-600 dark:text-gray-400">{row.reservationCode}</p>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-gray-700 dark:text-gray-300 whitespace-nowrap">{row.reference}</td>
                <td className="px-4 py-3 text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap">{dateOf(row.paidAt)}</td>
                <td className="px-4 py-3 text-sm font-medium tabular-nums text-gray-900 dark:text-white whitespace-nowrap">{money(row.amount, true)}</td>
                <td className="px-4 py-3 text-sm whitespace-nowrap">
                  {tab === 'pending' ? (
                    <form onSubmit={e => receive(e, row)} className="flex items-center gap-2">
                      <input aria-label={`Bank reference for ${row.reference}`} className={`${field} w-36`} placeholder="Optional"
                        value={refs[row.paymentId] ?? ''} onChange={e => setRefs({ ...refs, [row.paymentId]: e.target.value })} />
                      <button type="submit" disabled={busy === row.paymentId}
                        className="rounded-md bg-green-700 hover:bg-green-800 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60 whitespace-nowrap">
                        {busy === row.paymentId ? 'Saving…' : 'Mark received'}
                      </button>
                    </form>
                  ) : (
                    <>
                      <p className="text-gray-900 dark:text-white">{dateOf(row.payoutReceivedAt)}</p>
                      {row.payoutReference && <p className="font-mono text-xs text-gray-600 dark:text-gray-400">{row.payoutReference}</p>}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination {...table.pagination} />
    </>
  );
};

/** Money Booking.com and Agoda collected from guests and still owe the hotel. Administrators tick each off when it lands in the bank. */
const PlatformPayouts = () => {
  const { money } = useCurrency();
  const isAdmin = useAuth().user?.role === 'Administrator';
  const [tab, setTab] = useState<Tab>('pending');
  const [data, setData] = useState<{ payouts: OtaPayout[]; totals: OtaPayoutTotals } | null>(null);

  const load = useCallback(() => {
    setData(null);
    paymentApi.payouts(tab).then(setData).catch((err) => { reportError(err); setData({ payouts: [], totals: {} }); });
  }, [tab]);
  useEffect(() => { if (isAdmin) load(); }, [load, isAdmin]);

  if (!isAdmin) {
    return (
      <div><EmptyState message="Only administrators can see what booking platforms owe the hotel." /></div>
    );
  }

  const totals = Object.entries(data?.totals ?? {});
  const owed = totals.reduce((sum, [, t]) => sum + t.pending, 0);
  const received = totals.reduce((sum, [, t]) => sum + t.received, 0);

  return (
    <div className="space-y-6">
      <p className="text-sm text-gray-600 dark:text-gray-400 max-w-3xl">
        Booking.com and Agoda collect from the guest and pay the hotel afterwards. Each prepaid booking stays here until its payout reaches the bank.
        Bookings are taken in from <Link to="/settings/hotel?tab=integrations" className="text-blue-600 dark:text-blue-400 hover:underline">Integrations</Link>.
      </p>

      {totals.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 border-l-4 border-l-amber-500 dark:border-l-amber-500">
            <p className="text-xs uppercase tracking-wide text-gray-600 dark:text-gray-400">Owed to the hotel</p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900 dark:text-white">{money(owed, true)}</p>
            <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">{money(received, true)} received so far</p>
          </div>
          {totals.map(([name, t]) => (
            <div key={name} className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 border-l-4 border-l-gray-400 dark:border-l-gray-400">
              <p className="text-xs uppercase tracking-wide text-gray-600 dark:text-gray-400">{name}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900 dark:text-white">{money(t.pending, true)}</p>
              <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">still owed · {money(t.received, true)} received</p>
            </div>
          ))}
        </div>
      )}

      <section className="bg-white dark:bg-gray-800 rounded-lg shadow" aria-label="Platform payouts">
        <div className="px-6 pt-3 border-b dark:border-gray-700 flex gap-6" role="tablist">
          {([['pending', 'Owed to the hotel'], ['received', 'Received']] as const).map(([id, text]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`pb-3 -mb-px text-sm font-medium border-b-2 ${tab === id ? 'border-blue-600 text-blue-600 dark:text-blue-400 dark:border-blue-400' : 'border-transparent text-gray-600 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'}`}>
              {text}
            </button>
          ))}
        </div>
        <PayoutTable key={tab} tab={tab} rows={data?.payouts ?? null} onReceived={load} />
      </section>
    </div>
  );
};

export default PlatformPayouts;
