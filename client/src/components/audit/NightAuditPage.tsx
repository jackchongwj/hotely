import { Bone, SkeletonList, SkeletonRegion, SkeletonTiles } from '../common/Skeleton';
import { useCallback, useEffect, useState } from 'react';
import { MoonIcon } from 'lucide-react';
import { nightAuditApi, AuditPreview, AuditRun, AuditFigures } from '../../services/api';
import { toastSuccess, reportError } from '../../lib/toast';
import { confirm } from '../../lib/confirm';
import { useCurrency } from '../../context/CurrencyContext';
import EmptyState from '../common/EmptyState';

const card = 'bg-white dark:bg-gray-800 rounded-lg shadow';
const th = 'px-6 py-2 text-left font-medium';

const longDate = (key: string) => new Date(`${key}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortDate = (key: string) => new Date(`${key}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

const Figure = ({ label, value }: { label: string; value: string }) => (
  <div>
    <dt className="text-xs uppercase text-gray-600 dark:text-gray-400">{label}</dt>
    <dd className="mt-1 text-lg font-medium text-gray-800 dark:text-gray-100">{value}</dd>
  </div>
);

const Figures = ({ f }: { f: AuditFigures }) => {
  const { money } = useCurrency();
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-4">
      <Figure label="Occupancy" value={`${f.occupancy.toFixed(1)}%`} />
      <Figure label="ADR" value={money(f.adr, true)} />
      <Figure label="RevPAR" value={money(f.revpar, true)} />
      <Figure label="Room revenue" value={money(f.roomRevenue, true)} />
      <Figure label="Rooms sold" value={`${f.nightsSold} of ${f.roomsAvailable}`} />
      <Figure label="Arrivals" value={String(f.arrivals)} />
      <Figure label="Departures" value={String(f.departures)} />
      <Figure label="No-shows" value={String(f.noShows)} />
    </dl>
  );
};

/** Closes the business date: what to check first, the day's figures, and the history of days already closed. */
const NightAuditPage = () => {
  const { money } = useCurrency();
  const [preview, setPreview] = useState<AuditPreview | null>(null);
  const [runs, setRuns] = useState<AuditRun[] | null>(null);
  const [noShows, setNoShows] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, h] = await Promise.all([nightAuditApi.preview(), nightAuditApi.history()]);
      setPreview(p); setRuns(h.runs); setNoShows(new Set());
    } catch (err) { reportError(err); setRuns([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const toggle = (id: string) => setNoShows((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const run = async () => {
    if (!preview) return;
    const lines = [`This closes ${longDate(preview.businessDate)} and moves the business date to the next day. It cannot be undone.`];
    if (noShows.size) lines.push(`${noShows.size} arrival${noShows.size === 1 ? '' : 's'} will be marked as no-show and cancelled.`);
    if (!await confirm(lines.join(' '), { title: `Close ${shortDate(preview.businessDate)}?`, confirmLabel: 'Run night audit' })) return;
    setBusy(true);
    try {
      await nightAuditApi.run([...noShows]);
      toastSuccess(`${shortDate(preview.businessDate)} closed`);
      await load();
    } catch (err) { reportError(err); load(); } finally { setBusy(false); }
  };

  if (!preview) return (
    <SkeletonRegion label="Loading night audit" className="space-y-6">
      <div className={`${card} p-6 space-y-3`}><Bone className="h-4 w-32" /><Bone className="h-8 w-56" /><Bone className="h-3 w-72 max-w-full" /></div>
      <div className={`${card} p-6`}><SkeletonList n={3} lead={false} trail={false} /></div>
      <SkeletonTiles n={4} />
    </SkeletonRegion>
  );
  const { checks, figures } = preview;
  const open = checks.arrivalsNotCheckedIn.length + checks.departuresNotCheckedOut.length + checks.occupiedWithoutStay.length;

  return (
    <div className="space-y-6 min-w-0">
      <section className={`${card} px-6 py-5 flex flex-wrap items-center justify-between gap-4`} aria-label="Business date">
        <div>
          <p className="text-xs uppercase text-gray-600 dark:text-gray-400">Business date</p>
          <p className="mt-1 text-xl font-medium text-gray-800 dark:text-gray-100">{longDate(preview.businessDate)}</p>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            {preview.canRun ? 'This day has ended and is ready to close.' : 'This day has not ended yet, so it cannot be closed.'}
            {' '}The audit also runs by itself after 03:00 hotel time.
            {preview.lastRun && ` Last closed: ${shortDate(preview.lastRun.businessDate)} (${preview.lastRun.mode === 'auto' ? 'automatic' : 'manual'}).`}
          </p>
        </div>
        <button type="button" onClick={run} disabled={!preview.canRun || busy}
          className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed">
          <MoonIcon className="h-4 w-4" /> {busy ? 'Running…' : 'Run night audit'}
        </button>
      </section>

      <section className={card} aria-label="Before closing">
        <div className="px-6 py-4 border-b dark:border-gray-700">
          <h2 className="text-base font-medium text-gray-800 dark:text-gray-100">Before closing</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            {open === 0 ? 'Nothing is out of order.' : 'These do not stop the audit, but they are easier to put right today than after the date has moved on.'}
          </p>
        </div>
        <div className="divide-y divide-gray-100 dark:divide-gray-700">
          <div className="px-6 py-4">
            <h3 className="text-sm font-medium text-gray-700 dark:text-gray-200">Arrivals not checked in ({checks.arrivalsNotCheckedIn.length})</h3>
            {checks.arrivalsNotCheckedIn.length === 0 ? <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">Everyone due has arrived.</p> : (
              <ul className="mt-2 space-y-1">
                {checks.arrivalsNotCheckedIn.map((r) => (
                  <li key={r.id}>
                    <label className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300">
                      <input type="checkbox" checked={noShows.has(r.id)} onChange={() => toggle(r.id)} disabled={!preview.canRun} />
                      <span className="font-mono text-xs">{r.reservationId}</span><span>{r.guest}</span>
                      <span className="text-xs text-gray-500 dark:text-gray-400">Mark as no-show</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="px-6 py-4">
            <h3 className="text-sm font-medium text-gray-700 dark:text-gray-200">Departures not checked out ({checks.departuresNotCheckedOut.length})</h3>
            {checks.departuresNotCheckedOut.length === 0 ? <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">Everyone due to leave has left.</p> : (
              <ul className="mt-2 space-y-1 text-sm text-gray-700 dark:text-gray-300">
                {checks.departuresNotCheckedOut.map((r) => <li key={r.id}><span className="font-mono text-xs mr-3">{r.reservationId}</span>{r.guest}</li>)}
              </ul>
            )}
          </div>
          <div className="px-6 py-4">
            <h3 className="text-sm font-medium text-gray-700 dark:text-gray-200">Rooms occupied with no guest in the house ({checks.occupiedWithoutStay.length})</h3>
            {checks.occupiedWithoutStay.length === 0 ? <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">Every occupied room has a stay.</p> : (
              <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">{checks.occupiedWithoutStay.map((r) => `Room ${r.roomNumber}`).join(', ')}</p>
            )}
          </div>
        </div>
      </section>

      <section className={`${card} px-6 py-5`} aria-label="The day so far">
        <h2 className="text-base font-medium text-gray-800 dark:text-gray-100">{preview.canRun ? 'The day' : 'The day so far'}</h2>
        <div className="mt-4"><Figures f={figures} /></div>
        {Object.keys(figures.payments).length > 0 && (
          <p className="mt-4 text-sm text-gray-600 dark:text-gray-400">
            Payments taken: {Object.entries(figures.payments).map(([m, v]) => `${m.replace('_', ' ')} ${money(v, true)}`).join(' · ')}
          </p>
        )}
      </section>

      <section className={card} aria-label="Days closed">
        <div className="px-6 py-4 border-b dark:border-gray-700"><h2 className="text-base font-medium text-gray-800 dark:text-gray-100">Days closed</h2></div>
        {runs === null ? <SkeletonRegion label="Loading closed days" className="px-6"><SkeletonList n={3} lead={false} /></SkeletonRegion> : runs.length === 0 ? (
          <div className="px-6 py-8"><EmptyState message="No day has been closed yet." sub="The first audit runs after 03:00 hotel time, or when you press Run." /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-gray-600 dark:text-gray-400 uppercase"><tr>{['Date', 'Occupancy', 'ADR', 'RevPAR', 'Room revenue', 'No-shows', 'Closed by'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {runs.map((r) => {
                  const f = r.summary.figures;
                  return (
                    <tr key={r._id}>
                      <td className="px-6 py-2 whitespace-nowrap">{shortDate(r.businessDate)}</td>
                      <td className="px-6 py-2">{f.occupancy.toFixed(1)}%</td>
                      <td className="px-6 py-2">{money(f.adr, true)}</td>
                      <td className="px-6 py-2">{money(f.revpar, true)}</td>
                      <td className="px-6 py-2 font-medium">{money(f.roomRevenue, true)}</td>
                      <td className="px-6 py-2">{f.noShows}</td>
                      <td className="px-6 py-2 text-gray-600 dark:text-gray-400">{r.mode === 'auto' ? 'Automatic' : [r.runBy?.fname, r.runBy?.lname].filter(Boolean).join(' ') || 'Manual'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default NightAuditPage;
