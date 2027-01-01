import { SkeletonKanban } from '../common/Skeleton';
import useEscapeKey from '../../hooks/useEscapeKey';
import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  PlusIcon, TrashIcon, SparklesIcon, XIcon, LayoutGridIcon, TableIcon, FilterIcon, RefreshCwIcon,
  ClockIcon, CheckCircleIcon, AlertTriangleIcon, ListTodoIcon,
} from 'lucide-react';
import { housekeepingApi, roomApi, HousekeepingTask, Room, AuthUser } from '../../services/api';
import { reportError } from '../../lib/toast';
import { useSort } from '../../hooks/useSort';
import SortableTh, { THEAD_CLASS } from '../common/SortableTh';
import Pagination from '../common/Pagination';
import EmptyState from '../common/EmptyState';

const PRIORITY_COLORS: Record<string, string> = {
  High:   'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
  Medium: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
  Low:    'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
};

const STATUS_COLS = ['Pending', 'In Progress', 'Completed'] as const;
const STATUS_HEADER_COLORS = {
  'Pending':     'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800',
  'In Progress': 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800',
  'Completed':   'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800',
};

const inputCls = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 px-3 text-sm';

type TaskSortKey = 'type' | 'room' | 'priority' | 'status' | 'due';

const STATUS_BADGE: Record<HousekeepingTask['status'], string> = {
  'Pending':     'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  'In Progress': 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  'Completed':   'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
};
const PRIORITY_RANK: Record<string, number> = { Low: 1, Medium: 2, High: 3 };

const HOUSEKEEPING_TYPES = ['Cleaning', 'Turndown', 'Deep Clean', 'Linen Change', 'Inspection', 'Other'];

const Housekeeping = () => {
  const [params, setParams] = useSearchParams();
  const view: 'board' | 'table' = params.get('view') === 'table' ? 'table' : 'board';
  const setView = (v: 'board' | 'table') => setParams(v === 'board' ? {} : { view: v }, { replace: true });
  const { sort, toggle, sortRows } = useSort<TaskSortKey>(null, () => setPage(1));
  const [filterStatus, setFilterStatus] = useState('');
  const [filterPriority, setFilterPriority] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [tasks, setTasks] = useState<HousekeepingTask[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  useEscapeKey(showModal, () => setShowModal(false));
  const [form, setForm] = useState({ type: '', description: '', priority: 'Medium' as HousekeepingTask['priority'], roomId: '', dueDate: '' });
  const [submitting, setSubmitting] = useState(false);

  const load = () => {
    setLoading(true);
    Promise.all([
      housekeepingApi.getAll('Housekeeping'),
      roomApi.getAll(),
    ]).then(([{ tasks }, { rooms }]) => {
      setTasks(tasks);
      setRooms(rooms);
    }).catch(reportError).finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const handleStatusChange = async (id: string, status: HousekeepingTask['status']) => {
    await housekeepingApi.update(id, { status });
    load();
  };

  const handleDelete = async (id: string) => {
    try {
      await housekeepingApi.delete(id);
    } catch (err) {
      return reportError(err);
    }
    load();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await housekeepingApi.create({ ...form, category: 'Housekeeping' });
      setShowModal(false);
      setForm({ type: '', description: '', priority: 'Medium', roomId: '', dueDate: '' });
      load();
    } catch (err) { reportError(err); } finally {
      setSubmitting(false);
    }
  };

  const byStatus = (status: typeof STATUS_COLS[number]) =>
    tasks.filter(t => t.status === status);

  const today = new Date().toLocaleDateString('en-CA');
  const overdue = (t: HousekeepingTask) => !!t.dueDate && t.status !== 'Completed' && t.dueDate.slice(0, 10) < today;
  const roomNo = (t: HousekeepingTask) => (typeof t.roomId === 'object' ? (t.roomId as Room).roomNumber : null);
  const staffName = (t: HousekeepingTask) => (t.assignedTo && typeof t.assignedTo === 'object' ? `${(t.assignedTo as AuthUser).fname} ${(t.assignedTo as AuthUser).lname}` : '');

  const stats = [
    { label: 'Pending',     value: byStatus('Pending').length,     icon: ListTodoIcon,      color: 'text-amber-500',  bg: 'bg-amber-50 dark:bg-amber-900/20' },
    { label: 'In Progress', value: byStatus('In Progress').length, icon: ClockIcon,         color: 'text-blue-500',   bg: 'bg-blue-50 dark:bg-blue-900/20' },
    { label: 'Completed',   value: byStatus('Completed').length,   icon: CheckCircleIcon,   color: 'text-green-500',  bg: 'bg-green-50 dark:bg-green-900/20' },
    { label: 'Overdue',     value: tasks.filter(overdue).length,   icon: AlertTriangleIcon, color: 'text-red-500',    bg: 'bg-red-50 dark:bg-red-900/20' },
  ];

  const rows = useMemo(() => {
    const kept = tasks.filter(t => (!filterStatus || t.status === filterStatus) && (!filterPriority || t.priority === filterPriority));
    return sortRows(kept, (t, key) => ({
      type: t.type, room: roomNo(t), priority: PRIORITY_RANK[t.priority], status: STATUS_COLS.indexOf(t.status), due: t.dueDate?.slice(0, 10),
    }[key]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, filterStatus, filterPriority, sortRows]);
  const pages = Math.max(1, Math.ceil(rows.length / limit));
  const pageRows = rows.slice((page - 1) * limit, page * limit);
  const viewToggle = (key: 'board' | 'table', label: string, Icon: typeof TableIcon) => (
    <button
      onClick={() => setView(key)}
      aria-pressed={view === key}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${view === key ? 'bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm' : 'text-gray-600 dark:text-gray-300 hover:text-gray-800'}`}
    >
      <Icon className="w-4 h-4" /> {label}
    </button>
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {stats.map(({ label, value, icon: Icon, color, bg }) => (
          <div key={label} className={`${bg} rounded-lg p-4 flex items-center gap-3`}>
            <Icon className={`w-8 h-8 ${color}`} />
            <div>
              <p className="text-2xl font-bold text-gray-800 dark:text-gray-100">{value}</p>
              <p className="text-xs text-gray-600 dark:text-gray-400">{label}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
        <div className="px-6 py-4 border-b dark:border-gray-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-gray-100 dark:bg-gray-700 p-1 rounded-lg self-start">
            {viewToggle('board', 'Board', LayoutGridIcon)}
            {viewToggle('table', 'Table', TableIcon)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {view === 'table' && (
              <>
                <div className="relative">
                  <FilterIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-500 dark:text-gray-400 pointer-events-none" />
                  <select aria-label="Filter by status" className="pl-8 pr-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md"
                    value={filterStatus} onChange={e => { setFilterStatus(e.target.value); setPage(1); }}>
                    <option value="">All statuses</option>
                    {STATUS_COLS.map(c => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <select aria-label="Filter by priority" className="px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md"
                  value={filterPriority} onChange={e => { setFilterPriority(e.target.value); setPage(1); }}>
                  <option value="">All priorities</option>
                  <option>High</option><option>Medium</option><option>Low</option>
                </select>
                <button onClick={load} aria-label="Refresh" className="p-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700">
                  <RefreshCwIcon className="w-4 h-4" />
                </button>
              </>
            )}
            <button onClick={() => setShowModal(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700">
              <PlusIcon className="h-4 w-4" /> Create Task
            </button>
          </div>
        </div>

        {loading ? (
          <SkeletonKanban />
        ) : view === 'table' ? (
          <>
            {rows.length === 0 ? (
              <EmptyState message="No tasks found." sub="Create one when a room needs attention." icon={<SparklesIcon className="w-6 h-6" />} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className={THEAD_CLASS}>
                    <tr>
                      <SortableTh<TaskSortKey> label="Task" sortKey="type" sort={sort} onSort={toggle} />
                      <SortableTh<TaskSortKey> label="Room" sortKey="room" sort={sort} onSort={toggle} />
                      <SortableTh<TaskSortKey> label="Priority" sortKey="priority" sort={sort} onSort={toggle} />
                      <SortableTh<TaskSortKey> label="Status" sortKey="status" sort={sort} onSort={toggle} />
                      <SortableTh label="Assigned To" />
                      <SortableTh<TaskSortKey> label="Due" sortKey="due" sort={sort} onSort={toggle} />
                      <SortableTh label="Actions" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {pageRows.map(t => (
                      <tr key={t._id} className="hover:bg-gray-50 dark:hover:bg-gray-700/30 transition-colors">
                        <td className="px-4 py-3">
                          <p className="font-medium text-gray-800 dark:text-gray-200">{t.type}</p>
                          <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5 max-w-[280px] truncate">{t.description}</p>
                        </td>
                        <td className="px-4 py-3 text-gray-600 dark:text-gray-400 whitespace-nowrap">{roomNo(t) != null ? `Room ${roomNo(t)}` : '—'}</td>
                        <td className="px-4 py-3"><span className={`text-xs px-2 py-0.5 rounded-full font-medium ${PRIORITY_COLORS[t.priority]}`}>{t.priority}</span></td>
                        <td className="px-4 py-3">
                          <select
                            aria-label={`Status of ${t.type}`}
                            className={`text-xs font-medium rounded-full border-0 py-1 pl-2.5 pr-7 ${STATUS_BADGE[t.status]}`}
                            value={t.status}
                            onChange={e => handleStatusChange(t._id, e.target.value as HousekeepingTask['status'])}
                          >
                            {STATUS_COLS.map(c => <option key={c}>{c}</option>)}
                          </select>
                        </td>
                        <td className="px-4 py-3 text-gray-600 dark:text-gray-400">{staffName(t) || <span className="italic">Unassigned</span>}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {t.dueDate ? (
                            <span className={overdue(t) ? 'text-red-700 dark:text-red-400 font-medium' : 'text-gray-600 dark:text-gray-400'}>
                              {new Date(t.dueDate).toLocaleDateString('en-MY', { day: '2-digit', month: 'short' })}{overdue(t) ? ' · overdue' : ''}
                            </span>
                          ) : <span className="text-gray-600 dark:text-gray-400">—</span>}
                        </td>
                        <td className="px-4 py-3">
                          <button onClick={() => handleDelete(t._id)} aria-label={`Delete ${t.type}`} className="p-1 text-red-500 hover:text-red-700 dark:text-red-400">
                            <TrashIcon className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="px-6 pb-4">
              <Pagination page={page} pages={pages} total={rows.length} limit={limit} onPageChange={setPage} onLimitChange={setLimit} />
            </div>
          </>
        ) : (
          <div className="p-4 overflow-x-auto scrollbar-hide">
            <div className="grid grid-cols-3 gap-4 min-w-[640px]">
            {STATUS_COLS.map(col => (
              <div key={col} className={`rounded-lg border p-4 ${STATUS_HEADER_COLORS[col]} flex flex-col`}>
                <h3 className="font-semibold text-gray-800 dark:text-gray-200 mb-3 shrink-0">{col} <span className="ml-1 text-xs text-gray-600 dark:text-gray-400">({byStatus(col).length})</span></h3>
                <div className="space-y-3 overflow-y-auto scrollbar-hide max-h-[60vh]">
                  {byStatus(col).map(task => {
                    const room = typeof task.roomId === 'object' ? task.roomId as Room : null;
                    const roomNo = room ? `Room ${room.roomNumber}` : '—';
                    return (
                      <div key={task._id} className="bg-white dark:bg-gray-800 rounded-md p-3 shadow-sm border border-gray-100 dark:border-gray-700">
                        <div className="flex justify-between items-start mb-1">
                          <span className="text-sm font-medium text-gray-800 dark:text-gray-200">{task.type}</span>
                          <span className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${PRIORITY_COLORS[task.priority]}`}>{task.priority}</span>
                        </div>
                        <p className="text-xs text-gray-600 dark:text-gray-400 mb-1">{task.description}</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">{roomNo}</p>
                        {task.dueDate && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Due: {task.dueDate.slice(0, 10)}</p>}
                        <div className="mt-2 flex items-center gap-2">
                          <select
                            className="flex-1 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded text-xs py-1"
                            value={task.status}
                            onChange={e => handleStatusChange(task._id, e.target.value as HousekeepingTask['status'])}
                          >
                            {STATUS_COLS.map(s => <option key={s}>{s}</option>)}
                          </select>
                          <button onClick={() => handleDelete(task._id)} className="p-1 text-red-400 hover:text-red-600">
                            <TrashIcon className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {byStatus(col).length === 0 && <p className="text-xs text-gray-500 dark:text-gray-400 text-center py-6">Nothing in this column</p>}
                </div>
              </div>
            ))}
            </div>
          </div>
        )}
      </div>

      {/* Create task modal */}
      {showModal && (
        <div className="t-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-md max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b dark:border-gray-700 shrink-0">
              <h3 className="text-lg font-medium text-gray-800 dark:text-gray-200">
                New Housekeeping Task
              </h3>
              <button onClick={() => setShowModal(false)} className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200">
                <XIcon className="w-5 h-5" />
              </button>
            </div>
            <form id="hk-form" onSubmit={handleCreate} className="overflow-y-auto scrollbar-hide flex-1 px-6 py-4 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Task Type</label>
                <select className={inputCls} value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))} required>
                  <option value="">Select type…</option>
                  {HOUSEKEEPING_TYPES.map(t => <option key={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Description</label>
                <textarea className={inputCls} rows={2} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} required />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Room</label>
                <select className={inputCls} value={form.roomId} onChange={e => setForm(f => ({ ...f, roomId: e.target.value }))} required>
                  <option value="">Select room…</option>
                  {rooms.map(r => <option key={r._id} value={r._id}>Room {r.roomNumber}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Priority</label>
                  <select className={inputCls} value={form.priority} onChange={e => setForm(f => ({ ...f, priority: e.target.value as HousekeepingTask['priority'] }))}>
                    <option>Low</option><option>Medium</option><option>High</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Due Date</label>
                  <input type="date" className={inputCls} value={form.dueDate} onChange={e => setForm(f => ({ ...f, dueDate: e.target.value }))} />
                </div>
              </div>
            </form>
            <div className="flex justify-end gap-3 px-6 py-4 border-t dark:border-gray-700 shrink-0">
              <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300">Cancel</button>
              <button type="submit" form="hk-form" disabled={submitting} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-60">
                {submitting ? 'Creating…' : 'Create Task'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Housekeeping;
