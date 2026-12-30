import type { ReactNode } from 'react';
const p = 'animate-pulse motion-reduce:animate-none bg-gray-200 dark:bg-gray-700 rounded';

// ─── Primitives ───────────────────────────────────────────────────────────────

export const SkeletonLine = ({ w = 'full', h = 4, className = '' }: { w?: string; h?: number; className?: string }) => (
  <div className={`${p} h-${h} w-${w} ${className}`} />
);

// ─── Table rows ───────────────────────────────────────────────────────────────

const COL_WIDTHS = ['w-28', 'w-24', 'w-20', 'w-16', 'w-24', 'w-20', 'w-14', 'w-12'];

export const SkeletonTableRows = ({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) => (
  <>
    {Array.from({ length: rows }, (_, r) => (
      <tr key={r} className="border-b border-gray-100 dark:border-gray-700">
        {Array.from({ length: cols }, (_, c) => (
          <td key={c} className="px-4 py-4">
            <div className={`${p} h-4 ${COL_WIDTHS[c % COL_WIDTHS.length]}`} />
          </td>
        ))}
      </tr>
    ))}
  </>
);

// ─── Card ─────────────────────────────────────────────────────────────────────

export const SkeletonCard = ({ lines = 3 }: { lines?: number }) => (
  <div className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg space-y-3">
    <div className={`${p} h-4 w-3/4`} />
    {lines > 1 && <div className={`${p} h-3 w-1/2`} />}
    {lines > 2 && <div className={`${p} h-3 w-5/6`} />}
  </div>
);

export const SkeletonCards = ({ n = 4, lines = 3 }: { n?: number; lines?: number }) => (
  <div className="space-y-3 p-6">
    {Array.from({ length: n }, (_, i) => <SkeletonCard key={i} lines={lines} />)}
  </div>
);

// ─── Activity log rows ────────────────────────────────────────────────────────

export const SkeletonActivityRows = ({ n = 6 }: { n?: number }) => (
  <div className="divide-y divide-gray-100 dark:divide-gray-700">
    {Array.from({ length: n }, (_, i) => (
      <div key={i} className="flex items-start gap-4 px-6 py-4">
        <div className={`${p} h-8 w-8 rounded-full shrink-0`} />
        <div className="flex-1 space-y-2 py-0.5">
          <div className="flex gap-2">
            <div className={`${p} h-4 w-24`} />
            <div className={`${p} h-4 w-16`} />
          </div>
          <div className={`${p} h-3 w-3/4`} />
        </div>
        <div className={`${p} h-3 w-10 shrink-0 mt-1`} />
      </div>
    ))}
  </div>
);

// ─── Kanban (Housekeeping) ────────────────────────────────────────────────────

export const SkeletonKanban = () => (
  <div className="p-4 overflow-x-auto scrollbar-hide">
    <div className="grid grid-cols-3 gap-4 min-w-[640px]">
      {[3, 2, 4].map((count, col) => (
        <div key={col} className="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-700/30 p-4 space-y-3">
          <div className={`${p} h-5 w-24`} />
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="bg-white dark:bg-gray-800 rounded-md p-3 shadow-sm space-y-2">
              <div className={`${p} h-4 w-3/4`} />
              <div className={`${p} h-3 w-1/2`} />
              <div className={`${p} h-3 w-2/3`} />
            </div>
          ))}
        </div>
      ))}
    </div>
  </div>
);

// ─── Shift weekly grid ────────────────────────────────────────────────────────

export const SkeletonShiftGrid = () => (
  <div className="grid grid-cols-7 min-w-[700px]">
    {Array.from({ length: 7 }, (_, i) => (
      <div key={i} className="border-r last:border-r-0 dark:border-gray-700">
        <div className="px-2 py-3 border-b dark:border-gray-700 flex flex-col items-center gap-1">
          <div className={`${p} h-3 w-8`} />
          <div className={`${p} h-5 w-5`} />
        </div>
        <div className="p-1.5 space-y-1.5 min-h-[120px]">
          {i % 3 !== 2 && <div className={`${p} h-14 w-full rounded`} />}
          {i % 4 === 0 && <div className={`${p} h-14 w-full rounded`} />}
        </div>
      </div>
    ))}
  </div>
);

// ─── Compact room cards ───────────────────────────────────────────────────────

export const SkeletonRoomCards = ({ n = 12 }: { n?: number }) => (
  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
    {Array.from({ length: n }, (_, i) => (
      <div key={i} className={`border-l-4 border-l-gray-300 dark:border-l-gray-600 border border-gray-200 dark:border-gray-700 rounded-r-lg rounded-bl-lg p-3 space-y-2`}>
        <div className={`${p} h-6 w-10`} />
        <div className={`${p} h-3 w-20`} />
        <div className={`${p} h-3 w-14`} />
        <div className={`${p} h-6 w-full mt-auto`} />
      </div>
    ))}
  </div>
);

// ─── Stat cards (Dashboard) ───────────────────────────────────────────────────

export const SkeletonStatCards = ({ n = 4 }: { n?: number }) => (
  <div className={`grid grid-cols-1 md:grid-cols-2 gap-4 ${n === 3 ? 'lg:grid-cols-3' : n === 2 ? 'lg:grid-cols-2' : 'lg:grid-cols-4'}`}>
    {Array.from({ length: n }, (_, i) => (
      <div key={i} className="bg-white dark:bg-gray-800 p-4 rounded-lg shadow space-y-3">
        <div className="flex items-center gap-3">
          <div className={`${p} h-12 w-12 rounded-full shrink-0`} />
          <div className="space-y-2 flex-1">
            <div className={`${p} h-3 w-24`} />
            <div className={`${p} h-6 w-16`} />
          </div>
        </div>
      </div>
    ))}
  </div>
);

// ─── Building blocks for the rest of the app ──────────────────────────────────

/** One grey shape. Give it a size with Tailwind classes, e.g. <Bone className="h-4 w-24" />. */
export const Bone = ({ className = '' }: { className?: string }) => <div className={`${p} ${className}`} aria-hidden />;

/** Wraps skeleton content so a screen reader hears one "Loading" instead of nothing. */
export const SkeletonRegion = ({ label = 'Loading', className = '', children }: { label?: string; className?: string; children: ReactNode }) => (
  <div role="status" aria-busy="true" className={className}>
    <span className="sr-only">{label}</span>
    {children}
  </div>
);

const PARAGRAPH_WIDTHS = ['w-full', 'w-11/12', 'w-4/5', 'w-2/3'];

export const SkeletonParagraph = ({ lines = 3 }: { lines?: number }) => (
  <div className="space-y-2" aria-hidden>
    {Array.from({ length: lines }, (_, i) => <Bone key={i} className={`h-3 ${i === lines - 1 ? 'w-1/2' : PARAGRAPH_WIDTHS[i % 3]}`} />)}
  </div>
);

/** Rows of "label above a field", the shape of every settings and edit form. */
export const SkeletonForm = ({ fields = 4, columns = 1 }: { fields?: number; columns?: 1 | 2 }) => (
  <div className={`grid gap-4 ${columns === 2 ? 'sm:grid-cols-2' : ''}`} aria-hidden>
    {Array.from({ length: fields }, (_, i) => (
      <div key={i} className="space-y-2">
        <Bone className="h-3 w-24" />
        <Bone className="h-9 w-full" />
      </div>
    ))}
  </div>
);

/** A simple list: a leading mark, two lines of text and a trailing control. For plan lists, channel lists, card lists. */
export const SkeletonList = ({ n = 4, lead = true, trail = true }: { n?: number; lead?: boolean; trail?: boolean }) => (
  <ul className="divide-y divide-gray-100 dark:divide-gray-700" aria-hidden>
    {Array.from({ length: n }, (_, i) => (
      <li key={i} className="flex items-center gap-4 py-3">
        {lead && <Bone className="h-9 w-9 rounded-full shrink-0" />}
        <div className="flex-1 space-y-2">
          <Bone className="h-4 w-1/3" />
          <Bone className="h-3 w-1/2" />
        </div>
        {trail && <Bone className="h-8 w-20 shrink-0" />}
      </li>
    ))}
  </ul>
);

const CHART_BARS = [45, 70, 55, 85, 60, 40, 75, 90, 50, 65, 80, 55];

/** A chart's frame: faint gridlines and columns of varying height. Height matches the chart it stands in for. */
export const SkeletonChart = ({ height = 320 }: { height?: number }) => (
  <div className="relative flex items-end gap-2 px-2" style={{ height }} aria-hidden>
    {[0, 25, 50, 75].map((y) => <div key={y} className="absolute inset-x-0 border-t border-gray-100 dark:border-gray-700" style={{ bottom: `${y}%` }} />)}
    {CHART_BARS.map((h, i) => <div key={i} className={`${p} relative flex-1 rounded-b-none`} style={{ height: `${h}%` }} />)}
  </div>
);

/** The stats strip and tiles above and below report charts. */
export const SkeletonTiles = ({ n = 4 }: { n?: number }) => (
  <div className={`grid grid-cols-2 gap-4 ${n === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4'}`} aria-hidden>
    {Array.from({ length: n }, (_, i) => (
      <div key={i} className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 space-y-2 flex flex-col items-center">
        <Bone className="h-6 w-20" />
        <Bone className="h-3 w-24" />
      </div>
    ))}
  </div>
);

/** A card holding a chart skeleton, with the title and subtitle lines a report card has. */
export const SkeletonChartCard = ({ height = 320 }: { height?: number }) => (
  <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-6 space-y-5" aria-hidden>
    <div className="space-y-2"><Bone className="h-4 w-40" /><Bone className="h-3 w-64 max-w-full" /></div>
    <SkeletonChart height={height} />
  </div>
);

/** The calendar grid: a row per room with a few booking bars. */
export const SkeletonCalendarRows = ({ rows = 8 }: { rows?: number }) => (
  <div aria-hidden>
    {Array.from({ length: rows }, (_, r) => (
      <div key={r} className="flex items-center border-b border-gray-100 dark:border-gray-700 h-12">
        <div className="w-32 shrink-0 px-3"><Bone className="h-4 w-16" /></div>
        <div className="flex-1 relative h-full">
          <Bone className="absolute top-3 h-6" />
          <div className={`${p} absolute top-3 h-6`} style={{ left: `${(r * 17) % 55}%`, width: `${14 + (r * 7) % 18}%` }} />
        </div>
      </div>
    ))}
  </div>
);

/** What shows while the app works out whether you are signed in: the sidebar and top bar outline, then a page's worth of cards. */
export const SkeletonAppShell = () => (
  <div className="min-h-screen flex bg-gray-50 dark:bg-gray-900" role="status" aria-busy="true">
    <span className="sr-only">Loading</span>
    <aside className="hidden md:flex w-16 shrink-0 flex-col items-center gap-5 py-5 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700" aria-hidden>
      <Bone className="h-6 w-6" />
      {Array.from({ length: 6 }, (_, i) => <Bone key={i} className="h-5 w-5" />)}
    </aside>
    <div className="flex-1 min-w-0" aria-hidden>
      <header className="h-16 px-6 flex items-center justify-between bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
        <Bone className="h-5 w-48" />
        <div className="flex items-center gap-3"><Bone className="h-8 w-8 rounded-full" /><Bone className="h-8 w-32" /></div>
      </header>
      <main className="p-6 space-y-6">
        <SkeletonStatCards />
        <SkeletonChartCard height={260} />
      </main>
    </div>
  </div>
);
