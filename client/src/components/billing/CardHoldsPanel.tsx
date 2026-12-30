import React, { useEffect, useState } from 'react';
import { ShieldCheckIcon } from 'lucide-react';
import { paymentApi, CardHold, Invoice, PendingApprovalError } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';

const label = 'block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1';
const field = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-2 px-3 text-sm';
const CARD_BRANDS = ['Visa', 'Mastercard', 'American Express', 'JCB', 'UnionPay', 'Diners Club', 'Discover', 'Other'];

const STATUS: Record<CardHold['status'], string> = {
  held:     'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300',
  captured: 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-300',
  released: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
};

interface Props {
  reservationId: string;
  /** Called with the updated invoice after part or all of a hold is captured onto it. */
  onCaptured: (invoice: Invoice) => void;
}

/** Pre-authorisations and incidental holds placed on the guest's card at the terminal. */
const CardHoldsPanel = ({ reservationId, onCaptured }: Props) => {
  const { money } = useCurrency();
  const [holds, setHolds] = useState<CardHold[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ amount: '', cardBrand: CARD_BRANDS[0], cardLast4: '', approvalCode: '', note: '' });
  const [capturing, setCapturing] = useState<{ id: string; amount: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = () => paymentApi.holds(reservationId).then(({ holds }) => setHolds(holds)).catch(reportError);
  useEffect(() => { reload(); }, [reservationId]);

  const place = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await paymentApi.placeHold(reservationId, { amount: parseFloat(form.amount), cardBrand: form.cardBrand, cardLast4: form.cardLast4, approvalCode: form.approvalCode.trim(), note: form.note });
      toastSuccess('Card hold recorded');
      setOpen(false);
      setForm({ amount: '', cardBrand: CARD_BRANDS[0], cardLast4: '', approvalCode: '', note: '' });
      reload();
    } catch (err) { reportError(err); } finally { setBusy(false); }
  };

  const release = async (id: string) => {
    try { await paymentApi.releaseHold(id); toastSuccess('Hold released'); reload(); } catch (err) { reportError(err); }
  };

  const capture = async () => {
    if (!capturing) return;
    setBusy(true);
    try {
      const { invoice } = await paymentApi.captureHold(capturing.id, parseFloat(capturing.amount));
      toastSuccess('Hold captured onto the invoice');
      setCapturing(null);
      onCaptured(invoice);
      reload();
    } catch (err) {
      if (err instanceof PendingApprovalError) setCapturing(null);
      reportError(err);
    } finally { setBusy(false); }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider">Card holds</p>
        {!open && <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"><ShieldCheckIcon className="h-3.5 w-3.5" />Record a hold</button>}
      </div>

      {open && (
        <form onSubmit={place} className="border dark:border-gray-700 rounded-lg p-4 space-y-3 mb-3 bg-blue-50/40 dark:bg-blue-900/10">
          <p className="text-xs text-gray-600 dark:text-gray-400">Place the pre-authorisation on the terminal first, then record what the slip shows. Nothing is charged until you capture it.</p>
          <div className="grid grid-cols-2 gap-3">
            <div><label className={label} htmlFor="hold-amount">Hold amount</label><input id="hold-amount" type="number" min="0.01" step="0.01" className={field} required value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></div>
            <div><label className={label} htmlFor="hold-brand">Card</label><select id="hold-brand" className={field} value={form.cardBrand} onChange={e => setForm({ ...form, cardBrand: e.target.value })}>{CARD_BRANDS.map(b => <option key={b}>{b}</option>)}</select></div>
            <div><label className={label} htmlFor="hold-last4">Last 4 digits</label><input id="hold-last4" inputMode="numeric" maxLength={4} className={field} value={form.cardLast4} onChange={e => setForm({ ...form, cardLast4: e.target.value.replace(/\D/g, '') })} /></div>
            <div><label className={label} htmlFor="hold-code">Approval code</label><input id="hold-code" className={field} required value={form.approvalCode} onChange={e => setForm({ ...form, approvalCode: e.target.value })} /></div>
            <div className="col-span-2"><label className={label} htmlFor="hold-note">Note</label><input id="hold-note" className={field} placeholder="Optional, e.g. incidentals" value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></div>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300">Cancel</button>
            <button type="submit" disabled={busy} className="flex-1 py-1.5 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md disabled:opacity-60">Record hold</button>
          </div>
        </form>
      )}

      {holds.length === 0 && !open && <p className="text-xs text-gray-500 dark:text-gray-400">No card holds on this stay.</p>}
      <ul className="space-y-2">
        {holds.map(h => (
          <li key={h._id} className="text-sm bg-gray-50 dark:bg-gray-700/50 rounded-lg px-3 py-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-gray-700 dark:text-gray-300">{money(h.amount, true)} <span className="text-xs font-normal text-gray-500 dark:text-gray-400">· {h.cardBrand ?? 'Card'}{h.cardLast4 ? ` ····${h.cardLast4}` : ''} · code {h.approvalCode}</span></p>
                {h.note && <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{h.note}</p>}
                {h.status === 'captured' && <p className="text-xs text-gray-500 dark:text-gray-400">{money(h.capturedAmount, true)} captured</p>}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS[h.status]}`}>{h.status}</span>
                {h.status === 'held' && (
                  <>
                    <button onClick={() => setCapturing({ id: h._id, amount: h.amount.toFixed(2) })} className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400">Capture</button>
                    <button onClick={() => release(h._id)} className="text-xs font-medium text-gray-600 dark:text-gray-400 hover:underline">Release</button>
                  </>
                )}
              </div>
            </div>
            {capturing?.id === h._id && (
              <div className="flex items-end gap-2 mt-2">
                <div className="flex-1"><label className={label} htmlFor="capture-amount">Amount to capture</label><input id="capture-amount" type="number" min="0.01" step="0.01" max={h.amount} className={field} value={capturing.amount} onChange={e => setCapturing({ ...capturing, amount: e.target.value })} /></div>
                <button onClick={() => setCapturing(null)} className="px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300">Cancel</button>
                <button onClick={capture} disabled={busy} className="px-3 py-2 text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md disabled:opacity-60">Capture</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
};

export default CardHoldsPanel;
