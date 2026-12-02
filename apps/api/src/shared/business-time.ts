/** Israel business calendar for client-operations deadlines (NI, ניכויים, KPIs). */

export const BUSINESS_TIME_ZONE = 'Asia/Jerusalem';

/** YYYY-MM-DD in BUSINESS_TIME_ZONE for the given instant. */
export function businessYmd(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** YYYY-MM in BUSINESS_TIME_ZONE. */
export function businessMonthKey(d: Date): string {
  return businessYmd(d).slice(0, 7);
}

/** Previous calendar month as YYYY-MM in BUSINESS_TIME_ZONE (תקופת משכורות / ניכויים alignment). */
export function businessPreviousMonthKey(d: Date): string {
  const ymd = businessYmd(d);
  let y = Number(ymd.slice(0, 4));
  let m = Number(ymd.slice(5, 7));
  m -= 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

/** Calendar day 1–31 in BUSINESS_TIME_ZONE. */
export function businessDayOfMonth(d: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: BUSINESS_TIME_ZONE,
      day: 'numeric',
    }).format(d)
  );
}

const ISO_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Calendar date YYYY-MM-DD. Rejects non-dates; never a timestamptz / created_at. */
export function parseIsoDateOnly(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  const m = ISO_DATE_ONLY.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const month = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, month - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== d) return null;
  return s;
}
