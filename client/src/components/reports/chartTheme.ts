import { useTheme } from '../context/ThemeContext';

/**
 * Colours for the report charts. One hue per measure, the same on every tab (revenue is always blue,
 * occupancy always green), so a reader learns them once. Values are the validated reference palette's
 * light and dark steps; text and grid use the same grays as the rest of the app.
 */
const LIGHT = { blue: '#257de0', orange: '#f47230', green: '#008a17', violet: '#6a4ce2', grid: '#e5e7eb', tick: '#4b5563', text: '#111827', surface: '#ffffff', muted: '#9ca3af' };
const DARK  = { blue: '#338ced', orange: '#e76624', green: '#0aac23', violet: '#9887ef', grid: '#374151', tick: '#9ca3af', text: '#f9fafb', surface: '#1f2937', muted: '#6b7280' };
export const useChartColors = () => (useTheme().theme === 'dark' ? DARK : LIGHT);
export type ChartColors = typeof LIGHT;

export const AXIS_TICK = (c: ChartColors) => ({ fontSize: 12, fill: c.tick });
