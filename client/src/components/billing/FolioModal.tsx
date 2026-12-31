import { SkeletonList, SkeletonRegion } from '../common/Skeleton';
import React, { useState, useEffect } from 'react';
import { XIcon, PlusIcon, TrashIcon, ReceiptIcon, SplitIcon } from 'lucide-react';
import { folioApi, folioWindowApi, FolioCharge, FolioWindow, Reservation, Guest, RoomDetail, PendingApprovalError } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';
import useEscapeKey from '../../hooks/useEscapeKey';
import { useCurrency } from '../../context/CurrencyContext';

const CATEGORIES = ['Room Service', 'Minibar', 'Laundry', 'Parking', 'Phone', 'Spa', 'Other'];

const inputCls = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 px-3 text-sm';

interface Props {
  reservation: Reservation;
  onClose: () => void;
}

const FolioModal = ({ reservation, onClose }: Props) => {
  const { money } = useCurrency();
  const [charges, setCharges] = useState<FolioCharge[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ description: '', amount: '', category: 'Other' });
  const [submitting, setSubmitting] = useState(false);
  const [windows, setWindows] = useState<FolioWindow[]>([]);
  const [splitting, setSplitting] = useState<{ id: string; amount: string; windowId: string } | null>(null);

  const guest = typeof reservation.customerId === 'object' ? reservation.customerId as Guest : null;
  const roomType = typeof reservation.roomType === 'object' ? reservation.roomType as RoomDetail : null;

  useEscapeKey(true, onClose);

  const loadCharges = () => folioApi.getAll(reservation._id)
    .then(({ charges, total }) => { setCharges(charges); setTotal(total); })
    .catch(reportError)
    .finally(() => setLoading(false));
  const loadWindows = () => folioWindowApi.list(reservation._id).then(({ windows }) => setWindows(windows)).catch(() => setWindows([]));

  useEffect(() => { loadCharges(); loadWindows(); }, [reservation._id]);

  const guestWindow = windows.find(w => w.billTo === 'guest');
  const nameOf = (w: FolioWindow) => w.billTo === 'guest' ? 'Guest' : w.master ? `Group: ${w.label}` : w.company?.name ?? 'Company';
  const windowOfCharge = (c: FolioCharge) => c.windowId ?? guestWindow?._id ?? '';
  const roomWindow = windows.find(w => w.roomBlock) ?? guestWindow;

  // The server holds a change for approval when the person is not an administrator; either way, reload to show what is true now.
  const reroute = async (run: () => Promise<unknown>, done: string) => {
    try { await run(); toastSuccess(done); } catch (err) { reportError(err); }
    await Promise.all([loadCharges(), loadWindows()]);
  };
  const moveCharge = (c: FolioCharge, windowId: string) =>
    reroute(() => folioWindowApi.moveCharge(c._id, windowId), 'Charge moved');
  const moveRoom = (windowId: string) => reroute(() => folioWindowApi.moveRoom(reservation._id, windowId), 'Room block moved');
  const submitSplit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!splitting) return;
    const { id, amount, windowId } = splitting;
    setSplitting(null);
    await reroute(() => folioWindowApi.splitCharge(id, parseFloat(amount), windowId), 'Charge split');
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(form.amount);
    if (!form.description || isNaN(amt) || amt <= 0) return;
    setSubmitting(true);
    try {
      const { charge } = await folioApi.add({
        reservationId: reservation._id,
        description: form.description,
        amount: amt,
        category: form.category,
      });
      setCharges(cs => [...cs, charge]);
      setTotal(t => +(t + amt).toFixed(2));
      setForm({ description: '', amount: '', category: 'Other' });
      toastSuccess('Charge added');
    } catch (err: any) {
      if (err instanceof PendingApprovalError) setForm({ description: '', amount: '', category: 'Other' });
      reportError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string, amount: number) => {
    try {
      await folioApi.delete(id);
    } catch (err) {
      return reportError(err);
    }
    setCharges(cs => cs.filter(c => c._id !== id));
    setTotal(t => +(t - amount).toFixed(2));
  };

  const roomCharges = reservation.roomCharge;
  const grandTotal = roomCharges + total;

  return (
    <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b dark:border-gray-700 shrink-0">
          <div>
            <h3 className="text-lg font-medium text-gray-800 dark:text-white flex items-center gap-2">
              <ReceiptIcon className="w-5 h-5 text-blue-500" />
              Folio — {reservation.reservationId}
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-0.5">
              {guest?.firstName} {guest?.lastName} · {reservation.daysOfStay} night{reservation.daysOfStay !== 1 ? 's' : ''}
            </p>
          </div>
          <button onClick={onClose} className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
            <XIcon className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto scrollbar-hide flex-1 px-6 py-4 space-y-4">
          {/* Room charge summary */}
          <div className="bg-gray-50 dark:bg-gray-700/50 rounded-lg p-3 text-sm">
            <div className="flex justify-between text-gray-700 dark:text-gray-300">
              <span>Room × {reservation.daysOfStay}n @ {money(roomType?.price ?? 0)}</span>
              <span className="font-medium">{money(roomCharges)}</span>
            </div>
            {windows.length > 1 && roomWindow && (
              <label className="mt-2 flex items-center justify-between gap-3 text-xs text-gray-600 dark:text-gray-400">
                Room billed to
                <select value={roomWindow._id} onChange={e => moveRoom(e.target.value)} aria-label="Room billed to"
                  className="border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1 px-2 text-xs">
                  {windows.map(w => <option key={w._id} value={w._id}>{nameOf(w)}</option>)}
                </select>
              </label>
            )}
          </div>

          {/* Folio charges */}
          {loading ? (
            <SkeletonRegion label="Loading charges"><SkeletonList n={2} lead={false} trail={false} /></SkeletonRegion>
          ) : charges.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-4">No additional charges yet.</p>
          ) : (
            <div className="space-y-2">
              {charges.map(c => (
                <React.Fragment key={c._id}>
                <div className="flex items-center gap-3 p-2 border border-gray-200 dark:border-gray-700 rounded-md">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-800 dark:text-gray-200 truncate">{c.description}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{c.category} · {new Date(c.createdAt).toLocaleDateString()}</p>
                  </div>
                  {windows.length > 1 && (
                    <>
                      <select value={windowOfCharge(c)} onChange={e => moveCharge(c, e.target.value)} aria-label={`Bill ${c.description} to`}
                        className="border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1 px-1.5 text-xs max-w-[8rem] shrink-0">
                        {windows.map(w => <option key={w._id} value={w._id}>{nameOf(w)}</option>)}
                      </select>
                      <button onClick={() => setSplitting({ id: c._id, amount: '', windowId: windows.find(w => w._id !== windowOfCharge(c))?._id ?? '' })}
                        aria-label={`Split ${c.description}`} title="Split between windows" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 shrink-0">
                        <SplitIcon className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  <span className="text-sm font-medium text-gray-800 dark:text-gray-200 shrink-0">{money(c.amount, true)}</span>
                  <button onClick={() => handleDelete(c._id, c.amount)} className="p-1 text-red-400 hover:text-red-600 shrink-0">
                    <TrashIcon className="w-3.5 h-3.5" />
                  </button>
                </div>
                {splitting?.id === c._id && (
                  <form onSubmit={submitSplit} className="flex flex-wrap items-end gap-2 rounded-md bg-gray-50 dark:bg-gray-700/50 p-2 text-xs">
                    <label className="text-gray-600 dark:text-gray-400">Move
                      <input type="number" min="0.01" step="0.01" max={c.amount - 0.01} required value={splitting.amount} placeholder="Amount"
                        onChange={e => setSplitting({ ...splitting, amount: e.target.value })}
                        className="block w-24 mt-1 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1 px-2 text-xs" />
                    </label>
                    <label className="text-gray-600 dark:text-gray-400">to
                      <select value={splitting.windowId} onChange={e => setSplitting({ ...splitting, windowId: e.target.value })}
                        className="block mt-1 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md py-1 px-2 text-xs">
                        {windows.filter(w => w._id !== windowOfCharge(c)).map(w => <option key={w._id} value={w._id}>{nameOf(w)}</option>)}
                      </select>
                    </label>
                    <button type="button" onClick={() => setSplitting(null)} className="px-2 py-1 border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300">Cancel</button>
                    <button type="submit" className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-md font-medium">Split</button>
                  </form>
                )}
                </React.Fragment>
              ))}
            </div>
          )}

          {/* Total */}
          <div className="border-t dark:border-gray-700 pt-3 flex justify-between text-sm font-semibold text-gray-800 dark:text-white">
            <span>Grand Total</span>
            <span>{money(grandTotal, true)}</span>
          </div>

          {/* Add charge form */}
          {!reservation.checkedOut && !reservation.cancelled && (
            <form onSubmit={handleAdd} className="border-t dark:border-gray-700 pt-4 space-y-3">
              <p className="text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider">Add Charge</p>
              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2">
                  <input className={inputCls} placeholder="Description" value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} required />
                </div>
                <input type="number" min="0.01" step="0.01" className={inputCls} placeholder="Amount" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} required />
                <select className={inputCls} value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}>
                  {CATEGORIES.map(c => <option key={c}>{c}</option>)}
                </select>
              </div>
              <button type="submit" disabled={submitting} className="w-full flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
                <PlusIcon className="w-4 h-4" />{submitting ? 'Adding…' : 'Add Charge'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default FolioModal;
