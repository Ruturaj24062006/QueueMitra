/**
 * Returns the current business date (YYYY-MM-DD) in Asia/Kolkata (IST)
 * so queue dates are consistent regardless of AWS Lambda server timezone (UTC).
 */
export function getBusinessDateIST(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Formats a PostgreSQL DATE value (returned by `pg` as a local-midnight JS Date
 * or YYYY-MM-DD string) without shifting the calendar day across UTC offsets.
 */
export function formatPgDate(value: Date | string): string {
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}
