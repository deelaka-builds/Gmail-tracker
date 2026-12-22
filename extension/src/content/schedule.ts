// Reads the time out of Gmail's schedule-send options ("Tomorrow morning Dec 20, 8:00 AM") or its
// confirmation toast ("Send scheduled for Jan 2, 1:30 PM"). English Gmail UI.
const RE = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(?:(\d{4}),?\s+)?(\d{1,2}):(\d{2})\s*([AP]M)\b/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function parseScheduledTime(text: string, now: number): number | null {
  const m = (text || '').replace(/\u202f/g, ' ').match(RE);
  if (!m) return null;
  const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
  const day = Number(m[2]);
  let hour = Number(m[4]) % 12;
  if (m[6].toUpperCase() === 'PM') hour += 12;
  const minute = Number(m[5]);
  const year = m[3] ? Number(m[3]) : new Date(now).getFullYear();
  let d = new Date(year, month, day, hour, minute, 0, 0).getTime();
  if (!m[3] && d < now - 24 * 3600_000) d = new Date(year + 1, month, day, hour, minute, 0, 0).getTime();
  return d;
}
