import { SkeletonList, SkeletonRegion } from '../common/Skeleton';
import { useEffect, useState } from 'react';
import { CreditCardIcon, PlusIcon, StarIcon, Trash2Icon, XIcon } from 'lucide-react';
import { guestApi, Guest, GuestCard, CARD_BRANDS } from '../../services/api';
import { confirm as confirmDialog } from '../../lib/confirm';
import { toastSuccess, reportError } from '../../lib/toast';
import EmptyState from '../common/EmptyState';

const FIELD = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 px-3 text-sm';
const LABEL = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';
const MAX_CARDS = 5;

const pad = (n: number) => String(n).padStart(2, '0');

/** Cards a guest has given the hotel to keep on file. Only the last four digits and the expiry are stored; the full number never reaches this app. */
const GuestCards = ({ guest, onClose }: { guest: Guest; onClose: () => void }) => {
  const thisYear = new Date().getFullYear();
  const blank = { holderName: `${guest.firstName} ${guest.lastName}`, brand: 'Visa', last4: '', expiryMonth: new Date().getMonth() + 1, expiryYear: thisYear + 2 };
  const [cards, setCards] = useState<GuestCard[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);
  const [trimmed, setTrimmed] = useState(false);

  const load = () => guestApi.cards(guest._id).then(setCards).catch((err) => { reportError(err); setCards([]); });
  useEffect(() => { load(); }, [guest._id]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLast4 = (raw: string) => {
    const digits = raw.replace(/\D/g, '');
    setTrimmed(digits.length > 4);
    setForm({ ...form, last4: digits.slice(-4) });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await guestApi.addCard(guest._id, form);
      toastSuccess('Card saved.');
      setAdding(false); setForm(blank); setTrimmed(false);
      load();
    } catch (err) { reportError(err); } finally { setSaving(false); }
  };

  const makeDefault = async (card: GuestCard) => {
    try { setCards(await guestApi.makeCardDefault(guest._id, card._id)); } catch (err) { reportError(err); }
  };

  const remove = async (card: GuestCard) => {
    if (!(await confirmDialog(`Remove the ${card.brand} ending ${card.last4} from ${guest.firstName}'s saved cards?`, { title: 'Remove card', confirmLabel: 'Remove', danger: true }))) return;
    try { await guestApi.removeCard(guest._id, card._id); toastSuccess('Card removed.'); load(); } catch (err) { reportError(err); }
  };

  const full = (cards?.length ?? 0) >= MAX_CARDS;
  const years = Array.from({ length: 16 }, (_, i) => thisYear + i);

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto scrollbar-hide" role="dialog" aria-label="Cards on file">
        <div className="flex justify-between items-start mb-4">
          <div>
            <h3 className="text-lg font-medium text-gray-800 dark:text-gray-200">Cards on file</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">{guest.firstName} {guest.lastName} · {guest.customerId}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><XIcon className="w-5 h-5" /></button>
        </div>

        <p className="mb-4 rounded-md bg-blue-50 dark:bg-blue-900/20 px-3 py-2 text-xs text-blue-800 dark:text-blue-200">
          Only the brand, last 4 digits, expiry and name on the card are kept, enough to recognise the card at check-in. The full number and security code are never stored. To take a payment, use Process Payment.
        </p>

        {cards === null && <SkeletonRegion label="Loading saved cards"><SkeletonList n={2} trail={false} /></SkeletonRegion>}
        {cards && cards.length === 0 && !adding && <EmptyState message="No cards saved for this guest." />}

        <ul className="space-y-2">
          {cards?.map((c) => (
            <li key={c._id} className="flex items-center gap-3 rounded-md border border-gray-200 dark:border-gray-700 p-3">
              <CreditCardIcon className="h-5 w-5 shrink-0 text-gray-500 dark:text-gray-400" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-800 dark:text-gray-100">
                  {c.brand} <span className="font-mono">•••• {c.last4}</span>
                  {c.isDefault && <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">Default</span>}
                </p>
                <p className="truncate text-xs text-gray-600 dark:text-gray-400">{c.holderName} · expires {pad(c.expiryMonth)}/{String(c.expiryYear).slice(-2)}</p>
              </div>
              {!c.isDefault && (
                <button type="button" onClick={() => makeDefault(c)} title="Make default" aria-label={`Make the card ending ${c.last4} the default`} className="p-1 text-gray-500 dark:text-gray-400 hover:text-amber-500"><StarIcon className="h-4 w-4" /></button>
              )}
              <button type="button" onClick={() => remove(c)} title="Remove" aria-label={`Remove the card ending ${c.last4}`} className="p-1 text-red-400 hover:text-red-600"><Trash2Icon className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>

        {adding ? (
          <form onSubmit={save} className="mt-4 space-y-3 border-t dark:border-gray-700 pt-4">
            <div>
              <label className={LABEL} htmlFor="card-holder">Name on card</label>
              <input id="card-holder" className={FIELD} maxLength={80} required value={form.holderName} onChange={(e) => setForm({ ...form, holderName: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={LABEL} htmlFor="card-brand">Brand</label>
                <select id="card-brand" className={FIELD} value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })}>
                  {CARD_BRANDS.map((b) => <option key={b}>{b}</option>)}
                </select>
              </div>
              <div>
                <label className={LABEL} htmlFor="card-last4">Last 4 digits</label>
                <input id="card-last4" className={`${FIELD} font-mono`} inputMode="numeric" autoComplete="off" placeholder="1234" required pattern="\d{4}" value={form.last4} onChange={(e) => setLast4(e.target.value)} />
              </div>
            </div>
            {trimmed && <p className="text-xs text-amber-600 dark:text-amber-400">Only the last 4 digits are kept. The rest was dropped.</p>}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={LABEL} htmlFor="card-month">Expiry month</label>
                <select id="card-month" className={FIELD} value={form.expiryMonth} onChange={(e) => setForm({ ...form, expiryMonth: Number(e.target.value) })}>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{pad(m)}</option>)}
                </select>
              </div>
              <div>
                <label className={LABEL} htmlFor="card-year">Expiry year</label>
                <select id="card-year" className={FIELD} value={form.expiryYear} onChange={(e) => setForm({ ...form, expiryYear: Number(e.target.value) })}>
                  {years.map((y) => <option key={y}>{y}</option>)}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => { setAdding(false); setForm(blank); setTrimmed(false); }} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>
              <button type="submit" disabled={saving || form.last4.length !== 4} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">{saving ? 'Saving…' : 'Save card'}</button>
            </div>
          </form>
        ) : (
          <button type="button" onClick={() => setAdding(true)} disabled={full || cards === null} title={full ? `At most ${MAX_CARDS} cards` : undefined}
            className="mt-4 w-full flex items-center justify-center gap-2 px-4 py-2 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-600 dark:text-gray-400 hover:border-blue-400 hover:text-blue-500 disabled:opacity-60 disabled:hover:border-gray-300">
            <PlusIcon className="w-4 h-4" />{full ? `At most ${MAX_CARDS} cards. Remove one to add another.` : 'Add a card'}
          </button>
        )}
      </div>
    </div>
  );
};

export default GuestCards;
