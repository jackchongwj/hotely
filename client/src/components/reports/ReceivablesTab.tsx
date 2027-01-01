import { useEffect, useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LabelList, Cell } from 'recharts';
import { companyApi, ArAging, AGING_BUCKETS } from '../../services/api';
import { reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';
import { SkeletonChartCard, SkeletonRegion } from '../common/Skeleton';
import EmptyState from '../common/EmptyState';
import { ChartCard } from './chartKit';
import { AXIS_TICK, useChartColors } from './chartTheme';
import { tooltipFor } from './chartTooltip';
import { compact, longDate, niceAxis } from '../../lib/chartMath';

/** What the companies owe and how late it is. As of the hotel's business day, so it ignores the period picker. */
const ReceivablesTab = () => {
  const { money } = useCurrency();
  const c = useChartColors();
  const [data, setData] = useState<ArAging | null>(null);

  useEffect(() => { companyApi.aging().then(setData).catch(reportError); }, []);

  const rows = useMemo(() => data ? AGING_BUCKETS.map((b) => ({ key: b.key, label: b.label, late: b.key !== 'current', value: data.totals.aging[b.key] })) : [], [data]);
  const top = Math.max(0, ...rows.map((r) => r.value));
  const axis = niceAxis(top);
  const tip = useMemo(() => tooltipFor((row) => ({ title: String(row.label), rows: [{ label: 'Owed', value: money(row.value as number, true), color: c.violet }] })), [c.violet, money]);

  if (!data) return <SkeletonRegion label="Loading receivables"><SkeletonChartCard /></SkeletonRegion>;
  if (data.companies.length === 0) return <EmptyState message="No company owes anything right now." />;

  const overdue = data.totals.owed - data.totals.aging.current;
  return (
    <div className="space-y-6">
      <ChartCard title="What companies owe, by how late it is" subtitle={`As of ${longDate(data.asOf)}. The faded column is not yet due; the solid ones are past their due date.`} height={300}
        stats={[
          { label: 'Owed', value: money(data.totals.owed, true), note: `${data.companies.length} ${data.companies.length === 1 ? 'company' : 'companies'}` },
          { label: 'Past due', value: money(overdue, true), note: data.totals.owed > 0 ? `${Math.round((overdue / data.totals.owed) * 100)}% of what is owed` : undefined },
          { label: 'Over 90 days', value: money(data.totals.aging.over90, true) },
        ]}
        table={{ columns: ['Age', 'Owed'], rows: rows.map((r) => [r.label, money(r.value, true)]) }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 24, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis dataKey="label" tick={AXIS_TICK(c)} tickLine={false} axisLine={{ stroke: c.grid }} />
            <YAxis domain={[0, axis.top]} ticks={axis.ticks} tickFormatter={compact} tick={AXIS_TICK(c)} tickLine={false} axisLine={false} width={60} />
            <Tooltip content={tip} cursor={{ fill: c.grid, fillOpacity: 0.5 }} />
            <Bar dataKey="value" maxBarSize={56} radius={[4, 4, 0, 0]}>
              {rows.map((r) => <Cell key={r.key} fill={c.violet} fillOpacity={r.late ? 1 : 0.5} />)}
              <LabelList dataKey="value" position="top" formatter={(v: number) => (v > 0 ? compact(v) : '')} fill={c.text} fillOpacity={1} fontSize={12} fontWeight={600} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <section className="bg-white dark:bg-gray-800 rounded-lg shadow overflow-x-auto" aria-label="Receivables by company">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b dark:border-gray-700 text-xs text-gray-600 dark:text-gray-400">
              <th className="py-3 px-4 text-left font-medium">Company</th>
              {AGING_BUCKETS.map((b) => <th key={b.key} className="py-3 px-4 text-right font-medium">{b.label}</th>)}
              <th className="py-3 px-4 text-right font-medium">Owed</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {data.companies.map((co) => (
              <tr key={co.companyId}>
                <td className="py-2.5 px-4 font-medium text-gray-900 dark:text-white">
                  {co.name}
                  {co.overLimit && <span className="ml-2 text-xs font-medium text-amber-700 dark:text-amber-400">over limit</span>}
                </td>
                {AGING_BUCKETS.map((b) => <td key={b.key} className="py-2.5 px-4 text-right tabular-nums text-gray-700 dark:text-gray-300">{co.aging[b.key] > 0 ? money(co.aging[b.key], true) : '—'}</td>)}
                <td className="py-2.5 px-4 text-right tabular-nums font-semibold text-gray-900 dark:text-white">{money(co.owed, true)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t dark:border-gray-700 font-semibold text-gray-900 dark:text-white">
              <td className="py-3 px-4">Total</td>
              {AGING_BUCKETS.map((b) => <td key={b.key} className="py-3 px-4 text-right tabular-nums">{money(data.totals.aging[b.key], true)}</td>)}
              <td className="py-3 px-4 text-right tabular-nums">{money(data.totals.owed, true)}</td>
            </tr>
          </tfoot>
        </table>
      </section>
    </div>
  );
};

export default ReceivablesTab;
