import { useState, useEffect, useCallback } from 'react';
import { CheckIcon, XIcon, RefreshCwIcon } from 'lucide-react';
import { approvalApi, ApprovalRequest } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { reportError, toastSuccess } from '../../lib/toast';
import EmptyState from '../common/EmptyState';
import { SkeletonActivityRows } from '../common/Skeleton';
import Pagination from '../common/Pagination';

const TABS: [string, string][] = [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['failed', 'Failed'], ['', 'All']];

const STATUS_STYLE: Record<ApprovalRequest['status'], string> = {
  pending:  'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  approved: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
  rejected: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300',
  failed:   'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
};

const fullName = (u: { fname: string; lname: string }) => `${u.fname} ${u.lname}`;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const Approvals = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'Administrator';
  const [tab, setTab] = useState('pending');
  const [items, setItems] = useState<ApprovalRequest[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<ApprovalRequest | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    approvalApi.getAll(tab, page, limit)
      .then(({ approvals, total, pages }) => { setItems(approvals); setTotal(total); setPages(pages); })
      .catch(reportError)
      .finally(() => setLoading(false));
  }, [tab, page, limit]);

  useEffect(load, [load]);

  const approve = async (a: ApprovalRequest) => {
    setBusyId(a._id);
    try {
      const { approval, result } = await approvalApi.approve(a._id);
      if (approval.status === 'approved') toastSuccess('Approved and applied');
      else reportError(new Error(`Approved, but it failed: ${result.message ?? result.status}`));
    } catch (err) {
      reportError(err);
    } finally {
      setBusyId(null);
      load();
    }
  };

  const reject = async () => {
    if (!rejecting) return;
    setBusyId(rejecting._id);
    try {
      await approvalApi.reject(rejecting._id, note);
      toastSuccess('Request rejected');
      setRejecting(null);
      setNote('');
    } catch (err) {
      reportError(err);
    } finally {
      setBusyId(null);
      load();
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
        <div className="px-6 py-4 border-b dark:border-gray-700 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-medium text-gray-800 dark:text-white">Approvals</h2>
            <span className="text-sm text-gray-600 dark:text-gray-400">{total} {tab || 'total'}</span>
          </div>
          <button onClick={load} aria-label="Refresh"
            className="p-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700">
            <RefreshCwIcon className="w-4 h-4" />
          </button>
        </div>
        <p className="px-6 pt-3 text-sm text-gray-600 dark:text-gray-400">
          {isAdmin
            ? 'Changes to payments, deletions and reservations made by staff wait here until you approve them.'
            : 'Your changes to payments, deletions and reservations wait here for an administrator.'}
        </p>
        <div className="px-6 pt-3 flex gap-1 border-b dark:border-gray-700" role="tablist">
          {TABS.map(([key, label]) => (
            <button key={label} role="tab" aria-selected={tab === key} onClick={() => { setTab(key); setPage(1); }}
              className={`px-3 py-2 text-sm border-b-2 -mb-px ${tab === key ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-medium' : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'}`}>
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <SkeletonActivityRows n={5} />
        ) : items.length === 0 ? (
          <EmptyState message={tab === 'pending' ? 'Nothing is waiting for approval.' : 'No requests here.'} sub="Held changes will appear here." />
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {items.map(a => (
              <div key={a._id} className="px-6 py-4 flex items-start gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-gray-800 dark:text-white">{a.summary}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${STATUS_STYLE[a.status]}`}>{a.status}</span>
                  </div>
                  <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
                    Requested by {fullName(a.requestedBy)} · {when(a.createdAt)}
                    {a.reviewedBy && a.reviewedAt && <> · {a.status === 'rejected' ? 'Rejected' : 'Reviewed'} by {fullName(a.reviewedBy)} · {when(a.reviewedAt)}</>}
                  </p>
                  {a.reviewNote && <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">Note: {a.reviewNote}</p>}
                  {a.status === 'failed' && <p className="text-sm text-red-600 dark:text-red-400 mt-1">Could not be applied: {a.resultMessage ?? `status ${a.resultStatus}`}</p>}
                </div>
                {isAdmin && a.status === 'pending' && (
                  <div className="flex gap-2 shrink-0">
                    <button disabled={busyId === a._id} onClick={() => approve(a)}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-md text-sm bg-green-700 text-white hover:bg-green-800 disabled:opacity-50">
                      <CheckIcon className="w-4 h-4" /> Approve
                    </button>
                    <button disabled={busyId === a._id} onClick={() => { setRejecting(a); setNote(''); }}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-md text-sm border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50">
                      <XIcon className="w-4 h-4" /> Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="px-6 pb-4">
          <Pagination page={page} pages={pages} total={total} limit={limit}
            onPageChange={setPage} onLimitChange={(l) => { setLimit(l); setPage(1); }} />
        </div>
      </div>

      {rejecting && (
        <div className="t-overlay fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label="Reject request">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-lg font-medium text-gray-800 dark:text-white">Reject this request?</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">{rejecting.summary}</p>
            <label className="block text-sm text-gray-700 dark:text-gray-300">
              Reason (shown to {fullName(rejecting.requestedBy)})
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={500} autoFocus
                className="mt-1 w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md p-2 text-sm" />
            </label>
            <div className="flex justify-end gap-2">
              <button onClick={() => setRejecting(null)} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>
              <button onClick={reject} disabled={busyId === rejecting._id} className="px-4 py-2 rounded-md text-sm bg-red-600 text-white hover:bg-red-700 disabled:opacity-50">Reject</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Approvals;
