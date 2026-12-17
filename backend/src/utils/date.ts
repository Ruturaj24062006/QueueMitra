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
