// A college day as people read it on the sheet: "30-Nov-2026". Spelled out rather than left to
// Intl, whose en-IN form differs between browsers and Node (Kishan, 9 Dec 2026: screens showed
// the server's "2026-11-30").
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A YYYY-MM-DD day (already the college's, so no time zone) as "30-Nov-2026". */
export function dateLabel(day: string): string {
  const [year, month, date] = day.slice(0, 10).split('-');
  const name = MONTHS[Number(month) - 1];
  return name && year && date ? `${date}-${name}-${year}` : day;
}
