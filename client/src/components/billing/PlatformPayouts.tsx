import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { paymentApi, OtaPayout, OtaPayoutTotals } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';
import { useAuth } from '../../context/AuthContext';
import EmptyState from '../common/EmptyState';
import { SkeletonTableRows } from '../common/Skeleton';

const field = 'border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1 px-2 text-sm';
const th = 'px-6 py-2 text-left font-medium';
type Tab = 'pending' | 'received';

const dateOf = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-MY', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

/** Money Booking.com and Agoda collected from guests and still owe the hotel. Administrators tick each off when it lands in the bank. */
const PlatformPayouts = () => {
  const { money } = useCurrency();
  const isAdmin = useAuth().user?.role === 'Administrator';
  const [tab, setTab] = useState<Tab>('pending');
  const [data, setData] = useState<{ payouts: OtaPayout[]; totals: OtaPayoutTotals } | null>(null);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setData(null);
    paymentApi.payouts(tab).then(setData).catch((err) => { reportError(err); setData({ payouts: [], totals: {} }); });
  }, [tab]);
  useEffect(() => { if (isAdmin) load(); }, [load, isAdmin]);

  const receive = async (e: React.FormEvent, row: OtaPayout) => {
    e.preventDefault();
    setBusy(row.paymentId);
    try {
      await paymentApi.receivePayout(row.invoiceId, row.paymentId, refs[row.paymentId]?.trim() ?? '');
      toastSuccess(`${money(row.amount, true)} from ${row.otaName} marked as received`);
      load();
    } catch (err) { reportError(err); } finally { setBusy(null); }
  };

  if (!isAdmin) {
    return (
      <div><EmptyState message="Only administrators can see what booking platforms owe the hotel." /></div>
    );
  }

  const totals = Object.entries(data?.totals ?? {});
  const columns = tab === 'pending'
    ? ['Platform', 'Reservation', 'Guest', 'Their reference', 'Collected', 'Amount', 'Bank reference']
    : ['Platform', 'Reservation', 'Guest', 'Their reference', 'Collected', 'Amount', 'Received'];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-800 dark:text-gray-100">Booking platforms</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Booking.com and Agoda collect from the guest and pay the hotel afterwards. Each prepaid booking stays here until its payout reaches the bank.
          Bookings are taken in from <Link to="/settings/hotel?tab=integrations" className="text-blue-600 dark:text-blue-400 hover:underline">Integrations</Link>.
        </p>
      </div>

      {totals.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {totals.map(([name, t]) => (
            <div key={name} className="bg-white dark:bg-gray-800 rounded-lg shadow p-4">
              <p className="text-sm font-medium text-gray-500 dark:text-gray-400">{name}</p>
              <p className="mt-1 text-2xl font-semibold text-gray-800 dark:text-gray-100">{money(t.pending, true)}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">still owed · {money(t.received, true)} received so far</p>
            </div>
          ))}
        </div>
      )}

      <section className="bg-white dark:bg-gray-800 rounded-lg shadow" aria-label="Platform payouts">
        <div className="px-6 pt-3 border-b dark:border-gray-700 flex gap-6" role="tablist">
          {([['pending', 'Owed to the hotel'], ['received', 'Received']] as const).map(([id, text]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`pb-3 -mb-px text-sm font-medium border-b-2 ${tab === id ? 'border-blue-600 text-blue-600 dark:text-blue-400 dark:border-blue-400' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}>
              {text}
            </button>
          ))}
        </div>

        {data && data.payouts.length === 0 ? (
          <div className="px-6 py-8">
            <EmptyState message={tab === 'pending'
              ? 'Nothing is waiting on Booking.com or Agoda. Prepaid bookings appear here until their payout is received.'
              : 'No payouts have been marked as received yet.'} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-gray-500 dark:text-gray-400 uppercase">
                <tr>{columns.map(h => <th key={h} className={th}>{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {!data ? <SkeletonTableRows rows={4} cols={columns.length} /> : data.payouts.map(row => (
                  <tr key={row.paymentId}>
                    <td className="px-6 py-2">{row.otaName}</td>
                    <td className="px-6 py-2">{row.reservationCode}</td>
                    <td className="px-6 py-2">{row.guestName}</td>
                    <td className="px-6 py-2 font-mono text-xs">{row.reference}</td>
                    <td className="px-6 py-2 text-gray-500 dark:text-gray-400">{dateOf(row.paidAt)}</td>
                    <td className="px-6 py-2 font-medium">{money(row.amount, true)}</td>
                    <td className="px-6 py-2">
                      {tab === 'pending' ? (
                        <form onSubmit={e => receive(e, row)} className="flex items-center gap-2">
                          <input aria-label={`Bank reference for ${row.reference}`} className={`${field} w-40`} placeholder="Optional"
                            value={refs[row.paymentId] ?? ''} onChange={e => setRefs({ ...refs, [row.paymentId]: e.target.value })} />
                          <button type="submit" disabled={busy === row.paymentId}
                            className="rounded-md bg-green-600 hover:bg-green-700 px-3 py-1 text-xs font-medium text-white disabled:opacity-60 whitespace-nowrap">
                            {busy === row.paymentId ? 'Saving…' : 'Mark received'}
                          </button>
                        </form>
                      ) : (
                        <span className="text-gray-600 dark:text-gray-300">{dateOf(row.payoutReceivedAt)}{row.payoutReference ? <span className="ml-2 font-mono text-xs text-gray-500">{row.payoutReference}</span> : null}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default PlatformPayouts;
