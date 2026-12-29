import { useState } from 'react';
import { XIcon } from 'lucide-react';
import { rateApi, Rate, RateInput, RoomDetail } from '../../services/api';
import { toastSuccess } from '../../lib/toast';
import useEscapeKey from '../../hooks/useEscapeKey';
import { DAY_NAMES } from './rateFormat';

const field = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md px-3 py-2 text-sm';
const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';
const ORDER = [1, 2, 3, 4, 5, 6, 0];

const numberOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

/** Adds or changes one rate: a price for a room type over a range of dates and weekdays, with its restrictions. */
const RateModal = ({ planId, rate, roomTypes, defaultRoomType, onClose, onSaved }: {
  planId: string; rate: Rate | null; roomTypes: RoomDetail[]; defaultRoomType: string; onClose: () => void; onSaved: () => void;
}) => {
  useEscapeKey(true, onClose);
  const [form, setForm] = useState({
    roomTypeId: rate?.roomTypeId ?? defaultRoomType ?? roomTypes[0]?._id ?? '',
    validFrom: rate?.validFrom ?? '', validTo: rate?.validTo ?? '',
    price: rate ? String(rate.price) : '', extraAdult: rate?.extraAdult != null ? String(rate.extraAdult) : '',
    minLos: rate?.minLos != null ? String(rate.minLos) : '', maxLos: rate?.maxLos != null ? String(rate.maxLos) : '',
    closed: rate?.closed ?? false, closedToArrival: rate?.closedToArrival ?? false, closedToDeparture: rate?.closedToDeparture ?? false,
  });
  const [days, setDays] = useState<number[]>(rate?.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (days.length === 0) { setError('Choose at least one day of the week.'); return; }
    const body: RateInput = {
      roomTypeId: form.roomTypeId, validFrom: form.validFrom, validTo: form.validTo || form.validFrom,
      price: Number(form.price), extraAdult: numberOrNull(form.extraAdult), daysOfWeek: days,
      minLos: numberOrNull(form.minLos), maxLos: numberOrNull(form.maxLos),
      closed: form.closed, closedToArrival: form.closedToArrival, closedToDeparture: form.closedToDeparture,
    };
    setSaving(true);
    try {
      if (rate) await rateApi.updateRate(rate._id, body); else await rateApi.createRate(planId, body);
      toastSuccess(rate ? 'Rate updated' : 'Rate added');
      onSaved();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the rate.'); } finally { setSaving(false); }
  };

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={rate ? 'Change rate' : 'Add rate'}
        className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto scrollbar-hide space-y-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-lg font-medium text-gray-800 dark:text-gray-100">{rate ? 'Change rate' : 'Add rate'}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><XIcon className="h-5 w-5" /></button>
        </div>
        <p className="text-sm text-gray-500 dark:text-gray-400">Where rates overlap, the one covering the fewest days wins, so a short peak season can sit on top of a full-year rate.</p>

        <div>
          <label className={label} htmlFor="rate-room">Room type</label>
          <select id="rate-room" className={field} value={form.roomTypeId} onChange={(e) => set({ roomTypeId: e.target.value })} required>
            {roomTypes.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div><label className={label} htmlFor="rate-from">From</label><input id="rate-from" type="date" className={field} value={form.validFrom} onChange={(e) => set({ validFrom: e.target.value })} required /></div>
          <div><label className={label} htmlFor="rate-to">To (including)</label><input id="rate-to" type="date" className={field} min={form.validFrom} value={form.validTo} onChange={(e) => set({ validTo: e.target.value })} placeholder="Same day" /></div>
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

        <div className="grid grid-cols-2 gap-4">
          <div><label className={label} htmlFor="rate-price">Price per night</label><input id="rate-price" type="number" min="0" step="0.01" className={field} value={form.price} onChange={(e) => set({ price: e.target.value })} required /></div>
          <div><label className={label} htmlFor="rate-extra">Each extra adult</label><input id="rate-extra" type="number" min="0" step="0.01" className={field} value={form.extraAdult} onChange={(e) => set({ extraAdult: e.target.value })} placeholder="None" /></div>
          <div><label className={label} htmlFor="rate-min">Fewest nights</label><input id="rate-min" type="number" min="1" step="1" className={field} value={form.minLos} onChange={(e) => set({ minLos: e.target.value })} placeholder="No minimum" /></div>
          <div><label className={label} htmlFor="rate-max">Most nights</label><input id="rate-max" type="number" min="1" step="1" className={field} value={form.maxLos} onChange={(e) => set({ maxLos: e.target.value })} placeholder="No maximum" /></div>
        </div>
        <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">Two adults are included in the price. Stay length is taken from the arrival night.</p>

        <fieldset>
          <legend className={label}>Stop sales</legend>
          <div className="space-y-1.5 text-sm text-gray-700 dark:text-gray-300">
            {([['closed', 'Closed: no night in this range can be sold'], ['closedToArrival', 'No arrivals: guests cannot check in on these days'], ['closedToDeparture', 'No departures: guests cannot check out on these days']] as const).map(([key, text]) => (
              <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={form[key]} onChange={(e) => set({ [key]: e.target.checked })} />{text}</label>
            ))}
          </div>
        </fieldset>

        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-md text-sm font-medium">{saving ? 'Saving…' : rate ? 'Save rate' : 'Add rate'}</button>
        </div>
      </form>
    </div>
  );
};

export default RateModal;
