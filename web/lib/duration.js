// Time is stored and synced as whole minutes. These convert to and from what people type and read.

const maxMinutes = 24 * 60;

const clockPattern = /^(\d+):(\d{1,2})$/;
const hoursPattern = /^(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?$/i;
const partsPattern = /^(?:(\d+)\s*h(?:ours?|rs?)?\s*)?(?:(\d+)\s*m(?:ins?|inutes?)?)?$/i;
const digitsPattern = /^\d+$/;

// "90" is minutes; "1.5h", "1h30m", "1h 30m", "30m", and "1:30" work too. Returns whole minutes from 1 to 1440, or null.
export function parseDuration(text) {
  const value = String(text ?? '').trim();
  if (!value) return null;
  let minutes = null;
  let match;
  if (digitsPattern.test(value)) minutes = Number(value);
  else if ((match = value.match(clockPattern))) minutes = Number(match[2]) < 60 ? Number(match[1]) * 60 + Number(match[2]) : null;
  else if ((match = value.match(hoursPattern))) minutes = Math.round(Number(match[1]) * 60);
  else if ((match = value.match(partsPattern)) && (match[1] || match[2])) minutes = Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= maxMinutes ? minutes : null;
}

// Hours to bill for this much open billable time: rounded up to the next half hour, and never less than 1 hour.
// 20 min -> 1, 61 min -> 1.5, 91 min -> 2. Nothing to bill (0 minutes) gives 0.
export function invoiceHours(minutes) {
  const total = Number(minutes);
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(60, Math.ceil(total / 30) * 30) / 60;
}

// 90 -> "1h 30m", 45 -> "45m", 120 -> "2h". Empty for a missing value.
export function formatDuration(minutes) {
  const total = Number(minutes);
  if (minutes === '' || minutes == null || !Number.isFinite(total)) return '';
  const hours = Math.floor(total / 60);
  const rest = Math.round(total - hours * 60);
  return [hours ? `${hours}h` : '', rest || !hours ? `${rest}m` : ''].filter(Boolean).join(' ');
}

// A new invoice's starting line: the client's open billable time at their rate. `hours` overrides the open time.
export function openTimeLines(client, minutes, hours = invoiceHours(minutes)) {
  if (!(Number.isFinite(hours) && hours > 0)) return [{ description: '', hours: '', rate: '', total: '' }];
  const rate = Number(client?.currentrate);
  if (!Number.isFinite(rate)) return [{ description: 'Hourly Work', hours, rate: '', total: '' }];
  return [{ description: 'Hourly Work', hours, rate, total: Math.round(hours * rate * 100) / 100 }];
}
