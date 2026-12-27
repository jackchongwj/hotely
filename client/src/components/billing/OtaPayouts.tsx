import React, { useCallback, useEffect, useState } from 'react';
import { paymentApi, OtaPayout, OtaPayoutTotals } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';

const field = 'border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1 px-2 text-sm';

/** Money Booking.com and Agoda collected from guests and still owe the hotel. Administrators tick each off when it lands in the bank. */
const OtaPayouts = () => {
  const { money } = useCurrency();
  const [data, setData] = useState<{ payouts: OtaPayout[]; totals: OtaPayoutTotals } | null>(null);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => { paymentApi.payouts('pending').then(setData).catch(reportError); }, []);
  useEffect(load, [load]);

  const receive = async (e: React.FormEvent, row: OtaPayout) => {
    e.preventDefault();
    setBusy(row.paymentId);
    try {
      await paymentApi.receivePayout(row.invoiceId, row.paymentId, refs[row.paymentId]?.trim() ?? '');
      toastSuccess(`${money(row.amount, true)} from ${row.otaName} marked as received`);
      load();
    } catch (err) { reportError(err); } finally { setBusy(null); }
  };

  if (!data) return null;
  const owed = Object.entries(data.totals);
  const none = data.payouts.length === 0;

  return (
    <section className="bg-white dark:bg-gray-800 rounded-lg shadow" aria-label="Owed by booking platforms">
      <div className="px-6 py-4 border-b dark:border-gray-700 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium text-gray-800 dark:text-gray-200">Owed by booking platforms</h2>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-gray-600 dark:text-gray-300">
          {owed.map(([name, t]) => <span key={name}>{name}: <strong className="text-gray-800 dark:text-white">{money(t.pending, true)}</strong></span>)}
        </div>
      </div>
      {none ? (
        <p className="px-6 py-5 text-sm text-gray-500 dark:text-gray-400">Nothing is waiting on Booking.com or Agoda. Prepaid bookings appear here until their payout is received.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-gray-500 dark:text-gray-400 uppercase">
              <tr>{['Platform', 'Reservation', 'Guest', 'Their reference', 'Amount', 'Bank reference', ''].map(h => <th key={h} className="px-6 py-2 text-left font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {data.payouts.map(row => (
                <tr key={row.paymentId}>
                  <td className="px-6 py-2">{row.otaName}</td>
                  <td className="px-6 py-2">{row.reservationCode}</td>
                  <td className="px-6 py-2">{row.guestName}</td>
                  <td className="px-6 py-2 font-mono text-xs">{row.reference}</td>
                  <td className="px-6 py-2 font-medium">{money(row.amount, true)}</td>
                  <td className="px-6 py-2" colSpan={2}>
                    <form onSubmit={e => receive(e, row)} className="flex items-center gap-2">
                      <input aria-label={`Bank reference for ${row.reference}`} className={`${field} w-40`} placeholder="Optional"
                        value={refs[row.paymentId] ?? ''} onChange={e => setRefs({ ...refs, [row.paymentId]: e.target.value })} />
                      <button type="submit" disabled={busy === row.paymentId}
                        className="rounded-md bg-green-600 hover:bg-green-700 px-3 py-1 text-xs font-medium text-white disabled:opacity-60">
                        {busy === row.paymentId ? 'Saving…' : 'Mark received'}
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export default OtaPayouts;
