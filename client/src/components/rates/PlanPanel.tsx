import { useCallback, useEffect, useState } from 'react';
import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { rateApi, Rate, RatePlan, RoomDetail, RoomPackage } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';
import { confirm } from '../../lib/confirm';
import { useCurrency } from '../../context/CurrencyContext';
import EmptyState from '../common/EmptyState';
import { SkeletonTableRows } from '../common/Skeleton';
import SeasonModal from './SeasonModal';
import { dateRange, daysText, stayText, restrictionsOf, groupSeasons, POSTING_LABELS } from './rateFormat';

const th = 'px-4 py-2 text-left font-medium';

/** One rate plan: its rates by room type, and the packages it includes. */
const PlanPanel = ({ plan, roomTypes, packages, onPlanChanged, onEdit }: {
  plan: RatePlan; roomTypes: RoomDetail[]; packages: RoomPackage[]; onPlanChanged: () => void; onEdit: () => void;
}) => {
  const { money } = useCurrency();
  const [rates, setRates] = useState<Rate[] | null>(null);
  const [modal, setModal] = useState<{ season: Rate[] | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setRates(null);
    rateApi.rates(plan._id).then(({ rates }) => setRates(rates)).catch((err) => { reportError(err); setRates([]); });
  }, [plan._id]);
  useEffect(load, [load]);

  const seasons = groupSeasons(rates ?? []);

  const removeSeason = async (season: Rate[]) => {
    const { validFrom, validTo } = season[0];
    if (!await confirm(`${dateRange(validFrom, validTo)}, ${season.length} room type${season.length === 1 ? '' : 's'}. Stays already booked keep the price they were sold at.`, { title: 'Delete this season?', confirmLabel: 'Delete', danger: true })) return;
    try { await Promise.all(season.map((r) => rateApi.deleteRate(r._id))); toastSuccess('Season deleted'); load(); } catch (err) { reportError(err); load(); }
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
    <div className="min-w-0 space-y-6">
      <section className="bg-white dark:bg-gray-800 rounded-lg shadow" aria-label={`${plan.code} rates`}>
        <div className="px-6 py-4 border-b dark:border-gray-700 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-medium text-gray-800 dark:text-gray-100">{plan.name} <span className="ml-1 font-mono text-xs text-gray-600 dark:text-gray-400">{plan.code}</span></h2>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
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

        <div className="px-6 py-3 flex items-center justify-between gap-3 border-b dark:border-gray-700">
          <p className="text-sm text-gray-600 dark:text-gray-400">Each row is a season: its dates and days, with a price for each room type.</p>
          <button type="button" onClick={() => setModal({ season: null })} disabled={roomTypes.length === 0} className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-md text-sm font-medium whitespace-nowrap"><PlusIcon className="h-4 w-4" aria-hidden />Add season</button>
        </div>

        {rates && seasons.length === 0 ? (
          <div className="px-6 py-8"><EmptyState message={plan.isDefault ? 'No seasons. Every room type is sold at its standard price. Add a season for a peak period or a weekend.' : 'This plan has no seasons, so nothing can be sold under it yet.'} /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-gray-600 dark:text-gray-400 uppercase">
                <tr>
                  {['Dates', 'Days', 'Stay', 'Restrictions'].map((h) => <th key={h} className={th}>{h}</th>)}
                  {roomTypes.map((t) => <th key={t._id} className={`${th} text-right`}>{t.name}</th>)}
                  <th className={th} />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {!rates ? <SkeletonTableRows rows={3} cols={5 + roomTypes.length} /> : seasons.map((season) => {
                  const [first] = season;
                  return (
                    <tr key={first._id}>
                      <td className="px-4 py-2 whitespace-nowrap">{dateRange(first.validFrom, first.validTo)}</td>
                      <td className="px-4 py-2 whitespace-nowrap text-gray-600 dark:text-gray-400">{daysText(first.daysOfWeek)}</td>
                      <td className="px-4 py-2 whitespace-nowrap text-gray-600 dark:text-gray-400">{stayText(first)}</td>
                      <td className="px-4 py-2">{restrictionsOf(first).map((t) => <span key={t} className="mr-1 inline-block rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 px-2 py-0.5 text-xs">{t}</span>)}</td>
                      {roomTypes.map((t) => {
                        const rate = season.find((r) => r.roomTypeId === t._id);
                        return <td key={t._id} className="px-4 py-2 text-right font-medium">{rate ? money(rate.price, true) : <span className="font-normal text-gray-300 dark:text-gray-600">·</span>}</td>;
                      })}
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <button type="button" onClick={() => setModal({ season })} aria-label="Edit season" className="p-1 text-gray-500 dark:text-gray-400 hover:text-blue-600"><PencilIcon className="h-4 w-4" /></button>
                        <button type="button" onClick={() => removeSeason(season)} aria-label="Delete season" className="p-1 text-gray-500 dark:text-gray-400 hover:text-red-600"><Trash2Icon className="h-4 w-4" /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white dark:bg-gray-800 rounded-lg shadow px-6 py-4" aria-label={`${plan.code} packages`}>
        <h3 className="text-base font-medium text-gray-800 dark:text-gray-100">Included with this plan</h3>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">Each one is added to the guest's invoice on top of the room rate.</p>
        {packages.length === 0 ? (
          <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">No packages exist yet. Add some in the Packages tab.</p>
        ) : (
          <ul className="mt-3 divide-y divide-gray-100 dark:divide-gray-700">
            {packages.map((p) => (
              <li key={p._id}>
                <label className="flex items-center justify-between gap-3 py-2 text-sm cursor-pointer">
                  <span className="flex items-center gap-3">
                    <input type="checkbox" checked={plan.packageIds.includes(p._id)} disabled={busy} onChange={() => togglePackage(p._id)} />
                    <span className="text-gray-800 dark:text-gray-100">{p.name}</span>
                  </span>
                  <span className="text-gray-600 dark:text-gray-400">{money(p.price, true)} {POSTING_LABELS[p.posting]}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>

      {modal && (
        <SeasonModal planId={plan._id} season={modal.season} roomTypes={roomTypes} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />
      )}
    </div>
  );
};

export default PlanPanel;
