import { useState } from 'react';
import { XIcon } from 'lucide-react';
import { rateApi, Rate, RateInput, RoomDetail } from '../../services/api';
import { toastSuccess } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';
import useEscapeKey from '../../hooks/useEscapeKey';
import { DAY_NAMES } from './rateFormat';

const field = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md px-3 py-2 text-sm';
const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';
const ORDER = [1, 2, 3, 4, 5, 6, 0];

const numberOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

/**
 * Adds or changes a season: one range of dates and days with its restrictions, and a price for each room type.
 * A room type left blank is not sold under this plan for these dates.
 */
const SeasonModal = ({ planId, season, roomTypes, defaultDate = '', onClose, onSaved }: {
  planId: string; season: Rate[] | null; roomTypes: RoomDetail[]; defaultDate?: string; onClose: () => void; onSaved: () => void;
}) => {
  useEscapeKey(true, onClose);
  const { money } = useCurrency();
  const sample = season?.[0];
  const [form, setForm] = useState({
    validFrom: sample?.validFrom ?? defaultDate, validTo: sample?.validTo ?? defaultDate,
    extraAdult: sample?.extraAdult != null ? String(sample.extraAdult) : '',
    minLos: sample?.minLos != null ? String(sample.minLos) : '', maxLos: sample?.maxLos != null ? String(sample.maxLos) : '',
    closed: sample?.closed ?? false, closedToArrival: sample?.closedToArrival ?? false, closedToDeparture: sample?.closedToDeparture ?? false,
  });
  const [days, setDays] = useState<number[]>(sample?.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6]);
  const [prices, setPrices] = useState<Record<string, string>>(
    Object.fromEntries(roomTypes.map((t) => [t._id, String(season?.find((r) => r.roomTypeId === t._id)?.price ?? '')])),
  );
  const [percent, setPercent] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const fillFromStandard = () => {
    const pct = Number(percent);
    if (!Number.isFinite(pct)) return;
    setPrices(Object.fromEntries(roomTypes.map((t) => [t._id, String(Math.round(t.price * (1 + pct / 100)))])));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (days.length === 0) { setError('Choose at least one day of the week.'); return; }
    if (roomTypes.every((t) => prices[t._id].trim() === '')) { setError('Enter a price for at least one room type.'); return; }
    const shared = {
      validFrom: form.validFrom, validTo: form.validTo || form.validFrom, extraAdult: numberOrNull(form.extraAdult), daysOfWeek: days,
      minLos: numberOrNull(form.minLos), maxLos: numberOrNull(form.maxLos),
      closed: form.closed, closedToArrival: form.closedToArrival, closedToDeparture: form.closedToDeparture,
    };
    setSaving(true);
    try {
      for (const t of roomTypes) {
        const existing = season?.find((r) => r.roomTypeId === t._id);
        const text = prices[t._id].trim();
        if (existing && text === '') await rateApi.deleteRate(existing._id);
        else if (text !== '') {
          const body: RateInput = { ...shared, roomTypeId: t._id, price: Number(text) };
          if (existing) await rateApi.updateRate(existing._id, body); else await rateApi.createRate(planId, body);
        }
      }
      toastSuccess(season ? 'Season updated' : 'Season added');
      onSaved();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the season.'); } finally { setSaving(false); }
  };

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={season ? 'Edit season' : 'Add season'}
        className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto scrollbar-hide space-y-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-lg font-medium text-gray-800 dark:text-gray-100">{season ? 'Edit season' : 'Add season'}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><XIcon className="h-5 w-5" /></button>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-400">Where seasons overlap, the one covering the fewest days wins, so a short peak can sit on top of a full-year rate.</p>

        <div className="grid grid-cols-2 gap-4">
          <div><label className={label} htmlFor="rate-from">From</label><input id="rate-from" type="date" className={field} value={form.validFrom} onChange={(e) => set({ validFrom: e.target.value })} required /></div>
          <div><label className={label} htmlFor="rate-to">To (including)</label><input id="rate-to" type="date" className={field} min={form.validFrom} value={form.validTo} onChange={(e) => set({ validTo: e.target.value })} /></div>
        </div>

        <fieldset>
          <legend className={label}>Days it applies to</legend>
          <div className="flex flex-wrap gap-2">
            {ORDER.map((d) => (
              <label key={d} className={`cursor-pointer select-none rounded-md border px-3 py-1.5 text-sm ${days.includes(d) ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-200' : 'border-gray-300 text-gray-600 dark:border-gray-600 dark:text-gray-300'}`}>
                <input type="checkbox" className="sr-only" checked={days.includes(d)} onChange={() => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))} />
                {DAY_NAMES[d]}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className={label}>Price per night</legend>
          <div className="flex items-center gap-2 mb-2 text-sm text-gray-600 dark:text-gray-300">
            <span>Fill from standard prices</span>
            <input aria-label="Percent above or below standard" type="number" step="1" className="w-20 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md px-2 py-1 text-sm" value={percent} onChange={(e) => setPercent(e.target.value)} placeholder="+40" />
            <span>%</span>
            <button type="button" onClick={fillFromStandard} disabled={percent.trim() === ''} className="px-2.5 py-1 border border-gray-300 dark:border-gray-600 rounded-md text-sm hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50">Fill</button>
          </div>
          <div className="divide-y divide-gray-100 dark:divide-gray-700 rounded-md border border-gray-200 dark:border-gray-700">
            {roomTypes.map((t) => (
              <label key={t._id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="text-gray-800 dark:text-gray-100">{t.name} <span className="text-xs text-gray-600 dark:text-gray-400">standard {money(t.price)}</span></span>
                <input type="number" min="0" step="0.01" aria-label={`${t.name} price`} className="w-28 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md px-2 py-1 text-sm text-right" value={prices[t._id]} placeholder="Not sold" onChange={(e) => setPrices({ ...prices, [t._id]: e.target.value })} />
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid grid-cols-3 gap-4">
          <div><label className={label} htmlFor="rate-extra">Each extra adult</label><input id="rate-extra" type="number" min="0" step="0.01" className={field} value={form.extraAdult} onChange={(e) => set({ extraAdult: e.target.value })} placeholder="None" /></div>
          <div><label className={label} htmlFor="rate-min">Fewest nights</label><input id="rate-min" type="number" min="1" step="1" className={field} value={form.minLos} onChange={(e) => set({ minLos: e.target.value })} placeholder="Any" /></div>
          <div><label className={label} htmlFor="rate-max">Most nights</label><input id="rate-max" type="number" min="1" step="1" className={field} value={form.maxLos} onChange={(e) => set({ maxLos: e.target.value })} placeholder="Any" /></div>
        </div>
        <p className="-mt-2 text-xs text-gray-600 dark:text-gray-400">Two adults are included in the price. Stay length is taken from the arrival night.</p>

        <fieldset>
          <legend className={label}>Stop sales</legend>
          <div className="space-y-1.5 text-sm text-gray-700 dark:text-gray-300">
            {([['closed', 'Closed: no night in these dates can be sold'], ['closedToArrival', 'No arrivals: guests cannot check in on these days'], ['closedToDeparture', 'No departures: guests cannot check out on these days']] as const).map(([key, text]) => (
              <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={form[key]} onChange={(e) => set({ [key]: e.target.checked })} />{text}</label>
            ))}
          </div>
        </fieldset>

        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-md text-sm font-medium">{saving ? 'Saving…' : season ? 'Save season' : 'Add season'}</button>
        </div>
      </form>
    </div>
  );
};

export default SeasonModal;
