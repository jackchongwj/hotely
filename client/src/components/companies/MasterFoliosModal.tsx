import React, { useEffect, useState } from 'react';
import { XIcon, PlusIcon, TrashIcon } from 'lucide-react';
import { folioWindowApi, Company, FolioWindow } from '../../services/api';
import { SkeletonList, SkeletonRegion } from '../common/Skeleton';
import { confirm as confirmDialog } from '../../lib/confirm';
import { toastSuccess, reportError } from '../../lib/toast';
import useEscapeKey from '../../hooks/useEscapeKey';
import { useCurrency } from '../../context/CurrencyContext';

interface Props {
  company: Company;
  onClose: () => void;
}

/**
 * A company's group (master) folios. Each is one invoice for the company, made of the rooms and extras that
 * several of its stays send there; a stay chooses it under "Room billed to" in its folio.
 */
const MasterFoliosModal = ({ company, onClose }: Props) => {
  const { money } = useCurrency();
  const [folios, setFolios] = useState<FolioWindow[] | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  useEscapeKey(true, onClose);

  const load = () => folioWindowApi.masters(company._id).then(({ windows }) => setFolios(windows)).catch((err) => { reportError(err); setFolios([]); });
  useEffect(() => { load(); }, [company._id]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setBusy(true);
    try { await folioWindowApi.addMaster(company._id, label.trim()); setLabel(''); toastSuccess('Group folio added'); await load(); }
    catch (err) { reportError(err); }
    finally { setBusy(false); }
  };

  const remove = async (w: FolioWindow) => {
    if (!await confirmDialog(`Remove "${w.label}"? Its stays take their charges back onto the guest's bill.`, { confirmLabel: 'Remove', danger: true })) return;
    try { await folioWindowApi.remove(w._id); toastSuccess('Group folio removed'); } catch (err) { reportError(err); }
    await load();
  };

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col" role="dialog" aria-label={`Group folios for ${company.name}`}>
        <div className="flex items-center justify-between px-6 py-4 border-b dark:border-gray-700 shrink-0">
          <div>
            <h3 className="text-lg font-medium text-gray-800 dark:text-white">Group folios</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">{company.name}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"><XIcon className="w-5 h-5" /></button>
        </div>
        <div className="overflow-y-auto scrollbar-hide flex-1 px-6 py-4 space-y-4">
          {folios === null ? (
            <SkeletonRegion label="Loading group folios"><SkeletonList n={2} lead={false} trail={false} /></SkeletonRegion>
          ) : folios.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-400 py-2">No group folios yet. Make one for an event or a block of rooms, then send each stay's room to it from the stay's folio.</p>
          ) : (
            <ul className="space-y-2">
              {folios.map((w) => (
                <li key={w._id} className="flex items-center gap-3 p-3 border border-gray-200 dark:border-gray-700 rounded-md">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-800 dark:text-gray-200 truncate">{w.label}</p>
                    <p className="text-xs text-gray-600 dark:text-gray-400">
                      {w.stays ?? 0} stay{w.stays === 1 ? '' : 's'}
                      {w.invoice ? ` · ${w.invoice.invoiceNumber} · ${w.invoice.status}` : ' · no invoice yet'}
                    </p>
                  </div>
                  {w.invoice && (
                    <div className="text-right shrink-0">
                      <p className="text-sm font-medium text-gray-800 dark:text-gray-200">{money(w.invoice.total, true)}</p>
                      <p className="text-xs text-gray-600 dark:text-gray-400">{money(w.invoice.balance, true)} due</p>
                    </div>
                  )}
                  <button onClick={() => remove(w)} aria-label={`Remove ${w.label}`} title="Remove" className="p-1 text-gray-500 dark:text-gray-400 hover:text-red-600 dark:hover:text-red-400 shrink-0">
                    <TrashIcon className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={add} className="border-t dark:border-gray-700 pt-4 flex gap-2">
            <label htmlFor="master-name" className="sr-only">Name of the new group folio</label>
            <input id="master-name" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="Name, e.g. Annual conference"
              className="block flex-1 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 px-3 text-sm" />
            <button type="submit" disabled={busy || !label.trim()} className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
              <PlusIcon className="w-4 h-4" />Add
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

export default MasterFoliosModal;
