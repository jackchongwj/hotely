import { addDaysKey } from './stayNights.js';

/** "03:00" as `{ hour, minute }`. */
export const parseAuditTime = (text) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text ?? ''));
  if (!m) throw new Error('The audit time must be written HH:MM, such as 03:00.');
  return { hour: Number(m[1]), minute: Number(m[2]) };
};

/**
 * Whether the night audit for `businessDate` may run. The date has to have ended, and for yesterday the cut-off time must have passed
 * (the audit is a night job, so 01:00 on the 29th is still the 28th's business). Anything older than yesterday is overdue.
 * `now` is the hotel's date and time as `{ date: 'YYYY-MM-DD', time: 'HH:MM' }`.
 */
export const auditDue = (businessDate, now, cutoff) => {
  if (businessDate >= now.date) return false;
  if (businessDate < addDaysKey(now.date, -1)) return true;
  const [h, m] = now.time.split(':').map(Number);
  return h > cutoff.hour || (h === cutoff.hour && m >= cutoff.minute);
};

const MAX_CATCH_UP = 31;

/** Every date that is due, oldest first, so a server that was off for days closes them one at a time. */
export const dueDates = (businessDate, now, cutoff) => {
  const dates = [];
  for (let d = businessDate; dates.length < MAX_CATCH_UP && auditDue(d, now, cutoff); d = addDaysKey(d, 1)) dates.push(d);
  return dates;
};

/** The hotel's current date and time in `HOTEL_TIMEZONE`. */
export const hotelNow = (at = new Date()) => {
  const zone = process.env.HOTEL_TIMEZONE || 'Asia/Kuala_Lumpur';
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(at);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  return { date, time };
};
