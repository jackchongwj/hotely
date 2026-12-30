import React, { useState } from 'react';
import { PencilIcon, Trash2Icon } from 'lucide-react';
import { rateApi, RoomPackage, PackagePosting } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';
import { confirm } from '../../lib/confirm';
import { useCurrency } from '../../context/CurrencyContext';
import EmptyState from '../common/EmptyState';
import { POSTING_LABELS } from './rateFormat';

const field = 'border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md px-3 py-2 text-sm';
const th = 'px-6 py-2 text-left font-medium';
const blank = { code: '', name: '', price: '', posting: 'per_person' as PackagePosting, taxable: true };

/** Everything sold with a room: breakfast, airport transfer. A rate plan chooses which of these it includes. */
const PackagesPanel = ({ packages, onChanged }: { packages: RoomPackage[]; onChanged: () => void }) => {
  const { money } = useCurrency();
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const startEdit = (p: RoomPackage) => { setEditing(p._id); setForm({ code: p.code, name: p.name, price: String(p.price), posting: p.posting, taxable: p.taxable }); setError(''); };
  const reset = () => { setEditing(null); setForm(blank); setError(''); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    const body = { code: form.code, name: form.name, price: Number(form.price), posting: form.posting, taxable: form.taxable };
    try {
      if (editing) await rateApi.updatePackage(editing, body); else await rateApi.createPackage(body);
      toastSuccess(editing ? 'Package updated' : 'Package added');
      reset(); onChanged();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the package.'); } finally { setBusy(false); }
  };

  const remove = async (p: RoomPackage) => {
    if (!await confirm(`${p.name} is taken off every rate plan that offers it. Invoices already created keep their lines.`, { title: `Delete ${p.name}?`, confirmLabel: 'Delete', danger: true })) return;
    try { await rateApi.deletePackage(p._id); toastSuccess('Package deleted'); if (editing === p._id) reset(); onChanged(); } catch (err) { reportError(err); }
  };

  return (
    <section className="bg-white dark:bg-gray-800 rounded-lg shadow" aria-label="Packages">
      <div className="px-6 py-4 border-b dark:border-gray-700">
        <h2 className="text-base font-medium text-gray-800 dark:text-gray-100">Packages</h2>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">Added to the invoice as their own lines. Choose which plans include each one from the plan's page.</p>
      </div>

      {packages.length === 0 ? (
        <div className="px-6 py-8"><EmptyState message="No packages yet. Add breakfast or an airport transfer below, then include it in a rate plan." /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-gray-600 dark:text-gray-400 uppercase"><tr>{['Code', 'Name', 'Price', 'Charged', 'SST', ''].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {packages.map((p) => (
                <tr key={p._id}>
                  <td className="px-6 py-2 font-mono text-xs">{p.code}</td>
                  <td className="px-6 py-2">{p.name}</td>
                  <td className="px-6 py-2 font-medium">{money(p.price, true)}</td>
                  <td className="px-6 py-2 text-gray-600 dark:text-gray-400">{POSTING_LABELS[p.posting]}</td>
                  <td className="px-6 py-2 text-gray-600 dark:text-gray-400">{p.taxable ? 'Taxed' : 'Not taxed'}</td>
                  <td className="px-6 py-2 text-right whitespace-nowrap">
                    <button type="button" onClick={() => startEdit(p)} aria-label={`Edit ${p.name}`} className="p-1 text-gray-500 dark:text-gray-400 hover:text-blue-600"><PencilIcon className="h-4 w-4" /></button>
                    <button type="button" onClick={() => remove(p)} aria-label={`Delete ${p.name}`} className="p-1 text-gray-500 dark:text-gray-400 hover:text-red-600"><Trash2Icon className="h-4 w-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form onSubmit={submit} className="px-6 pt-8 pb-4 border-t dark:border-gray-700 grid gap-3 sm:grid-cols-6 items-end">
        <p className="sm:col-span-6 text-sm font-medium text-gray-700 dark:text-gray-300">{editing ? 'Edit package' : 'Add a package'}</p>
        <label className="sm:col-span-1 text-xs text-gray-600 dark:text-gray-400">Code<input className={`${field} mt-1 w-full uppercase`} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} maxLength={20} placeholder="BKF" required /></label>
        <label className="sm:col-span-2 text-xs text-gray-600 dark:text-gray-400">Name<input className={`${field} mt-1 w-full`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={60} placeholder="Breakfast" required /></label>
        <label className="sm:col-span-1 text-xs text-gray-600 dark:text-gray-400">Price<input type="number" min="0" step="0.01" className={`${field} mt-1 w-full`} value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required /></label>
        <label className="sm:col-span-2 text-xs text-gray-600 dark:text-gray-400">Charged
          <select className={`${field} mt-1 w-full`} value={form.posting} onChange={(e) => setForm({ ...form, posting: e.target.value as PackagePosting })}>
            {(Object.keys(POSTING_LABELS) as PackagePosting[]).map((k) => <option key={k} value={k}>{POSTING_LABELS[k]}</option>)}
          </select></label>
        <label className="sm:col-span-3 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300"><input type="checkbox" checked={form.taxable} onChange={(e) => setForm({ ...form, taxable: e.target.checked })} />Service tax applies to this package</label>
        <div className="sm:col-span-3 flex justify-end gap-3">
          {editing && <button type="button" onClick={reset} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>}
          <button type="submit" disabled={busy} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-md text-sm font-medium">{busy ? 'Saving…' : editing ? 'Save package' : 'Add package'}</button>
        </div>
        {error && <p role="alert" className="sm:col-span-6 text-sm text-red-600 dark:text-red-400">{error}</p>}
      </form>
    </section>
  );
};

export default PackagesPanel;
