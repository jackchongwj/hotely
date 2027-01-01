import React, { useEffect, useState } from 'react';
import { XIcon, AlertTriangleIcon, DownloadIcon, SendIcon } from 'lucide-react';
import { companyApi, Company, CompanyAccount, AGING_BUCKETS } from '../../services/api';
import { SkeletonList, SkeletonRegion } from '../common/Skeleton';
import { toastSuccess, reportError } from '../../lib/toast';
import useEscapeKey from '../../hooks/useEscapeKey';
import { useCurrency } from '../../context/CurrencyContext';

interface Props {
  company: Company;
  onClose: () => void;
  onChanged: () => void;
}

/** What a company owes: its open invoices, and one place to record a payment that is spread over them oldest first. */
const CompanyAccountModal = ({ company, onClose, onChanged }: Props) => {
  const { money } = useCurrency();
  const [account, setAccount] = useState<CompanyAccount | null>(null);
  const [form, setForm] = useState<{ amount: string; reference: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [split, setSplit] = useState<{ invoiceNumber: string; amount: number }[] | null>(null);
  useEscapeKey(true, onClose);

  const load = () => companyApi.account(company._id).then(setAccount).catch((err) => { reportError(err); onClose(); });
  useEffect(() => { load(); }, [company._id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    try {
      const { allocations, account: next } = await companyApi.pay(company._id, { amount: parseFloat(form.amount), reference: form.reference.trim() });
      setAccount(next);
      setSplit(allocations);
      setForm(null);
      toastSuccess('Payment recorded');
      onChanged();
    } catch (err) { reportError(err); } finally { setBusy(false); }
  };

  const sendStatement = async () => {
    setSending(true);
    try { const { message } = await companyApi.sendStatement(company._id); toastSuccess(message); } catch (err) { reportError(err); } finally { setSending(false); }
  };

  const input = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1.5 px-2 text-sm';

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col" role="dialog" aria-label={`Account of ${company.name}`}>
        <div className="flex items-center justify-between px-6 py-4 border-b dark:border-gray-700 shrink-0">
          <div>
            <h3 className="text-lg font-medium text-gray-800 dark:text-white">Account</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">{company.name} · pays within {company.termsDays} days</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"><XIcon className="w-5 h-5" /></button>
        </div>

        {account && (
          <div className="flex flex-wrap items-center gap-2 px-6 py-2 border-b dark:border-gray-700 shrink-0">
            {!window.__HOTELY_DEMO__ && (
              <a href={companyApi.statementUrl(company._id)} download className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700">
                <DownloadIcon className="w-3.5 h-3.5" />Statement PDF
              </a>
            )}
            {company.billingEmail && account.owed > 0 && (
              <button onClick={sendStatement} disabled={sending} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-60">
                <SendIcon className="w-3.5 h-3.5" />{sending ? 'Sending…' : 'Email statement'}
              </button>
            )}
          </div>
        )}
        <div className="overflow-y-auto scrollbar-hide flex-1 px-6 py-4 space-y-4">
          {!account ? (
            <SkeletonRegion label="Loading account"><SkeletonList n={3} lead={false} trail={false} /></SkeletonRegion>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div className="rounded-lg bg-gray-50 dark:bg-gray-700/50 p-3"><p className="text-gray-600 dark:text-gray-400">Owed</p><p className="text-lg font-semibold text-gray-800 dark:text-white">{money(account.owed, true)}</p></div>
                <div className="rounded-lg bg-gray-50 dark:bg-gray-700/50 p-3"><p className="text-gray-600 dark:text-gray-400">Overdue</p><p className={`text-lg font-semibold ${account.overdue > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-800 dark:text-white'}`}>{money(account.overdue, true)}</p></div>
                <div className="rounded-lg bg-gray-50 dark:bg-gray-700/50 p-3"><p className="text-gray-600 dark:text-gray-400">Credit limit</p><p className="text-lg font-semibold text-gray-800 dark:text-white">{account.creditLimit == null ? 'None' : money(account.creditLimit, true)}</p></div>
              </div>
              {account.owed > 0 && (
                <div className="grid grid-cols-5 gap-2 text-xs">
                  {AGING_BUCKETS.map((b) => (
                    <div key={b.key} className="rounded-md border border-gray-200 dark:border-gray-700 px-2 py-1.5">
                      <p className="text-gray-600 dark:text-gray-400">{b.label}</p>
                      <p className={`mt-0.5 font-medium tabular-nums ${b.key !== 'current' && account.aging[b.key] > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-800 dark:text-gray-200'}`}>{money(account.aging[b.key], true)}</p>
                    </div>
                  ))}
                </div>
              )}
              {account.overLimit && (
                <p role="status" className="flex items-center gap-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
                  <AlertTriangleIcon className="w-4 h-4 shrink-0" aria-hidden />Over the credit limit by {money(account.owed - (account.creditLimit ?? 0), true)}. New stays are still accepted.
                </p>
              )}

              {account.invoices.length === 0 ? (
                <p className="text-sm text-gray-600 dark:text-gray-400 py-2">Nothing owed. Invoices appear here when a stay or group folio is billed to this company.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead><tr className="text-xs text-gray-600 dark:text-gray-400 border-b dark:border-gray-700">
                    <th className="text-left pb-2 font-medium">Invoice</th><th className="text-left pb-2 font-medium">For</th>
                    <th className="text-left pb-2 font-medium">Due</th><th className="text-right pb-2 font-medium">Balance</th>
                  </tr></thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {account.invoices.map((i) => (
                      <tr key={i._id}>
                        <td className="py-2 text-gray-800 dark:text-gray-200">{i.invoiceNumber}</td>
                        <td className="py-2 text-gray-700 dark:text-gray-300">{i.master ? `Group: ${i.windowLabel}` : i.reservationCode}</td>
                        <td className="py-2 text-gray-700 dark:text-gray-300">
                          {i.dueDate ? new Date(i.dueDate).toLocaleDateString('en-MY') : '—'}
                          {i.daysOverdue > 0 && <span className="ml-1.5 text-xs font-medium text-red-600 dark:text-red-400">{i.daysOverdue}d late</span>}
                        </td>
                        <td className="py-2 text-right font-medium text-gray-800 dark:text-gray-200">{money(i.balance, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {split && (
                <p role="status" className="rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 px-3 py-2 text-sm text-green-800 dark:text-green-300">
                  Spread over {split.map((a) => `${a.invoiceNumber} (${money(a.amount, true)})`).join(', ')}.
                </p>
              )}

              {account.owed > 0 && (form ? (
                <form onSubmit={submit} className="grid grid-cols-[9rem_1fr_auto_auto] items-end gap-2 border-t dark:border-gray-700 pt-4">
                  <div>
                    <label htmlFor="co-pay-amount" className="block text-xs text-gray-600 dark:text-gray-400 mb-1">Amount received</label>
                    <input id="co-pay-amount" type="number" min="0.01" step="0.01" max={account.owed} required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={input} />
                  </div>
                  <div>
                    <label htmlFor="co-pay-ref" className="block text-xs text-gray-600 dark:text-gray-400 mb-1">Bank reference</label>
                    <input id="co-pay-ref" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} className={input} />
                  </div>
                  <button type="button" onClick={() => setForm(null)} className="px-2 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300">Cancel</button>
                  <button type="submit" disabled={busy} className="px-3 py-1.5 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md disabled:opacity-60">{busy ? 'Saving…' : 'Record'}</button>
                </form>
              ) : (
                <div className="border-t dark:border-gray-700 pt-4">
                  <button onClick={() => { setSplit(null); setForm({ amount: account.owed.toFixed(2), reference: '' }); }} className="px-3 py-2 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md">Record payment</button>
                  <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">One bank transfer is spread over the oldest invoices first.</p>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default CompanyAccountModal;
