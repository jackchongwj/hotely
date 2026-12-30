import { SkeletonCalendarRows, SkeletonList, SkeletonRegion } from '../common/Skeleton';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PlusIcon } from 'lucide-react';
import { rateApi, roomApi, RatePlan, Rate, RoomDetail, RoomPackage } from '../../services/api';
import { reportError } from '../../lib/toast';
import { useAuth } from '../../context/AuthContext';
import EmptyState from '../common/EmptyState';
import PlanPanel from './PlanPanel';
import PackagesPanel from './PackagesPanel';
import RoomTypesPanel from './RoomTypesPanel';
import PriceCalendar from './PriceCalendar';
import PlanModal from './PlanModal';
import { KIND_LABELS } from './rateFormat';

type Tab = 'calendar' | 'plans' | 'types' | 'packages';
const TABS: Tab[] = ['calendar', 'plans', 'types', 'packages'];

/** How rooms are priced: rate plans with seasonal rates and stay restrictions, and the packages sold with them. */
const RatesPage = () => {
  const isAdmin = useAuth().user?.role === 'Administrator';
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') as Tab | null;
  const tab: Tab = asked && TABS.includes(asked) ? asked : 'calendar';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const [loadingTypes, setLoadingTypes] = useState(true);
  const [plans, setPlans] = useState<RatePlan[] | null>(null);
  const [packages, setPackages] = useState<RoomPackage[]>([]);
  const [roomTypes, setRoomTypes] = useState<RoomDetail[]>([]);
  const [allRates, setAllRates] = useState<Rate[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [planModal, setPlanModal] = useState<{ plan: RatePlan | null } | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, k, t] = await Promise.all([rateApi.plans(), rateApi.packages(), roomApi.getTypes()]);
      setPlans(p.plans); setPackages(k.packages); setRoomTypes(t.roomDetails);
      setAllRates((await Promise.all(p.plans.map((x) => rateApi.rates(x._id)))).flatMap((r) => r.rates));
      setSelected((cur) => (cur && p.plans.some((x) => x._id === cur) ? cur : (p.plans.find((x) => x.isDefault) ?? p.plans[0])?._id ?? null));
    } catch (err) { reportError(err); setPlans([]); } finally { setLoadingTypes(false); }
  }, []);
  // Rates are edited on other tabs, so what these tabs show is refreshed each time they are opened.
  useEffect(() => { if (isAdmin) load(); }, [load, isAdmin, tab]);

  if (!isAdmin) return <div><EmptyState message="Only administrators can change rates and packages." /></div>;

  const plan = plans?.find((p) => p._id === selected) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-800 dark:text-gray-100">Room Rates</h1>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            What each room type costs under each rate plan, and what is sold with it. A booking keeps the price it was made at when a rate changes later.
          </p>
        </div>
        {tab === 'plans' && (
          <button type="button" onClick={() => setPlanModal({ plan: null })} className="inline-flex items-center gap-1 px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium"><PlusIcon className="h-4 w-4" aria-hidden />New rate plan</button>
        )}
      </div>

      <div className="border-b dark:border-gray-700 flex gap-6" role="tablist">
        {([['calendar', 'Price calendar'], ['plans', 'Rate plans'], ['types', 'Room types'], ['packages', 'Packages']] as const).map(([id, text]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`pb-3 -mb-px text-sm font-medium border-b-2 ${tab === id ? 'border-blue-600 text-blue-600 dark:text-blue-400 dark:border-blue-400' : 'border-transparent text-gray-600 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}>
            {text}
          </button>
        ))}
      </div>

      {loadingTypes && (tab === 'calendar' || tab === 'packages') ? (
        <SkeletonRegion label="Loading rates" className="bg-white dark:bg-gray-800 rounded-lg shadow"><SkeletonCalendarRows rows={6} /></SkeletonRegion>
      ) : tab === 'calendar' ? <PriceCalendar plans={plans ?? []} roomTypes={roomTypes} rates={allRates} onChanged={load} /> : tab === 'types' ? <RoomTypesPanel types={roomTypes} plans={plans ?? []} rates={allRates} loading={loadingTypes} onChanged={load} /> : tab === 'packages' ? <PackagesPanel packages={packages} onChanged={load} /> : (
        <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
          <nav aria-label="Rate plans" className="space-y-1">
            {plans === null && <SkeletonRegion label="Loading rate plans"><SkeletonList n={4} lead={false} trail={false} /></SkeletonRegion>}
            {plans?.map((p) => (
              <button key={p._id} type="button" onClick={() => setSelected(p._id)} aria-current={p._id === selected}
                className={`w-full text-left rounded-md px-3 py-2 border ${p._id === selected ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20' : 'border-transparent hover:bg-gray-100 dark:hover:bg-gray-800'}`}>
                <span className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-gray-800 dark:text-gray-100">{p.code}</span>
                  <span className="text-xs text-gray-600 dark:text-gray-400">{p.isDefault ? 'Default' : !p.active ? 'Off' : KIND_LABELS[p.kind]}</span>
                </span>
                <span className={`block text-sm truncate ${p.active ? 'text-gray-600 dark:text-gray-300' : 'text-gray-500 dark:text-gray-400'}`}>{p.name}</span>
              </button>
            ))}
          </nav>
          {plan && <PlanPanel key={plan._id} plan={plan} roomTypes={roomTypes} packages={packages} onPlanChanged={load} onEdit={() => setPlanModal({ plan })} />}
        </div>
      )}

      {planModal && <PlanModal plan={planModal.plan} onClose={() => setPlanModal(null)} onSaved={(saved) => { setPlanModal(null); setSelected(saved._id); load(); }} />}
    </div>
  );
};

export default RatesPage;
