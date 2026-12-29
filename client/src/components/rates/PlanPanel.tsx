import { useCallback, useEffect, useMemo, useState } from 'react';
import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { rateApi, Rate, RatePlan, RoomDetail, RoomPackage } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';
import { confirm } from '../../lib/confirm';
import { useCurrency } from '../../context/CurrencyContext';
import EmptyState from '../common/EmptyState';
import { SkeletonTableRows } from '../common/Skeleton';
import RateModal from './RateModal';
import { dateRange, daysText, stayText, restrictionsOf, POSTING_LABELS } from './rateFormat';

const th = 'px-6 py-2 text-left font-medium';
const field = 'border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1 px-2 text-sm';

/** One rate plan: its rates by room type, and the packages it includes. */
const PlanPanel = ({ plan, roomTypes, packages, onPlanChanged, onEdit }: {
  plan: RatePlan; roomTypes: RoomDetail[]; packages: RoomPackage[]; onPlanChanged: () => void; onEdit: () => void;
}) => {
  const { money } = useCurrency();
  const [rates, setRates] = useState<Rate[] | null>(null);
  const [roomType, setRoomType] = useState('');
  const [modal, setModal] = useState<{ rate: Rate | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setRates(null);
    rateApi.rates(plan._id).then(({ rates }) => setRates(rates)).catch((err) => { reportError(err); setRates([]); });
  }, [plan._id]);
  useEffect(load, [load]);

  const typeName = useMemo(() => new Map(roomTypes.map((t) => [t._id, t.name])), [roomTypes]);
  const shown = (rates ?? []).filter((r) => !roomType || r.roomTypeId === roomType);

  const removeRate = async (rate: Rate) => {
    if (!await confirm(`${typeName.get(rate.roomTypeId) ?? 'This room type'}, ${dateRange(rate.validFrom, rate.validTo)}. Stays already booked keep the price they were sold at.`, { title: 'Delete this rate?', confirmLabel: 'Delete', danger: true })) return;
    try { await rateApi.deleteRate(rate._id); toastSuccess('Rate deleted'); load(); } catch (err) { reportError(err); }
  };

  const toggleActive = async () => {
    setBusy(true);
    try { await rateApi.updatePlan(plan._id, { active: !plan.active }); toastSuccess(plan.active ? `${plan.code} switched off` : `${plan.code} switched on`); onPlanChanged(); } catch (err) { reportError(err); } finally { setBusy(false); }
  };

  const removePlan = async () => {
    if (!await confirm('Its rates and package choices are deleted. A plan that has bookings cannot be deleted; switch it off instead.', { title: `Delete ${plan.code}?`, confirmLabel: 'Delete', danger: true })) return;
    try { await rateApi.deletePlan(plan._id); toastSuccess('Rate plan deleted'); onPlanChanged(); } catch (err) { reportError(err); }
  };

  const togglePackage = async (id: string) => {
    const next = plan.packageIds.includes(id) ? plan.packageIds.filter((p) => p !== id) : [...plan.packageIds, id];
    setBusy(true);
    try { await rateApi.setPlanPackages(plan._id, next); onPlanChanged(); } catch (err) { reportError(err); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-gray-800 rounded-lg shadow" aria-label={`${plan.code} rates`}>
        <div className="px-6 py-4 border-b dark:border-gray-700 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-gray-800 dark:text-gray-100">{plan.name} <span className="ml-1 font-mono text-xs text-gray-500">{plan.code}</span></h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {plan.isDefault ? 'Used when a booking names no plan. A night with no rate here is charged at the room type\'s standard price.' : plan.description || 'Nights with no rate in this plan cannot be sold under it.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onEdit} className="inline-flex items-center gap-1 px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"><PencilIcon className="h-3.5 w-3.5" aria-hidden />Edit</button>
            {!plan.isDefault && (
              <>
                <button type="button" onClick={toggleActive} disabled={busy} className="px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-60">{plan.active ? 'Switch off' : 'Switch on'}</button>
                <button type="button" onClick={removePlan} className="px-3 py-1.5 border border-red-200 dark:border-red-900 rounded-md text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20">Delete</button>
              </>
            )}
          </div>
        </div>

        <div className="px-6 py-3 flex flex-wrap items-center justify-between gap-3 border-b dark:border-gray-700">
          <label className="text-sm text-gray-600 dark:text-gray-300">Room type{' '}
            <select className={`${field} ml-2`} value={roomType} onChange={(e) => setRoomType(e.target.value)}>
              <option value="">All</option>
              {roomTypes.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => setModal({ rate: null })} disabled={roomTypes.length === 0} className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-md text-sm font-medium"><PlusIcon className="h-4 w-4" aria-hidden />Add rate</button>
        </div>

        {rates && shown.length === 0 ? (
          <div className="px-6 py-8"><EmptyState message={plan.isDefault ? 'No dated rates. Every room type is sold at its standard price. Add a rate for a season or a weekend.' : 'This plan has no rates, so nothing can be sold under it yet.'} /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-gray-500 dark:text-gray-400 uppercase"><tr>{['Room type', 'Dates', 'Days', 'Per night', 'Extra adult', 'Stay', 'Restrictions', ''].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {!rates ? <SkeletonTableRows rows={3} cols={8} /> : shown.map((r) => (
                  <tr key={r._id}>
                    <td className="px-6 py-2">{typeName.get(r.roomTypeId) ?? '—'}</td>
                    <td className="px-6 py-2 whitespace-nowrap">{dateRange(r.validFrom, r.validTo)}</td>
                    <td className="px-6 py-2 whitespace-nowrap text-gray-500 dark:text-gray-400">{daysText(r.daysOfWeek)}</td>
                    <td className="px-6 py-2 font-medium">{money(r.price, true)}</td>
                    <td className="px-6 py-2 text-gray-500 dark:text-gray-400">{r.extraAdult != null ? money(r.extraAdult, true) : '—'}</td>
                    <td className="px-6 py-2 text-gray-500 dark:text-gray-400 whitespace-nowrap">{stayText(r)}</td>
                    <td className="px-6 py-2">{restrictionsOf(r).map((t) => <span key={t} className="mr-1 inline-block rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 px-2 py-0.5 text-xs">{t}</span>)}</td>
                    <td className="px-6 py-2 text-right whitespace-nowrap">
                      <button type="button" onClick={() => setModal({ rate: r })} aria-label="Change rate" className="p-1 text-gray-400 hover:text-blue-600"><PencilIcon className="h-4 w-4" /></button>
                      <button type="button" onClick={() => removeRate(r)} aria-label="Delete rate" className="p-1 text-gray-400 hover:text-red-600"><Trash2Icon className="h-4 w-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white dark:bg-gray-800 rounded-lg shadow px-6 py-4" aria-label={`${plan.code} packages`}>
        <h3 className="text-base font-medium text-gray-800 dark:text-gray-100">Included with this plan</h3>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Each one is added to the guest's invoice on top of the room rate.</p>
        {packages.length === 0 ? (
          <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">No packages exist yet. Add some in the Packages tab.</p>
        ) : (
          <ul className="mt-3 divide-y divide-gray-100 dark:divide-gray-700">
            {packages.map((p) => (
              <li key={p._id}>
                <label className="flex items-center justify-between gap-3 py-2 text-sm cursor-pointer">
                  <span className="flex items-center gap-3">
                    <input type="checkbox" checked={plan.packageIds.includes(p._id)} disabled={busy} onChange={() => togglePackage(p._id)} />
                    <span className="text-gray-800 dark:text-gray-100">{p.name}</span>
                  </span>
                  <span className="text-gray-500 dark:text-gray-400">{money(p.price, true)} {POSTING_LABELS[p.posting]}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>

      {modal && (
        <RateModal planId={plan._id} rate={modal.rate} roomTypes={roomTypes} defaultRoomType={roomType} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />
      )}
    </div>
  );
};

export default PlanPanel;
