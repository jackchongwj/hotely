/* eslint-disable @typescript-eslint/no-explicit-any */
interface TipRow { label: string; value: string; color?: string }
interface TipPayload { active?: boolean; label?: string | number; payload?: { payload?: Record<string, unknown> }[] }

/**
 * Recharts tooltip content: a title, then one line per figure. `build` turns the hovered data row into those lines,
 * so each chart decides what is worth saying (the value, the average, the change since last month).
 */
export const tooltipFor = (build: (row: Record<string, any>, label: string) => { title: string; rows: TipRow[]; footer?: string }) =>
  ({ active, label, payload }: TipPayload) => {
    if (!active || !payload?.length) return null;
    const row = payload[0].payload;
    if (!row) return null;
    const tip = build(row, String(label ?? ''));
    return (
      <div className="rounded-md border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 shadow-lg text-sm min-w-[11rem]">
        <p className="font-semibold text-gray-900 dark:text-white mb-1">{tip.title}</p>
        {tip.rows.map((r) => (
          <p key={r.label} className="flex items-center justify-between gap-4 text-gray-700 dark:text-gray-300">
            <span className="inline-flex items-center gap-2">{r.color && <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: r.color }} aria-hidden />}{r.label}</span>
            <span className="font-medium tabular-nums text-gray-900 dark:text-white">{r.value}</span>
          </p>
        ))}
        {tip.footer && <p className="mt-1 pt-1 border-t border-gray-200 dark:border-gray-700 text-xs text-gray-600 dark:text-gray-400">{tip.footer}</p>}
      </div>
    );
  };
