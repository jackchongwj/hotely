import { useEffect, useState } from 'react';
import { BedDouble, DollarSign, LogIn, LogOut } from 'lucide-react';
import { dashboardApi } from '../../services/api';
import { RevenueChart } from './RevenueChart';
import { RoomStatusGrid } from './RoomStatusGrid';
import { RecentReservations } from './RecentReservations';
import { UpcomingCheckins } from './UpcomingCheckins';
import { StatCard } from './StatCard';
import { reportError } from '../../lib/toast';
import { useCurrency } from '../../context/CurrencyContext';

const Overview = () => {
  const { money } = useCurrency();
  const [occupancy, setOccupancy] = useState<{ rate: number } | null>(null);
  const [revenue, setRevenue] = useState<number | null>(null);
  const [arrivals, setArrivals] = useState<number | null>(null);
  const [departures, setDepartures] = useState<number | null>(null);
  const [settled, setSettled] = useState({ occupancy: false, revenue: false, arrivals: false, departures: false });

  useEffect(() => {
    const done = (key: keyof typeof settled) => setSettled(s => ({ ...s, [key]: true }));
    dashboardApi.getOccupancy().then(setOccupancy).catch(reportError).finally(() => done('occupancy'));
    dashboardApi.getDailyRevenue().then(r => setRevenue(r.revenue)).catch(reportError).finally(() => done('revenue'));
    dashboardApi.getArrivals().then(r => setArrivals(r.count)).catch(reportError).finally(() => done('arrivals'));
    dashboardApi.getDepartures().then(r => setDepartures(r.count)).catch(reportError).finally(() => done('departures'));
  }, []);

  const stats = [
    {
      title: 'Occupancy Rate',
      value: occupancy != null ? `${occupancy.rate}%` : '—',
      change: '',
      changeType: 'positive' as const,
      icon: BedDouble,
      loading: !settled.occupancy,
    },
    {
      title: "Today's Revenue",
      value: revenue != null ? money(revenue) : '—',
      change: '',
      changeType: 'positive' as const,
      icon: DollarSign,
      loading: !settled.revenue,
    },
    {
      title: 'Check-ins Today',
      value: arrivals != null ? String(arrivals) : '—',
      change: '',
      changeType: 'positive' as const,
      icon: LogIn,
      loading: !settled.arrivals,
    },
    {
      title: 'Check-outs Today',
      value: departures != null ? String(departures) : '—',
      change: '',
      changeType: 'positive' as const,
      icon: LogOut,
      loading: !settled.departures,
    },
  ];

  return (
    <div className="space-y-8 max-w-[1600px] mx-auto">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {stats.map((stat, index) => (
          <StatCard key={stat.title} {...stat} index={index} />
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <RecentReservations />
        </div>
        <div>
          <UpcomingCheckins />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <RevenueChart />
        </div>
        <div>
          <RoomStatusGrid />
        </div>
      </div>
    </div>
  );
};

export default Overview;
