import { useCallback, useEffect, useRef, useState } from 'react';
import { PencilIcon, PlusIcon, SearchIcon, TrashIcon, FilterIcon, LayersIcon, WalletIcon } from 'lucide-react';
import { companyApi, Company } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useCurrency } from '../../context/CurrencyContext';
import { useSort } from '../../hooks/useSort';
import { confirm as confirmDialog } from '../../lib/confirm';
import { toastSuccess, reportError } from '../../lib/toast';
import EmptyState, { EmptyTableRow } from '../common/EmptyState';
import Pagination from '../common/Pagination';
import { SkeletonTableRows } from '../common/Skeleton';
import SortableTh, { THEAD_CLASS } from '../common/SortableTh';
import CompanyModal from './CompanyModal';
import MasterFoliosModal from './MasterFoliosModal';
import CompanyAccountModal from './CompanyAccountModal';

type SortKey = 'name' | 'type' | 'terms' | 'stays' | 'status';

const input = 'block w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 rounded-md shadow-sm py-2 text-sm';
const TYPE_LABEL = { company: 'Company', travel_agent: 'Travel agent' } as const;

/** Companies and travel agents the hotel bills later. Everyone can look them up; administrators manage them. */
const CompaniesPage = () => {
  const { money } = useCurrency();
  const isAdmin = useAuth().user?.role === 'Administrator';
  const [rows, setRows] = useState<Company[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [active, setActive] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const { sort, toggle } = useSort<SortKey>(null, () => setPage(1));
  const [editing, setEditing] = useState<Company | 'new' | null>(null);
  const [grouping, setGrouping] = useState<Company | null>(null);
  const [accounting, setAccounting] = useState<Company | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    companyApi.list({ page, limit, search: query, type, active, sort })
      .then((r) => { setRows(r.companies); setTotal(r.total); setPages(r.pages); })
      .catch(reportError)
      .finally(() => setLoading(false));
  }, [page, limit, query, type, active, sort]);
  useEffect(load, [load]);

  const onSearch = (v: string) => {
    setSearch(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { setQuery(v.trim()); setPage(1); }, 300);
  };

  const remove = async (c: Company) => {
    if (!await confirmDialog(`Delete ${c.name}? This cannot be undone.`, { confirmLabel: 'Delete', danger: true })) return;
    try { await companyApi.remove(c._id); toastSuccess('Company deleted'); load(); } catch (err) { reportError(err); }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
        <div className="px-6 py-4 border-b dark:border-gray-700 flex justify-between items-center gap-4">
          <div>
            <h2 className="text-lg font-medium text-gray-800 dark:text-white">Companies &amp; travel agents</h2>
            <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">Accounts the hotel bills later. Pick one when booking to bill the stay to it.</p>
          </div>
          {isAdmin && (
            <button onClick={() => setEditing('new')} className="inline-flex items-center px-3 py-2 text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 shrink-0">
              <PlusIcon className="h-4 w-4 mr-1" />Add company
            </button>
          )}
        </div>
        <div className="p-6">
          <div className="flex flex-col sm:flex-row gap-4 mb-6">
            <div className="relative flex-1">
              <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-500 dark:text-gray-400" />
              <input type="text" aria-label="Search companies" className={`${input} pl-10`} placeholder="Search by name, registration no. or contact…" value={search} onChange={(e) => onSearch(e.target.value)} />
            </div>
            <div className="relative sm:w-44">
              <FilterIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-500 dark:text-gray-400" />
              <select aria-label="Type" className={`${input} pl-10`} value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
                <option value="">All types</option><option value="company">Companies</option><option value="travel_agent">Travel agents</option>
              </select>
            </div>
            <div className="relative sm:w-40">
              <FilterIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-500 dark:text-gray-400" />
              <select aria-label="Status" className={`${input} pl-10`} value={active} onChange={(e) => { setActive(e.target.value); setPage(1); }}>
                <option value="">Any status</option><option value="true">Active</option><option value="false">Switched off</option>
              </select>
            </div>
          </div>

          {loading ? (
            <div className="overflow-x-auto scrollbar-hide"><table className="min-w-full"><tbody><SkeletonTableRows rows={6} cols={isAdmin ? 7 : 6} /></tbody></table></div>
          ) : (
            <>
              <div className="overflow-x-auto scrollbar-hide">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                  <thead className={THEAD_CLASS}>
                    <tr>
                      <SortableTh<SortKey> label="Company" sortKey="name" sort={sort} onSort={toggle} />
                      <SortableTh<SortKey> label="Type" sortKey="type" sort={sort} onSort={toggle} />
                      <SortableTh<SortKey> label="Terms" sortKey="terms" sort={sort} onSort={toggle} />
                      <SortableTh label="Rate plan" />
                      <SortableTh<SortKey> label="Stays" sortKey="stays" sort={sort} onSort={toggle} />
                      <SortableTh label="Owed" />
                      <SortableTh<SortKey> label="Status" sortKey="status" sort={sort} onSort={toggle} />
                      <SortableTh label="Actions" />
                    </tr>
                  </thead>
                  <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                    {rows.length === 0 ? (
                      <EmptyTableRow colSpan={8} message={query || type || active ? 'No companies match.' : 'No companies yet.'}
                        sub={query || type || active ? 'Clear a filter to see more.' : isAdmin ? 'Add the first company to bill stays to it.' : 'An administrator can add companies.'} />
                    ) : rows.map((c) => (
                      <tr key={c._id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                        <td className="px-4 py-4">
                          <div className="text-sm font-medium text-gray-900 dark:text-white">{c.name}</div>
                          <div className="text-xs text-gray-600 dark:text-gray-400">{[c.regNo, c.billingContact].filter(Boolean).join(' · ') || c.billingEmail}</div>
                        </td>
                        <td className="px-4 py-4 text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap">
                          {TYPE_LABEL[c.type]}{c.type === 'travel_agent' && c.commissionPct > 0 && <span className="text-gray-600 dark:text-gray-400"> · {c.commissionPct}%</span>}
                        </td>
                        <td className="px-4 py-4 text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap">
                          {c.termsDays} days
                          <div className="text-xs text-gray-600 dark:text-gray-400">{c.creditLimit == null ? 'No credit limit' : `Limit ${money(c.creditLimit)}`}</div>
                        </td>
                        <td className="px-4 py-4 text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap">{c.ratePlan?.name ?? <span className="text-gray-600 dark:text-gray-400">Standard</span>}</td>
                        <td className="px-4 py-4 text-sm tabular-nums text-gray-700 dark:text-gray-300">{c.reservationCount}</td>
                        <td className="px-4 py-4 text-sm tabular-nums whitespace-nowrap">
                          <span className="text-gray-800 dark:text-gray-200">{c.owed > 0 ? money(c.owed) : '—'}</span>
                          {c.overdue > 0 && <div className="text-xs font-medium text-red-600 dark:text-red-400">{money(c.overdue)} overdue</div>}
                          {c.creditLimit != null && c.owed > c.creditLimit && <div className="text-xs font-medium text-amber-700 dark:text-amber-400">over limit</div>}
                        </td>
                        <td className="px-4 py-4 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1.5 text-sm ${c.active ? 'text-gray-700 dark:text-gray-300' : 'text-gray-600 dark:text-gray-400'}`}>
                            <span className={`h-2 w-2 rounded-full ${c.active ? 'bg-green-500' : 'bg-gray-400'}`} aria-hidden />{c.active ? 'Active' : 'Switched off'}
                          </span>
                        </td>
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="flex gap-1">
                            <button onClick={() => setAccounting(c)} aria-label={`Account of ${c.name}`} title="Account and payments" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"><WalletIcon className="w-4 h-4" /></button>
                            <button onClick={() => setGrouping(c)} aria-label={`Group folios for ${c.name}`} title="Group folios" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"><LayersIcon className="w-4 h-4" /></button>
                            {isAdmin && <>
                              <button onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`} title="Edit" className="p-1 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"><PencilIcon className="h-4 w-4" /></button>
                              {c.reservationCount === 0 && <button onClick={() => remove(c)} aria-label={`Delete ${c.name}`} title="Delete" className="p-1 text-gray-500 dark:text-gray-400 hover:text-red-600"><TrashIcon className="h-4 w-4" /></button>}
                            </>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={page} pages={pages} total={total} limit={limit} onPageChange={setPage} onLimitChange={(l) => { setLimit(l); setPage(1); }} />
            </>
          )}
        </div>
      </div>
      {!isAdmin && rows.length === 0 && !loading && !query && <EmptyState message="Ask an administrator to add the companies you bill." />}
      {accounting && <CompanyAccountModal company={accounting} onClose={() => setAccounting(null)} onChanged={load} />}
      {grouping && <MasterFoliosModal company={grouping} onClose={() => setGrouping(null)} />}
      {editing && <CompanyModal company={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
};

export default CompaniesPage;
