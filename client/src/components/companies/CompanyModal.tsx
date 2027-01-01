import { useEffect, useState } from 'react';
import { XIcon } from 'lucide-react';
import { companyApi, rateApi, Company, CompanyType, RatePlan, RoutingRules, ROUTABLE_CATEGORIES } from '../../services/api';
import { toastSuccess } from '../../lib/toast';
import useEscapeKey from '../../hooks/useEscapeKey';

const field = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md px-3 py-2 text-sm';
const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

/** Adds a company or travel agent, or edits one. Administrators only; the page does not offer it to anyone else. */
const CompanyModal = ({ company, onClose, onSaved }: { company: Company | null; onClose: () => void; onSaved: () => void }) => {
  useEscapeKey(true, onClose);
  const [form, setForm] = useState({
    name: company?.name ?? '', type: company?.type ?? 'company' as CompanyType, regNo: company?.regNo ?? '',
    billingContact: company?.billingContact ?? '', billingEmail: company?.billingEmail ?? '', billingAddress: company?.billingAddress ?? '',
    termsDays: String(company?.termsDays ?? 30), creditLimit: company?.creditLimit == null ? '' : String(company.creditLimit),
    ratePlanId: company?.ratePlanId ?? '', commissionPct: String(company?.commissionPct ?? 0), active: company?.active ?? true,
  });
  const [rules, setRules] = useState<RoutingRules>({ room: company?.routingRules?.room ?? 'guest', categories: { ...company?.routingRules?.categories } });
  const [plans, setPlans] = useState<RatePlan[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const agent = form.type === 'travel_agent';

  useEffect(() => { rateApi.plans().then(({ plans }) => setPlans(plans.filter((p) => p.active || p._id === company?.ratePlanId))).catch(() => setPlans([])); }, [company?.ratePlanId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSaving(true);
    const data = {
      name: form.name.trim(), type: form.type, regNo: form.regNo.trim(), billingContact: form.billingContact.trim(),
      billingEmail: form.billingEmail.trim(), billingAddress: form.billingAddress.trim(),
      termsDays: Number(form.termsDays), creditLimit: form.creditLimit.trim() === '' ? null : Number(form.creditLimit),
      ratePlanId: form.ratePlanId || null, commissionPct: Number(form.commissionPct), active: form.active, routingRules: rules,
    };
    try {
      if (company) await companyApi.update(company._id, data); else await companyApi.create(data);
      toastSuccess(company ? 'Company updated' : 'Company added');
      onSaved();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the company.'); } finally { setSaving(false); }
  };

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={company ? 'Edit company' : 'Add company'} className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-lg font-medium text-gray-800 dark:text-gray-100">{company ? 'Edit company' : 'Add company'}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><XIcon className="h-5 w-5" /></button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2"><label className={label} htmlFor="co-name">Name</label>
            <input id="co-name" className={field} value={form.name} onChange={(e) => set({ name: e.target.value })} maxLength={150} required autoFocus /></div>
          <div><label className={label} htmlFor="co-type">Type</label>
            <select id="co-type" className={field} value={form.type} onChange={(e) => set({ type: e.target.value as CompanyType })}>
              <option value="company">Company</option><option value="travel_agent">Travel agent</option>
            </select></div>
          <div><label className={label} htmlFor="co-reg">Registration no.</label>
            <input id="co-reg" className={field} value={form.regNo} onChange={(e) => set({ regNo: e.target.value })} maxLength={40} /></div>
          <div><label className={label} htmlFor="co-contact">Billing contact</label>
            <input id="co-contact" className={field} value={form.billingContact} onChange={(e) => set({ billingContact: e.target.value })} maxLength={120} /></div>
          <div><label className={label} htmlFor="co-email">Billing email</label>
            <input id="co-email" type="email" className={field} value={form.billingEmail} onChange={(e) => set({ billingEmail: e.target.value })} /></div>
          <div className="sm:col-span-3"><label className={label} htmlFor="co-address">Billing address</label>
            <textarea id="co-address" rows={2} className={field} value={form.billingAddress} onChange={(e) => set({ billingAddress: e.target.value })} maxLength={300} /></div>
        </div>

        <fieldset className="border-t dark:border-gray-700 pt-4">
          <legend className="text-sm font-medium text-gray-800 dark:text-gray-100 pr-2">Terms</legend>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div><label className={label} htmlFor="co-terms">Payment terms (days)</label>
              <input id="co-terms" type="number" min={0} max={365} step={1} className={field} value={form.termsDays} onChange={(e) => set({ termsDays: e.target.value })} required /></div>
            <div><label className={label} htmlFor="co-credit">Credit limit</label>
              <input id="co-credit" type="number" min={0} step="0.01" className={field} value={form.creditLimit} onChange={(e) => set({ creditLimit: e.target.value })} placeholder="No limit" />
              <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">Only warns when it is passed.</p></div>
            <div><label className={label} htmlFor="co-commission">Commission %</label>
              <input id="co-commission" type="number" min={0} max={100} step="0.01" className={field} value={form.commissionPct} onChange={(e) => set({ commissionPct: e.target.value })} disabled={!agent} />
              {!agent && <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">Travel agents only.</p>}</div>
            <div className="sm:col-span-3"><label className={label} htmlFor="co-plan">Default rate plan</label>
              <select id="co-plan" className={field} value={form.ratePlanId} onChange={(e) => set({ ratePlanId: e.target.value })}>
                <option value="">None: the standard rate</option>
                {plans.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.code})</option>)}
              </select>
              <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">Chosen for new bookings made for this company. You can still pick another plan.</p></div>
          </div>
        </fieldset>

        <fieldset className="border-t dark:border-gray-700 pt-4">
          <legend className="text-sm font-medium text-gray-800 dark:text-gray-100 pr-2">Who pays what</legend>
          <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">Applied to stays booked to this company: the room when the guest checks in, and each extra as it is posted. Changing it never moves charges already on a bill.</p>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div><label className={label} htmlFor="co-route-room">Room and taxes</label>
              <select id="co-route-room" className={field} value={rules.room} onChange={(e) => setRules((r) => ({ ...r, room: e.target.value as 'company' | 'guest' }))}>
                <option value="guest">Guest pays</option><option value="company">Company pays</option>
              </select></div>
            {ROUTABLE_CATEGORIES.map((cat) => (
              <div key={cat}><label className={label} htmlFor={`co-route-${cat}`}>{cat}</label>
                <select id={`co-route-${cat}`} className={field} value={rules.categories[cat] ?? 'guest'} onChange={(e) => setRules((r) => ({ ...r, categories: { ...r.categories, [cat]: e.target.value as 'company' | 'guest' } }))}>
                  <option value="guest">Guest pays</option><option value="company">Company pays</option>
                </select></div>
            ))}
          </div>
        </fieldset>

        {company && (
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input type="checkbox" checked={form.active} onChange={(e) => set({ active: e.target.checked })} className="h-4 w-4 rounded border-gray-300" />
            Active (can take new bookings)
          </label>
        )}

        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-md text-sm font-medium">{saving ? 'Saving…' : company ? 'Save' : 'Add company'}</button>
        </div>
      </form>
    </div>
  );
};

export default CompanyModal;
