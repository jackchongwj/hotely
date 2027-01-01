import { SkeletonChartCard, SkeletonRegion } from '../common/Skeleton';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  TrendingUpIcon, BarChart2Icon, CalendarDaysIcon, 
  DownloadIcon, BedDoubleIcon, RefreshCwIcon, ZapIcon, WalletIcon,
} from 'lucide-react';
import {
  ComposedChart, AreaChart, Area, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine, ReferenceDot, LabelList, Cell,
} from 'recharts';
import { analyticsApi, dashboardApi } from '../../services/api';
import { reportError } from '../../lib/toast';
import EmptyState from '../common/EmptyState';
import { ChartCard, type Stat } from './chartKit';
import ReceivablesTab from './ReceivablesTab';
import { AXIS_TICK, useChartColors } from './chartTheme';
import { tooltipFor } from './chartTooltip';
import { byWeekday, changePct, compact, extremes, niceAxis, longDate, monthLabel, movingAverage, shortDate } from '../../lib/chartMath';

// ─── Types ────────────────────────────────────────────────────────────────────

type Period = '30d' | '90d';
type Tab = 'overview' | 'revenue' | 'occupancy' | 'bookings' | 'receivables';

interface KPIs {
  totalRevenue: number; totalBookings: number; totalNights: number;
  revPAR: number; adr: number; avgStay: number;
  occupancyRate: number; occupiedRooms: number; totalRooms: number;
  currencySymbol: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const fmt = (sym: string, n: number) =>
  `${sym}${n >= 1000 ? n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : n.toFixed(2)}`;

// ─── Shared sub-components ────────────────────────────────────────────────────

const KPICard = ({ label, value, sub, icon, accent }: {
  label: string; value: string; sub?: string;
  icon: React.ReactNode; accent: string;
}) => (
  <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-5 flex items-start gap-4">
    <div className={`p-3 rounded-lg ${accent} shrink-0`}>{icon}</div>
    <div className="min-w-0">
      <p className="text-xs text-gray-600 dark:text-gray-400 uppercase tracking-wider mb-0.5">{label}</p>
      <p className="text-2xl font-bold text-gray-800 dark:text-white truncate">{value}</p>
      {sub && <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{sub}</p>}
    </div>
  </div>
);

const SectionCard = ({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) => (
  <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
    <div className="px-6 py-4 border-b dark:border-gray-700 flex items-center justify-between">
      <h3 className="text-base font-semibold text-gray-800 dark:text-white">{title}</h3>
      {action}
    </div>
    <div className="p-6">{children}</div>
  </div>
);

const Spinner = () => (
  <SkeletonRegion label="Loading charts" className="space-y-6">
    <SkeletonChartCard height={340} />
    <SkeletonChartCard height={260} />
  </SkeletonRegion>
);

const PeriodToggle = ({ value, onChange }: { value: Period; onChange: (p: Period) => void }) => (
  <div className="flex gap-1">
    {(['30d', '90d'] as Period[]).map(p => (
      <button key={p} onClick={() => onChange(p)}
        className={`px-3 py-1 text-xs rounded-md border transition-colors ${value === p ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 dark:border-gray-500 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-600'}`}>
        {p}
      </button>
    ))}
  </div>
);

// ─── Charts ───────────────────────────────────────────────────────────────────

const money = (sym: string) => (v: number) => `${sym}${compact(v)}`;
const whole = (sym: string) => (v: number) => `${sym}${Math.round(v).toLocaleString()}`;

/** A y-axis for percentages that fits the data: the top is the peak plus some air, in steps of 5 or 10, never past 100. */
const percentAxis = (peak: number) => {
  const step = peak > 40 ? 10 : 5;
  const top = Math.min(100, Math.max(step * 2, Math.ceil((peak * 1.2) / step) * step));
  return { top, ticks: Array.from({ length: top / step + 1 }, (_, i) => i * step) };
};
const trendTicks = (n: number) => Math.max(0, Math.ceil(n / 8) - 1);

/** Room revenue earned each night, with its 7-day average and the period average. */
const RevenueTrendChart = ({ trend, sym, height }: { trend: { date: string; revenue: number }[]; sym: string; height: number }) => {
  const c = useChartColors();
  const data = useMemo(() => {
    const avg = movingAverage(trend.map(t => t.revenue));
    return trend.map((t, i) => ({ ...t, avg7: avg[i] }));
  }, [trend]);
  const ex = extremes(trend, t => t.revenue);
  const axis = niceAxis(ex.best?.value ?? 0);
  const tip = useMemo(() => tooltipFor(row => ({
    title: longDate(row.date),
    rows: [
      { label: 'Revenue', value: fmt(sym, row.revenue), color: c.blue },
      { label: '7-day average', value: fmt(sym, row.avg7), color: c.orange },
    ],
    footer: ex.mean ? `${row.revenue >= ex.mean ? '+' : ''}${changePct(ex.mean, row.revenue)}% vs the period average` : undefined,
  })), [sym, c.blue, c.orange, ex.mean]);

  const stats: Stat[] = [
    { label: 'Total', value: fmt(sym, ex.total), note: `${trend.length} days` },
    { label: 'Daily average', value: fmt(sym, ex.mean) },
    { label: 'Best day', value: ex.best ? fmt(sym, ex.best.value) : '—', note: ex.best ? shortDate(ex.best.row.date) : undefined },
    { label: 'Weakest day', value: ex.worst ? fmt(sym, ex.worst.value) : '—', note: ex.worst ? shortDate(ex.worst.row.date) : undefined },
  ];
  return (
    <ChartCard title="Daily revenue" subtitle="Room revenue earned each night. The line smooths it over the last 7 days."
      legend={[{ label: 'Daily revenue', color: c.blue }, { label: '7-day average', color: c.orange, kind: 'line' }]}
      stats={stats} height={height}
      table={{ columns: ['Date', 'Revenue', '7-day average'], rows: data.map(d => [longDate(d.date), fmt(sym, d.revenue), fmt(sym, d.avg7)]) }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 16, right: 104, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={c.grid} />
          <XAxis dataKey="date" tickFormatter={shortDate} interval={trendTicks(data.length)} tick={AXIS_TICK(c)} tickLine={false} axisLine={{ stroke: c.grid }} minTickGap={24} />
          <YAxis domain={[0, axis.top]} ticks={axis.ticks} tickFormatter={money(sym)} tick={AXIS_TICK(c)} tickLine={false} axisLine={false} width={64} />
          <Tooltip content={tip} cursor={{ fill: c.grid, fillOpacity: 0.5 }} />
          <Bar dataKey="revenue" fill={c.blue} maxBarSize={24} radius={[4, 4, 0, 0]} />
          <Line dataKey="avg7" type="monotone" stroke={c.orange} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: c.surface, strokeWidth: 2 }} />
          {ex.mean > 0 && <ReferenceLine y={ex.mean} stroke={c.tick} strokeWidth={1.5} strokeDasharray="6 4" label={{ value: `Avg ${money(sym)(ex.mean)}`, position: 'right', fill: c.tick, fontSize: 12 }} />}
        </ComposedChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

/** Share of rooms occupied each night, with the period average and the peak and low marked. */
const OccupancyTrendChart = ({ trend, height }: { trend: { date: string; occupied: number; total: number; rate: number }[]; height: number }) => {
  const c = useChartColors();
  const ex = extremes(trend, t => t.rate);
  const tip = useMemo(() => tooltipFor(row => ({
    title: longDate(row.date),
    rows: [
      { label: 'Occupancy', value: `${row.rate}%`, color: c.green },
      { label: 'Rooms occupied', value: `${row.occupied} of ${row.total}` },
    ],
    footer: `${Math.abs(row.rate - ex.mean).toFixed(0)} points ${row.rate >= ex.mean ? 'above' : 'below'} the period average`,
  })), [c.green, ex.mean]);
  const axis = percentAxis(ex.best?.value ?? 0);
  const marks = ex.best && ex.worst && ex.best.row.date !== ex.worst.row.date && ex.best.value !== ex.worst.value ? [ex.best, ex.worst] : [];

  const stats: Stat[] = [
    { label: 'Average', value: `${ex.mean.toFixed(1)}%`, note: `${trend.length} days` },
    { label: 'Peak', value: ex.best ? `${ex.best.value}%` : '—', note: ex.best ? shortDate(ex.best.row.date) : undefined },
    { label: 'Lowest', value: ex.worst ? `${ex.worst.value}%` : '—', note: ex.worst ? shortDate(ex.worst.row.date) : undefined },
    { label: 'Days above 80%', value: String(trend.filter(t => t.rate >= 80).length), note: `of ${trend.length}` },
  ];
  return (
    <ChartCard title="Occupancy" subtitle="Share of the hotel's rooms that were occupied each night." stats={stats} height={height}
      table={{ columns: ['Date', 'Occupancy', 'Rooms occupied', 'Total rooms'], rows: trend.map(t => [longDate(t.date), `${t.rate}%`, t.occupied, t.total]) }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={trend} margin={{ top: 24, right: 104, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={c.grid} />
          <XAxis dataKey="date" tickFormatter={shortDate} interval={trendTicks(trend.length)} tick={AXIS_TICK(c)} tickLine={false} axisLine={{ stroke: c.grid }} minTickGap={24} />
          <YAxis domain={[0, axis.top]} ticks={axis.ticks} tickFormatter={v => `${v}%`} tick={AXIS_TICK(c)} tickLine={false} axisLine={false} width={48} />
          <Tooltip content={tip} cursor={{ stroke: c.tick, strokeWidth: 1 }} />
          <Area dataKey="rate" type="monotone" stroke={c.green} strokeWidth={2} fill={c.green} fillOpacity={0.1} dot={false} activeDot={{ r: 4, fill: c.green, stroke: c.surface, strokeWidth: 2 }} />
          <ReferenceLine y={ex.mean} stroke={c.tick} strokeWidth={1.5} strokeDasharray="6 4" label={{ value: `Avg ${ex.mean.toFixed(0)}%`, position: 'right', fill: c.tick, fontSize: 12 }} />
          {marks.map((m, i) => (
            <ReferenceDot key={i} x={m.row.date} y={m.value} r={5} fill={c.green} stroke={c.surface} strokeWidth={2}
              label={{ value: `${i === 0 ? 'Peak' : 'Low'} ${m.value}%`, position: i === 0 ? 'top' : 'right', fill: c.text, fontSize: 12, fontWeight: 600 }} />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

/** How many rooms were occupied each night, against the number the hotel has. */
const RoomsPerNightChart = ({ trend, height }: { trend: { date: string; occupied: number; total: number }[]; height: number }) => {
  const c = useChartColors();
  const total = trend[0]?.total ?? 0;
  const axis = niceAxis(total);
  const tip = useMemo(() => tooltipFor(row => ({
    title: longDate(row.date),
    rows: [{ label: 'Rooms occupied', value: `${row.occupied} of ${row.total}`, color: c.green }, { label: 'Rooms free', value: String(Math.max(0, row.total - row.occupied)) }],
  })), [c.green]);
  return (
    <ChartCard title="Rooms occupied per night" subtitle="Each column is one night. The dashed line is every room in the hotel." height={height}
      table={{ columns: ['Date', 'Occupied', 'Total rooms'], rows: trend.map(t => [longDate(t.date), t.occupied, t.total]) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={trend} margin={{ top: 16, right: 104, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={c.grid} />
          <XAxis dataKey="date" tickFormatter={shortDate} interval={trendTicks(trend.length)} tick={AXIS_TICK(c)} tickLine={false} axisLine={{ stroke: c.grid }} minTickGap={24} />
          <YAxis allowDecimals={false} domain={[0, axis.top]} ticks={axis.ticks} tick={AXIS_TICK(c)} tickLine={false} axisLine={false} width={40} />
          <Tooltip content={tip} cursor={{ fill: c.grid, fillOpacity: 0.5 }} />
          <Bar dataKey="occupied" fill={c.green} maxBarSize={24} radius={[4, 4, 0, 0]} />
          {total > 0 && <ReferenceLine y={total} stroke={c.tick} strokeWidth={1.5} strokeDasharray="6 4" label={{ value: `All ${total} rooms`, position: 'right', fill: c.tick, fontSize: 12 }} />}
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

/** The average for each day of the week over the period, with the strongest day in full colour. */
const WeekdayChart = ({ title, subtitle, rows, color, format, unit, height = 300, axisFormat = compact }: {
  title: string; subtitle: string; rows: { day: string; mean: number; n: number }[]; color: string; format: (v: number) => string; unit: string; height?: number; axisFormat?: (v: number) => string;
}) => {
  const c = useChartColors();
  const top = Math.max(...rows.map(r => r.mean));
  const axis = niceAxis(top);
  const tip = useMemo(() => tooltipFor(row => ({
    title: String(row.day), rows: [{ label: unit, value: format(row.mean), color }], footer: `Average of ${row.n} ${row.n === 1 ? 'day' : 'days'}`,
  })), [color, format, unit]);
  return (
    <ChartCard title={title} subtitle={subtitle} height={height}
      table={{ columns: ['Weekday', unit, 'Days counted'], rows: rows.map(r => [r.day, format(r.mean), r.n]) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 24, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={c.grid} />
          <XAxis dataKey="day" tick={AXIS_TICK(c)} tickLine={false} axisLine={{ stroke: c.grid }} />
          <YAxis domain={[0, axis.top]} ticks={axis.ticks} tickFormatter={axisFormat} tick={AXIS_TICK(c)} tickLine={false} axisLine={false} width={60} />
          <Tooltip content={tip} cursor={{ fill: c.grid, fillOpacity: 0.5 }} />
          <Bar dataKey="mean" maxBarSize={40} radius={[4, 4, 0, 0]}>
            {rows.map(r => <Cell key={r.day} fill={color} fillOpacity={r.mean === top && top > 0 ? 1 : 0.5} />)}
            <LabelList dataKey="mean" position="top" formatter={(v: number) => format(v)} fill={c.text} fillOpacity={1} fontSize={12} fontWeight={600} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

/** One column per month with its value on the cap; the tooltip adds the change since the month before. */
const MonthlyChart = ({ title, subtitle, rows, color, format, unit, height = 340, axisFormat = compact }: {
  title: string; subtitle: string; rows: { month: string; value: number }[]; color: string; format: (v: number) => string; unit: string; height?: number; axisFormat?: (v: number) => string;
}) => {
  const c = useChartColors();
  const axis = niceAxis(Math.max(0, ...rows.map(r => r.value)));
  const data = useMemo(() => rows.map((r, i) => ({ ...r, change: changePct(rows[i - 1]?.value, r.value) })), [rows]);
  const tip = useMemo(() => tooltipFor(row => ({
    title: monthLabel(row.month, true), rows: [{ label: unit, value: format(row.value), color }],
    footer: row.change === null ? undefined : `${row.change >= 0 ? '+' : ''}${row.change}% on the month before`,
  })), [color, format, unit]);
  return (
    <ChartCard title={title} subtitle={subtitle} height={height}
      table={{ columns: ['Month', unit, 'Change'], rows: data.map(d => [monthLabel(d.month), format(d.value), d.change === null ? '—' : `${d.change >= 0 ? '+' : ''}${d.change}%`]) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 24, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={c.grid} />
          <XAxis dataKey="month" tickFormatter={m => monthLabel(m, false)} tick={AXIS_TICK(c)} tickLine={false} axisLine={{ stroke: c.grid }} />
          <YAxis domain={[0, axis.top]} ticks={axis.ticks} tickFormatter={axisFormat} tick={AXIS_TICK(c)} tickLine={false} axisLine={false} width={64} />
          <Tooltip content={tip} cursor={{ fill: c.grid, fillOpacity: 0.5 }} />
          <Bar dataKey="value" fill={color} maxBarSize={36} radius={[4, 4, 0, 0]}>
            <LabelList dataKey="value" position="top" formatter={(v: number) => axisFormat(v)} fill={c.text} fillOpacity={1} fontSize={12} fontWeight={600} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

/** Categories ranked by a measure, longest bar first, each with its value at the end of the bar. */
const RankChart = ({ title, subtitle, rows, color, format, unit, extra }: {
  title: string; subtitle: string; rows: { name: string; value: number; share: number; detail: string }[]; color: string; format: (v: number) => string; unit: string;
  extra?: { columns: string[]; rows: (string | number)[][] };
}) => {
  const c = useChartColors();
  const tip = useMemo(() => tooltipFor(row => ({
    title: String(row.name), rows: [{ label: unit, value: format(row.value), color }], footer: `${row.share}% of the total · ${row.detail}`,
  })), [color, format, unit]);
  return (
    <ChartCard title={title} subtitle={subtitle} height={Math.max(180, rows.length * 48 + 24)}
      table={extra ?? { columns: ['Name', unit, 'Share'], rows: rows.map(r => [r.name, format(r.value), `${r.share}%`]) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 88, bottom: 0, left: 0 }}>
          <XAxis type="number" hide domain={[0, 'dataMax']} />
          <YAxis type="category" dataKey="name" width={132} tick={{ ...AXIS_TICK(c), fill: c.text }} tickLine={false} axisLine={false} />
          <Tooltip content={tip} cursor={{ fill: c.grid, fillOpacity: 0.5 }} />
          <Bar dataKey="value" fill={color} barSize={22} radius={[0, 4, 4, 0]}>
            <LabelList dataKey="value" position="right" formatter={(v: number) => format(v)} fill={c.text} fontSize={13} fontWeight={600} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
};

const StatTiles = ({ items, cols }: { items: { label: string; value: string | number }[]; cols: string }) => (
  <div className={`grid gap-4 ${cols}`}>
    {items.map(({ label, value }) => (
      <div key={label} className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 text-center">
        <p className="text-2xl font-bold text-gray-800 dark:text-white">{value}</p>
        <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">{label}</p>
      </div>
    ))}
  </div>
);

const DetailTable = ({ columns, rows }: { columns: string[]; rows: (string | number)[][] }) => (
  <div className="overflow-x-auto">
    <table className="min-w-full text-sm">
      <thead>
        <tr className="border-b dark:border-gray-700">
          {columns.map((c, i) => <th key={c} className={`py-2 px-4 text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-gray-300 ${i === 0 ? 'text-left' : 'text-right'}`}>{c}</th>)}
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
        {rows.map((row, r) => (
          <tr key={r}>{row.map((cell, i) => <td key={i} className={`py-2.5 px-4 tabular-nums ${i === 0 ? 'text-left font-medium text-gray-900 dark:text-white' : 'text-right text-gray-700 dark:text-gray-300'}`}>{cell}</td>)}</tr>
        ))}
      </tbody>
    </table>
  </div>
);

const shareOf = (value: number, total: number) => (total > 0 ? Math.round((value / total) * 100) : 0);

// ─── Tab: Overview ────────────────────────────────────────────────────────────

const OverviewTab = ({ kpis, period }: { kpis: KPIs | null; period: Period }) => {
  const sym = kpis?.currencySymbol ?? '$';
  const c = useChartColors();
  const [trend, setTrend] = useState<{ date: string; revenue: number; bookings: number }[]>([]);
  const [occ,   setOcc]   = useState<{ date: string; occupied: number; total: number; rate: number }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      analyticsApi.getRevenueTrend(period),
      analyticsApi.getOccupancyTrend(period),
    ]).then(([r, o]) => {
      setTrend(r.trend);
      setOcc(o.trend);
    }).catch(reportError).finally(() => setLoading(false));
  }, [period]);

  const revenueByDay = useMemo(() => byWeekday(trend, t => t.date, t => t.revenue), [trend]);
  const occupancyByDay = useMemo(() => byWeekday(occ, t => t.date, t => t.rate), [occ]);

  if (!kpis) return <Spinner />;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard label="Total Revenue" value={fmt(sym, kpis.totalRevenue)}
          sub={`${period} period`} accent="bg-green-100 dark:bg-green-900/30"
          icon={<TrendingUpIcon className="w-5 h-5 text-green-600 dark:text-green-400" />} />
        <KPICard label="Occupancy" value={`${kpis.occupancyRate}%`}
          sub={`${kpis.occupiedRooms} / ${kpis.totalRooms} rooms`} accent="bg-blue-100 dark:bg-blue-900/30"
          icon={<BedDoubleIcon className="w-5 h-5 text-blue-600 dark:text-blue-400" />} />
        <KPICard label="RevPAR" value={fmt(sym, kpis.revPAR)}
          sub="Revenue per available room" accent="bg-purple-100 dark:bg-purple-900/30"
          icon={<ZapIcon className="w-5 h-5 text-purple-600 dark:text-purple-400" />} />
        <KPICard label="ADR" value={fmt(sym, kpis.adr)}
          sub="Avg daily rate per sold room" accent="bg-amber-100 dark:bg-amber-900/30"
          icon={<BarChart2Icon className="w-5 h-5 text-amber-600 dark:text-amber-400" />} />
      </div>

      {loading ? <Spinner /> : (
        <>
          <RevenueTrendChart trend={trend} sym={sym} height={380} />
          <OccupancyTrendChart trend={occ} height={380} />
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <WeekdayChart title="Revenue by weekday" subtitle={`Average room revenue for each day of the week, last ${period === '30d' ? 30 : 90} days.`}
              rows={revenueByDay} color={c.blue} format={whole(sym)} axisFormat={money(sym)} unit="Average revenue" />
            <WeekdayChart title="Occupancy by weekday" subtitle={`Average occupancy for each day of the week, last ${period === '30d' ? 30 : 90} days.`}
              rows={occupancyByDay} color={c.green} format={v => `${v.toFixed(0)}%`} axisFormat={v => `${v}%`} unit="Average occupancy" />
          </div>
        </>
      )}

      <StatTiles cols="grid-cols-2 lg:grid-cols-4" items={[
        { label: 'Total Bookings', value: kpis.totalBookings.toLocaleString() },
        { label: 'Total Room Nights', value: kpis.totalNights.toLocaleString() },
        { label: 'Avg Length of Stay', value: `${kpis.avgStay} nights` },
        { label: 'Total Rooms', value: kpis.totalRooms.toString() },
      ]} />
    </div>
  );
};

// ─── Tab: Revenue ─────────────────────────────────────────────────────────────

const RevenueTab = ({ kpis, period }: { kpis: KPIs | null; period: Period }) => {
  const sym = kpis?.currencySymbol ?? '$';
  const c = useChartColors();
  const [trend,    setTrend]    = useState<{ date: string; revenue: number; bookings: number }[]>([]);
  const [byType,   setByType]   = useState<{ name: string; revenue: number; count: number }[]>([]);
  const [monthly,  setMonthly]  = useState<{ month: string; revenue: number; bookings: number; nights: number }[]>([]);
  const [loading,  setLoading]  = useState(true);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      analyticsApi.getRevenueTrend(period),
      analyticsApi.getRevenueByType(),
      analyticsApi.getMonthlySummary(),
    ]).then(([r, t, m]) => {
      setTrend(r.trend);
      setByType(t.breakdown);
      setMonthly(m.summary);
    }).catch(reportError).finally(() => setLoading(false));
  }, [period]);

  const byDay = useMemo(() => byWeekday(trend, t => t.date, t => t.revenue), [trend]);
  const monthlyRevenue = useMemo(() => monthly.map(m => ({ month: m.month, value: m.revenue })), [monthly]);
  const typeTotal = byType.reduce((s, t) => s + t.revenue, 0);
  const typeRows = byType.map(t => ({ name: t.name, value: t.revenue, share: shareOf(t.revenue, typeTotal), detail: `${t.count} booking${t.count === 1 ? '' : 's'}` }));

  if (loading) return <Spinner />;

  return (
    <div className="space-y-6">
      <StatTiles cols="grid-cols-1 sm:grid-cols-3" items={[
        { label: 'Total Revenue', value: fmt(sym, kpis?.totalRevenue ?? 0) },
        { label: 'RevPAR', value: fmt(sym, kpis?.revPAR ?? 0) },
        { label: 'ADR', value: fmt(sym, kpis?.adr ?? 0) },
      ]} />

      <RevenueTrendChart trend={trend} sym={sym} height={420} />

      <MonthlyChart title="Monthly revenue" subtitle="Room revenue earned in each of the last 12 months."
        rows={monthlyRevenue} color={c.blue} format={v => fmt(sym, v)} axisFormat={money(sym)} unit="Revenue" />

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <WeekdayChart title="Revenue by weekday" subtitle="Which days of the week earn the most."
          rows={byDay} color={c.blue} format={whole(sym)} axisFormat={money(sym)} unit="Average revenue" />
        {typeRows.length > 0 && (
          <RankChart title="Revenue by room type" subtitle="Which room types earn the most." rows={typeRows} color={c.blue} format={whole(sym)} unit="Revenue" />
        )}
      </div>

      {byType.length > 0 && (
        <SectionCard title="Room type detail">
          <DetailTable columns={['Room type', 'Revenue', 'Bookings', 'Avg / booking', 'Share']}
            rows={byType.map(t => [t.name, fmt(sym, t.revenue), t.count, t.count ? fmt(sym, t.revenue / t.count) : '—', `${shareOf(t.revenue, typeTotal)}%`])} />
        </SectionCard>
      )}
    </div>
  );
};

// ─── Tab: Occupancy ───────────────────────────────────────────────────────────

const OccupancyTab = ({ kpis, period }: { kpis: KPIs | null; period: Period }) => {
  const c = useChartColors();
  const [trend, setTrend] = useState<{ date: string; occupied: number; total: number; rate: number }[]>([]);
  const [todayArrivals,   setArrivals]   = useState(0);
  const [todayDepartures, setDepartures] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      analyticsApi.getOccupancyTrend(period),
      dashboardApi.getArrivals().catch(() => ({ count: 0 })),
      dashboardApi.getDepartures().catch(() => ({ count: 0 })),
    ]).then(([o, arr, dep]) => {
      setTrend(o.trend);
      setArrivals(arr.count);
      setDepartures(dep.count);
    }).catch(reportError).finally(() => setLoading(false));
  }, [period]);

  const byDay = useMemo(() => byWeekday(trend, t => t.date, t => t.rate), [trend]);

  if (loading) return <Spinner />;

  return (
    <div className="space-y-6">
      <StatTiles cols="grid-cols-2 lg:grid-cols-4" items={[
        { label: 'Current Occupancy', value: `${kpis?.occupancyRate ?? 0}%` },
        { label: 'Occupied Rooms', value: `${kpis?.occupiedRooms ?? 0} / ${kpis?.totalRooms ?? 0}` },
        { label: 'Arriving Today', value: todayArrivals },
        { label: 'Departing Today', value: todayDepartures },
      ]} />

      <OccupancyTrendChart trend={trend} height={420} />
      <RoomsPerNightChart trend={trend} height={340} />
      <WeekdayChart title="Occupancy by weekday" subtitle={`Average occupancy for each day of the week, last ${period === '30d' ? 30 : 90} days.`}
        rows={byDay} color={c.green} format={v => `${v.toFixed(0)}%`} axisFormat={v => `${v}%`} unit="Average occupancy" />
    </div>
  );
};

// ─── Tab: Bookings ────────────────────────────────────────────────────────────

const BookingsTab = ({ kpis }: { kpis: KPIs | null }) => {
  const sym = kpis?.currencySymbol ?? '$';
  const c = useChartColors();
  const [channels, setChannels] = useState<{ channel: string; count: number; revenue: number }[]>([]);
  const [monthly,  setMonthly]  = useState<{ month: string; bookings: number; nights: number }[]>([]);
  const [loading,  setLoading]  = useState(true);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      analyticsApi.getBookingChannels(),
      analyticsApi.getMonthlySummary(),
    ]).then(([ch, m]) => {
      setChannels(ch.channels);
      setMonthly(m.summary);
    }).catch(reportError).finally(() => setLoading(false));
  }, []);

  const bookingsByMonth = useMemo(() => monthly.map(m => ({ month: m.month, value: m.bookings })), [monthly]);
  const nightsByMonth = useMemo(() => monthly.map(m => ({ month: m.month, value: m.nights })), [monthly]);

  if (loading) return <Spinner />;

  const totalBookings = channels.reduce((s, ch) => s + ch.count, 0);
  const channelRows = channels.map(ch => ({
    name: ch.channel, value: ch.count, share: shareOf(ch.count, totalBookings), detail: `${fmt(sym, ch.revenue)} revenue`,
  }));

  return (
    <div className="space-y-6">
      <StatTiles cols="grid-cols-2 lg:grid-cols-3" items={[
        { label: 'Total Bookings', value: kpis?.totalBookings.toLocaleString() ?? '—' },
        { label: 'Avg Length of Stay', value: `${kpis?.avgStay ?? 0} nights` },
        { label: 'Avg Revenue / Booking', value: kpis && kpis.totalBookings > 0 ? fmt(sym, kpis.totalRevenue / kpis.totalBookings) : '—' },
      ]} />

      {channels.length === 0 ? (
        <SectionCard title="Booking channels"><EmptyState message="No bookings in this period." /></SectionCard>
      ) : (
        <>
          <RankChart title="Bookings by channel" subtitle="Where bookings come from, most first." rows={channelRows} color={c.violet} format={v => v.toLocaleString()} unit="Bookings"
            extra={{ columns: ['Channel', 'Bookings', 'Share', 'Revenue'], rows: channels.map(ch => [ch.channel, ch.count, `${shareOf(ch.count, totalBookings)}%`, fmt(sym, ch.revenue)]) }} />
          <SectionCard title="Channel detail">
            <DetailTable columns={['Channel', 'Bookings', 'Share', 'Revenue', 'Avg / booking']}
              rows={channels.map(ch => [ch.channel, ch.count, `${shareOf(ch.count, totalBookings)}%`, fmt(sym, ch.revenue), ch.count ? fmt(sym, ch.revenue / ch.count) : '—'])} />
          </SectionCard>
        </>
      )}

      <MonthlyChart title="Monthly bookings" subtitle="Bookings with an arrival in each of the last 12 months."
        rows={bookingsByMonth} color={c.violet} format={v => v.toLocaleString()} unit="Bookings" />
      <MonthlyChart title="Monthly room nights" subtitle="Room nights sold in each of the last 12 months."
        rows={nightsByMonth} color={c.violet} format={v => v.toLocaleString()} unit="Room nights" height={300} />
    </div>
  );
};

// ─── Main ─────────────────────────────────────────────────────────────────────

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'overview',  label: 'Overview',  icon: <BarChart2Icon className="w-4 h-4" /> },
  { id: 'revenue',   label: 'Revenue',   icon: <TrendingUpIcon className="w-4 h-4" /> },
  { id: 'occupancy', label: 'Occupancy', icon: <BedDoubleIcon className="w-4 h-4" /> },
  { id: 'bookings',  label: 'Bookings',  icon: <CalendarDaysIcon className="w-4 h-4" /> },
  { id: 'receivables', label: 'Receivables', icon: <WalletIcon className="w-4 h-4" /> },
];

const Reports = () => {
  const [tab,    setTab]    = useState<Tab>('overview');
  const [period, setPeriod] = useState<Period>('30d');
  const [kpis,   setKpis]   = useState<KPIs | null>(null);
  const [kpiLoading, setKpiLoading] = useState(true);

  const loadKPIs = useCallback(() => {
    setKpiLoading(true);
    analyticsApi.getKPIs(period)
      .then(setKpis)
      .catch(reportError)
      .finally(() => setKpiLoading(false));
  }, [period]);

  useEffect(() => { loadKPIs(); }, [loadKPIs]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
        <div className="px-6 py-4 border-b dark:border-gray-700 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-gray-800 dark:text-white">Reports & Analytics</h2>
          <div className="flex items-center gap-2 flex-wrap">
            <PeriodToggle value={period} onChange={p => { setPeriod(p); }} />
            <button onClick={loadKPIs} className="p-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700">
              <RefreshCwIcon className="w-4 h-4" />
            </button>
            <div className="h-4 w-px bg-gray-200 dark:bg-gray-600" />
            <a href="/api/export/reservations" download className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
              <DownloadIcon className="w-3.5 h-3.5" /> Reservations
            </a>
            <a href="/api/export/guests" download className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700">
              <DownloadIcon className="w-3.5 h-3.5" /> Guests
            </a>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b dark:border-gray-700 px-6 overflow-x-auto scrollbar-hide">
          {TABS.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 dark:border-blue-400'
                  : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
              }`}>
              {t.icon}{t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      {tab === 'receivables' ? <ReceivablesTab /> : kpiLoading ? <Spinner /> : (
        <>
          {tab === 'overview'  && <OverviewTab  kpis={kpis} period={period} />}
          {tab === 'revenue'   && <RevenueTab   kpis={kpis} period={period} />}
          {tab === 'occupancy' && <OccupancyTab kpis={kpis} period={period} />}
          {tab === 'bookings'  && <BookingsTab  kpis={kpis} />}
        </>
      )}
    </div>
  );
};

export default Reports;
