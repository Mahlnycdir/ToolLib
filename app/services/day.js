// The calendar day here (0.56.2). Before, sixteen places took the first ten letters of toISOString(): that is the day
// in Greenwich, so everything made between midnight and one (in summer two) carried yesterday's date.
// For Python readers: date.today().isoformat(), not datetime.now(timezone.utc).date().
const two = (n) => String(n).padStart(2, '0');
export const today = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
