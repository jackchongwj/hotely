import React, { useEffect, useState } from 'react';
import { LinkIcon, CopyIcon, XIcon, SendIcon } from 'lucide-react';
import { paymentApi, Invoice, Guest, PaymentLink } from '../../services/api';
import { toastSuccess, toastError, reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';

const label = 'block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1';
const field = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-2 px-3 text-sm';

const STATUS: Record<PaymentLink['status'], string> = {
  pending:   'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300',
  paid:      'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300',
  cancelled: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
  expired:   'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300',
};

interface Props {
  invoice: Invoice;
  guest: Guest | null;
  /** The deposit still due, so a link can be created for exactly that. */
  depositDue?: number;
  /** Called after a link is created or cancelled so the parent can refresh anything that depends on it. */
  onChange?: () => void;
}

/** Emails the guest a link to pay online, through any gateway the hotel has connected. */
const PayLinkPanel = ({ invoice, guest, depositDue = 0, onChange }: Props) => {
  const { money } = useCurrency();
  const [links, setLinks] = useState<PaymentLink[]>([]);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(invoice.balance.toFixed(2));
  const [email, setEmail] = useState(guest?.email ?? '');
  const [days, setDays] = useState(3);
  const [asDeposit, setAsDeposit] = useState(false);
  const [saving, setSaving] = useState(false);

  const reload = () => paymentApi.links(invoice._id).then(({ links }) => setLinks(links)).catch(reportError);
  useEffect(() => { reload(); }, [invoice._id, invoice.amountPaid]);

  const choose = (deposit: boolean) => {
    setAsDeposit(deposit);
    setAmount((deposit && depositDue > 0 ? depositDue : invoice.balance).toFixed(2));
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = parseFloat(amount);
    if (!(value > 0)) return;
    setSaving(true);
    try {
      const { link } = await paymentApi.createLink(invoice._id, { amount: value, email: email.trim() || undefined, expiresInHours: days * 24, deposit: asDeposit });
      toastSuccess(email.trim() ? `Pay link emailed to ${email.trim()}` : 'Pay link created');
      // Copying is a convenience; the link is in the list below either way.
      await navigator.clipboard?.writeText(link.payUrl).catch(() => undefined);
      setOpen(false);
      reload();
      onChange?.();
    } catch (err: any) {
      toastError(err.message ?? 'Could not create the link');
    } finally {
      setSaving(false);
    }
  };

  const copy = (url: string) => navigator.clipboard?.writeText(url).then(() => toastSuccess('Link copied'), () => toastError('Could not copy'));
  const cancel = async (id: string) => {
    try { await paymentApi.cancelLink(id); reload(); onChange?.(); } catch (err: any) { toastError(err.message ?? 'Could not cancel'); }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Pay by link</p>
        {!open && invoice.balance > 0 && (
          <button onClick={() => { choose(false); setOpen(true); }}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400">
            <SendIcon className="h-3.5 w-3.5" />Send pay link
          </button>
        )}
      </div>

      {open && (
        <form onSubmit={create} className="border dark:border-gray-700 rounded-lg p-4 space-y-3 mb-3 bg-blue-50/40 dark:bg-blue-900/10">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label} htmlFor="link-amount">Amount</label>
              <input id="link-amount" type="number" min="0.01" step="0.01" max={invoice.balance} className={field} value={amount} onChange={e => setAmount(e.target.value)} required />
            </div>
            <div>
              <label className={label} htmlFor="link-days">Valid for</label>
              <select id="link-days" className={field} value={days} onChange={e => setDays(Number(e.target.value))}>
                <option value={1}>1 day</option><option value={3}>3 days</option><option value={7}>7 days</option><option value={30}>30 days</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className={label} htmlFor="link-email">Email the link to</label>
              <input id="link-email" type="email" className={field} placeholder="Leave empty to only copy the link" value={email} onChange={e => setEmail(e.target.value)} />
            </div>
          </div>
          {depositDue > 0 && (
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
              <input type="checkbox" checked={asDeposit} onChange={e => choose(e.target.checked)} />
              This link is for the booking deposit ({money(depositDue, true)})
            </label>
          )}
          <p className="text-xs text-gray-500 dark:text-gray-400">The guest chooses how to pay on the next page: local online banking or international cards.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300">Cancel</button>
            <button type="submit" disabled={saving} className="flex-1 py-1.5 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md disabled:opacity-60">
              {saving ? 'Creating…' : email.trim() ? 'Create and email link' : 'Create link'}
            </button>
          </div>
        </form>
      )}

      {links.length === 0 && !open && <p className="text-xs text-gray-400">No pay links yet.</p>}
      <ul className="space-y-2">
        {links.map(l => (
          <li key={l._id} className="flex items-center justify-between gap-3 text-sm bg-gray-50 dark:bg-gray-700/50 rounded-lg px-3 py-2">
            <div className="min-w-0">
              <p className="font-medium text-gray-700 dark:text-gray-300 flex items-center gap-2">
                <LinkIcon className="h-3.5 w-3.5 text-gray-400 shrink-0" aria-hidden />{money(l.amount, true)}{l.isDeposit && <span className="text-xs text-gray-400">deposit</span>}
              </p>
              <p className="text-xs text-gray-400 truncate">{l.sentTo ? `Sent to ${l.sentTo} · ` : ''}until {new Date(l.expiresAt).toLocaleDateString('en-MY')}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS[l.status]}`}>{l.status}</span>
              {l.status === 'pending' && (
                <>
                  <button onClick={() => copy(l.payUrl)} aria-label="Copy link" className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><CopyIcon className="h-4 w-4" /></button>
                  <button onClick={() => cancel(l._id)} aria-label="Cancel link" className="p-1 text-gray-400 hover:text-red-600"><XIcon className="h-4 w-4" /></button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default PayLinkPanel;
