import { useState } from 'react';
import { XIcon } from 'lucide-react';
import { rateApi, RatePlan, RatePlanKind } from '../../services/api';
import { KIND_LABELS } from './rateFormat';
import { toastSuccess } from '../../lib/toast';
import useEscapeKey from '../../hooks/useEscapeKey';

const field = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md px-3 py-2 text-sm';
const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

/** Creates a rate plan, or renames one. The default plan keeps its code and kind. */
const PlanModal = ({ plan, onClose, onSaved }: { plan: RatePlan | null; onClose: () => void; onSaved: (plan: RatePlan) => void }) => {
  useEscapeKey(true, onClose);
  const [form, setForm] = useState({ code: plan?.code ?? '', name: plan?.name ?? '', kind: plan?.kind ?? 'public' as RatePlanKind, description: plan?.description ?? '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setSaving(true);
    try {
      const { plan: saved } = plan
        ? await rateApi.updatePlan(plan._id, plan.isDefault ? { name: form.name, description: form.description } : form)
        : await rateApi.createPlan(form);
      toastSuccess(plan ? 'Rate plan updated' : 'Rate plan created');
      onSaved(saved);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the plan.'); } finally { setSaving(false); }
  };

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={plan ? 'Edit rate plan' : 'New rate plan'} className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-lg font-medium text-gray-800 dark:text-gray-100">{plan ? 'Edit rate plan' : 'New rate plan'}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><XIcon className="h-5 w-5" /></button>
        </div>
        <div className="grid grid-cols-3 gap-4">
          <div className="col-span-1"><label className={label} htmlFor="plan-code">Code</label>
            <input id="plan-code" className={`${field} uppercase`} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} disabled={plan?.isDefault} maxLength={20} placeholder="CORP" required /></div>
          <div className="col-span-2"><label className={label} htmlFor="plan-name">Name</label>
            <input id="plan-name" className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={60} placeholder="Corporate rate" required /></div>
        </div>
        {!plan?.isDefault && (
          <div><label className={label} htmlFor="plan-kind">Kind</label>
            <select id="plan-kind" className={field} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as RatePlanKind })}>
              {(Object.keys(KIND_LABELS) as RatePlanKind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
            </select></div>
        )}
        <div><label className={label} htmlFor="plan-desc">Note for staff</label>
          <input id="plan-desc" className={field} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={200} placeholder="Who it is for" /></div>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-md text-sm font-medium">{saving ? 'Saving…' : plan ? 'Save' : 'Create plan'}</button>
        </div>
      </form>
    </div>
  );
};

export default PlanModal;
