// Shared schedule helpers (used by popup and background)

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '0:0').split(':').map(Number);
  return h * 60 + m;
}

// All send times (in minutes from midnight) for one day
export function timesForDay(r) {
  if (r.type === 'daily') return [toMinutes(r.time)];
  const start = toMinutes(r.start);
  let end = toMinutes(r.end);
  // Overnight range (e.g. 21:30 to 06:30): "To" is on the next day
  if (end <= start) end += 24 * 60;
  const step = Math.max(15, Math.round(Number(r.every) * 60));
  const out = [];
  for (let t = start; t <= end; t += step) out.push(t);
  return out;
}

export function isOvernight(r) {
  return r.type !== 'daily' && toMinutes(r.end) <= toMinutes(r.start);
}

// Next time (ms) this reminder should run after "from".
// Times past midnight in an overnight range belong to the day the range started.
export function nextRun(r, from = Date.now()) {
  if (!r.days || !r.days.length) return null;
  const base = new Date(from);
  for (let d = -1; d < 8; d++) {
    const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + d);
    if (!r.days.includes(day.getDay())) continue;
    for (const mins of timesForDay(r)) {
      const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(),
        Math.floor(mins / 60), mins % 60).getTime();
      if (t > from) return t;
    }
  }
  return null;
}

// Replace {date} {day} {time} in the message
export function fillVars(text, now = new Date()) {
  return String(text)
    .replaceAll('{date}', now.toLocaleDateString())
    .replaceAll('{day}', now.toLocaleDateString(undefined, { weekday: 'long' }))
    .replaceAll('{time}', now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
}

function daysText(days) {
  const s = [...days].sort().join(',');
  if (s === '1,2,3,4,5') return 'Mon–Fri';
  if (s === '0,1,2,3,4,5,6') return 'Every day';
  return [...days].sort().map(d => DAY_NAMES[d]).join(', ');
}

function hoursText(every) {
  const n = Number(every);
  if (n < 1) return `${Math.round(n * 60)} min`;
  return n === 1 ? '1 hour' : `${n} hours`;
}

export function describe(r) {
  if (r.type === 'daily') return `Daily at ${r.time} · ${daysText(r.days)}`;
  return `Every ${hoursText(r.every)}, ${r.start}–${r.end}${isOvernight(r) ? ' (overnight)' : ''} · ${daysText(r.days)}`;
}

export function formatWhen(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  const today = new Date();
  const tmr = new Date(); tmr.setDate(today.getDate() + 1);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  if (d.toDateString() === tmr.toDateString()) return `Tomorrow ${time}`;
  return `${DAY_NAMES[d.getDay()]} ${time}`;
}
