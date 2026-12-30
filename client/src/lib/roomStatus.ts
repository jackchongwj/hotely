/** The one set of room status colours for the whole app: card edge, small dot, and badge. */
export const ROOM_STATUS: Record<string, { bar: string; tint: string; dot: string; badge: string; note?: string }> = {
  'Vacant':       { bar: 'border-l-green-500 dark:border-l-green-500', tint: 'bg-green-500/[0.07] dark:bg-green-500/[0.13]', dot: 'bg-green-500', badge: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200' },
  'Occupied':     { bar: 'border-l-blue-500 dark:border-l-blue-500', tint: 'bg-blue-500/[0.07] dark:bg-blue-500/[0.13]',  dot: 'bg-blue-500',  badge: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200' },
  'Maintenance':  { bar: 'border-l-amber-500 dark:border-l-amber-500', tint: 'bg-amber-500/[0.07] dark:bg-amber-500/[0.13]', dot: 'bg-amber-500', badge: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200', note: 'Under maintenance' },
  'Out Of Order': { bar: 'border-l-red-500 dark:border-l-red-500', tint: 'bg-red-500/[0.07] dark:bg-red-500/[0.13]',   dot: 'bg-red-500',   badge: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200', note: 'Out of order' },
};

/** The one grid every list of room cards sits in. */
export const ROOM_GRID = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3';
