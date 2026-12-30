import { useMemo, useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { Rate, RatePlan, RoomDetail } from '../../services/api';
import { useCurrency } from '../../context/CurrencyContext';
import { addDays, dayKey, pickRate, weekdayOf } from '../../lib/ratePricing';
import EmptyState from '../common/EmptyState';
import SeasonModal from './SeasonModal';
import { DAY_NAMES, seasonKey } from './rateFormat';

const DAYS = 14;
const th = 'px-1 py-2 text-center font-normal text-xs text-gray-600 dark:text-gray-400';

type Kind = 'standard' | 'higher' | 'lower' | 'closed' | 'none';
const KIND_STYLE: Record<Kind, string> = {
  standard: 'text-gray-800 dark:text-gray-100',
  higher: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  lower: 'bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-100',
  closed: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200 line-through',
  none: 'text-gray-300 dark:text-gray-600',
};

const dayHeading = (key: string) => {
  const d = new Date(`${key}T00:00:00Z`);
  return { name: DAY_NAMES[weekdayOf(key)], num: d.getUTCDate(), month: d.toLocaleDateString('en-MY', { month: 'short', timeZone: 'UTC' }) };
};

/** What each room type costs on each day under one rate plan, so seasons, weekends and stop-sales can be read at a glance. */
const PriceCalendar = ({ plans, roomTypes, rates, onChanged }: { plans: RatePlan[]; roomTypes: RoomDetail[]; rates: Rate[]; onChanged: () => void }) => {
  const { money } = useCurrency();
  const today = dayKey(Date.now());
  const [start, setStart] = useState(today);
  const [planId, setPlanId] = useState('');
  const [edit, setEdit] = useState<{ season: Rate[] | null; date: string } | null>(null);

  const usable = plans.filter((p) => p.active || p.isDefault);
  const plan = usable.find((p) => p._id === planId) ?? usable.find((p) => p.isDefault) ?? usable[0];
  const days = useMemo(() => Array.from({ length: DAYS }, (_, i) => addDays(start, i)), [start]);

  if (!plan) return <EmptyState message="No rate plans yet." />;
  if (roomTypes.length === 0) return <EmptyState message="Add a room type first, then its prices appear here." />;

  const cell = (type: RoomDetail, date: string) => {
    const covering = pickRate(rates.filter((r) => r.ratePlanId === plan._id && r.roomTypeId === type._id), date);
    if (!covering) return plan.isDefault ? { kind: 'standard' as Kind, price: type.price, rate: null } : { kind: 'none' as Kind, price: null, rate: null };
    const kind: Kind = covering.closed ? 'closed' : covering.price > type.price ? 'higher' : covering.price < type.price ? 'lower' : 'standard';
    return { kind, price: covering.price, rate: covering };
  };

  const seasonOf = (rate: Rate | null) => (rate ? rates.filter((r) => r.ratePlanId === plan._id && seasonKey(r) === seasonKey(rate)) : null);

  const notes = (r: Rate | null) => [
    r?.closed && 'closed to sale', r?.closedToArrival && 'no arrivals', r?.closedToDeparture && 'no departures',
    r?.minLos && `${r.minLos}+ nights`, r?.maxLos && `up to ${r.maxLos} nights`,
  ].filter(Boolean).join(', ');

  const first = dayHeading(days[0]);
  const last = dayHeading(days[DAYS - 1]);

  return (
    <section className="bg-white dark:bg-gray-800 rounded-lg shadow" aria-label="Price calendar">
      <div className="px-6 py-4 border-b dark:border-gray-700 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-gray-800 dark:text-gray-100">Price calendar</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">The nightly price for two adults. Click a day to change the season that covers it, or to add one.</p>
        </div>
        <label className="text-sm text-gray-600 dark:text-gray-300">Rate plan{' '}
          <select className="ml-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1 px-2 text-sm" value={plan._id} onChange={(e) => setPlanId(e.target.value)}>
            {usable.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.code})</option>)}
          </select>
        </label>
      </div>

      <div className="px-6 py-3 flex flex-wrap items-center justify-between gap-3 border-b dark:border-gray-700">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setStart(addDays(start, -7))} aria-label="Earlier" className="p-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"><ChevronLeftIcon className="h-4 w-4" /></button>
          <button type="button" onClick={() => setStart(today)} className="px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">Today</button>
          <button type="button" onClick={() => setStart(addDays(start, 7))} aria-label="Later" className="p-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"><ChevronRightIcon className="h-4 w-4" /></button>
          <span className="ml-2 text-sm text-gray-600 dark:text-gray-300">{first.num} {first.month} to {last.num} {last.month}</span>
        </div>
        <ul className="flex flex-wrap items-center gap-3 text-xs text-gray-600 dark:text-gray-300" aria-label="Key">
          {([['standard', 'Standard'], ['higher', 'Above standard'], ['lower', 'Below standard'], ['closed', 'Closed'], ['none', 'Not offered']] as [Kind, string][]).map(([k, text]) => (
            <li key={k} className="flex items-center gap-1.5"><span className={`inline-block h-4 w-6 rounded border border-gray-200 dark:border-gray-600 ${KIND_STYLE[k].split(' ').filter((c) => c.startsWith('bg-') || c.startsWith('dark:bg-')).join(' ')}`} aria-hidden />{text}</li>
          ))}
        </ul>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse" style={{ minWidth: '56rem' }}>
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-white dark:bg-gray-800 px-6 py-2 text-left font-normal text-xs uppercase text-gray-600 dark:text-gray-400">Room type</th>
              {days.map((d) => {
                const h = dayHeading(d);
                return (
                  <th key={d} scope="col" className={`${th} ${d === today ? 'text-blue-600 dark:text-blue-400 font-semibold' : ''}`}>
                    <span className="block">{h.name}</span>
                    <span className="block text-sm text-gray-800 dark:text-gray-100">{h.num}</span>
                    <span className="block h-4">{h.num === 1 || d === days[0] ? h.month : ''}</span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {roomTypes.map((t) => (
              <tr key={t._id} className="border-t border-gray-100 dark:border-gray-700">
                <th scope="row" className="sticky left-0 z-10 bg-white dark:bg-gray-800 px-6 py-1 text-left font-medium text-gray-800 dark:text-gray-100 whitespace-nowrap">{t.name}</th>
                {days.map((d) => {
                  const c = cell(t, d);
                  const note = notes(c.rate);
                  return (
                    <td key={d} className="p-0.5">
                      <button type="button" onClick={() => setEdit({ season: seasonOf(c.rate), date: d })}
                        title={`${t.name}, ${d}: ${c.price == null ? 'not offered' : money(c.price, true)}${note ? ` (${note})` : ''}`}
                        className={`relative w-full rounded px-1 py-2 text-center text-xs font-medium hover:ring-2 hover:ring-blue-400 ${KIND_STYLE[c.kind]}`}>
                        {c.price == null ? '·' : money(c.price)}
                        {c.rate && (c.rate.closedToArrival || c.rate.closedToDeparture || c.rate.minLos || c.rate.maxLos) && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-blue-500" aria-hidden />}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="px-6 py-3 text-xs text-gray-600 dark:text-gray-400 border-t dark:border-gray-700">A blue dot marks a day with a stay or arrival restriction. Hover a day to read it.</p>

      {edit && (
        <SeasonModal planId={plan._id} season={edit.season} roomTypes={roomTypes} defaultDate={edit.date}
          onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />
      )}
    </section>
  );
};

export default PriceCalendar;
