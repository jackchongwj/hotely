import { SkeletonList, SkeletonRegion } from '../common/Skeleton';
import { useEffect, useState } from 'react';
import { XIcon } from 'lucide-react';
import { inventoryApi, type InventoryItem, type StockMovement } from '../../services/api';
import { reportError, toastSuccess } from '../../lib/toast';
import EmptyState from '../common/EmptyState';

const inputCls = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 px-3 text-sm';

const KIND_LABEL: Record<StockMovement['kind'], string> = { received: 'Received', used: 'Used', adjusted: 'Edited', count: 'Count' };

export const MovementModal = ({ item, kind, onClose, onDone }: {
  item: InventoryItem; kind: 'received' | 'used'; onClose: () => void; onDone: () => void;
}) => {
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const receiving = kind === 'received';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await inventoryApi.recordMovement(item._id, { kind, quantity: Number(quantity), reason });
      toastSuccess(receiving ? `Received ${quantity} × ${item.name}` : `Used ${quantity} × ${item.name}`);
      onDone();
    } catch (err) {
      reportError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={receiving ? 'Receive stock' : 'Use stock'}>
      <form onSubmit={submit} className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-sm p-6 space-y-4">
        <div>
          <h3 className="text-lg font-medium text-gray-800 dark:text-gray-200">{receiving ? 'Receive stock' : 'Use stock'}</h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">{item.name} · {item.amount} in stock</p>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Quantity</label>
          <input autoFocus type="number" min="1" step="1" required className={inputCls} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{receiving ? 'Delivery / supplier' : 'Used for'} <span className="font-normal text-gray-500 dark:text-gray-400">(optional)</span></label>
          <input className={inputCls} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={receiving ? 'e.g. Supplier delivery #4821' : 'e.g. Room 204 turnover'} />
        </div>
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>
          <button type="submit" disabled={submitting} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
            {submitting ? 'Saving…' : receiving ? 'Receive' : 'Use'}
          </button>
        </div>
      </form>
    </div>
  );
};

export const HistoryModal = ({ item, onClose }: { item: InventoryItem; onClose: () => void }) => {
  const [rows, setRows] = useState<StockMovement[] | null>(null);

  useEffect(() => {
    inventoryApi.getMovements(item._id).then(({ movements }) => setRows(movements)).catch(reportError);
  }, [item._id]);

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Stock history">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b dark:border-gray-700">
          <div>
            <h3 className="text-lg font-medium text-gray-800 dark:text-gray-200">Stock history</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">{item.name} · {item.amount} in stock now</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"><XIcon className="w-5 h-5" /></button>
        </div>
        <div className="overflow-y-auto">
          {rows === null ? (
            <SkeletonRegion label="Loading movements" className="px-5"><SkeletonList n={6} lead={false} trail={false} /></SkeletonRegion>
          ) : rows.length === 0 ? (
            <EmptyState message="No movements recorded." sub="Receive or use stock, or run a stock count." />
          ) : (
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-sm">
              <thead className="bg-gray-50 dark:bg-gray-700 sticky top-0">
                <tr>{['When', 'Type', 'Change', 'Balance', 'By', 'Reason'].map((h) => <th key={h} className="px-4 py-2 text-left text-xs font-medium text-gray-600 dark:text-gray-300 uppercase tracking-wider">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {rows.map((m) => (
                  <tr key={m._id}>
                    <td className="px-4 py-2 text-gray-600 dark:text-gray-400 whitespace-nowrap">{new Date(m.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                    <td className="px-4 py-2 text-gray-800 dark:text-gray-200">{KIND_LABEL[m.kind]}</td>
                    <td className={`px-4 py-2 font-medium tabular-nums ${m.quantity < 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}`}>{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</td>
                    <td className="px-4 py-2 tabular-nums text-gray-700 dark:text-gray-300">{m.balanceAfter}</td>
                    <td className="px-4 py-2 text-gray-600 dark:text-gray-400">{m.by ?? '—'}</td>
                    <td className="px-4 py-2 text-gray-600 dark:text-gray-400">{m.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
