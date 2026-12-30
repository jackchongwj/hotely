import { SkeletonChart, SkeletonRegion } from '../common/Skeleton';
import { useEffect, useState } from 'react';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { dashboardApi } from '../../services/api';
import { reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// The server sends local calendar days as YYYY-MM-DD; read them as local, not UTC, so the weekday label is right.
const weekdayOf = (date: string) => DAY_LABELS[new Date(`${date}T00:00:00`).getDay()];

export function RevenueChart() {
  const { money } = useCurrency();
  const [data, setData] = useState<{ name: string; revenue: number }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    dashboardApi.getWeeklyRevenue()
      .then(({ days }) => setData(days.map((d) => ({ name: weekdayOf(d.date), revenue: d.revenue }))))
      .catch(reportError)
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="bg-white dark:bg-gray-800 p-5 rounded-xl shadow border border-gray-100 dark:border-gray-700">
      <div className="flex justify-between items-center mb-6">
        <div>
          <h3 className="text-lg font-bold text-gray-900 dark:text-gray-100">Revenue Overview</h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">Last 7 days performance</p>
        </div>
      </div>

      <div className="h-[350px] w-full">
        {loading ? <SkeletonRegion label="Loading revenue"><SkeletonChart height={350} /></SkeletonRegion> : (
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#2563eb" stopOpacity={0.3} />
                <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
            <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#9ca3af', fontSize: 12 }} dy={10} />
            <YAxis axisLine={false} tickLine={false} tick={{ fill: '#9ca3af', fontSize: 12 }} tickFormatter={(v) => money(v / 1000, false).replace(/\.\d+$/, '') + 'k'} />
            <Tooltip
              contentStyle={{ backgroundColor: '#111827', border: 'none', borderRadius: '8px', color: '#fff' }}
              itemStyle={{ color: '#60a5fa' }}
              formatter={(value: number) => [money(value), 'Revenue']}
            />
            <Area type="monotone" dataKey="revenue" stroke="#2563eb" strokeWidth={3} fillOpacity={1} fill="url(#colorRevenue)" />
          </AreaChart>
        </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
