export const CATEGORIES = ['normal', 'evening', 'night', 'saturday', 'sunday'];

export const CATEGORY_LABELS = {
  normal: 'Normaali',
  evening: 'Ilta',
  night: 'Yö',
  saturday: 'Lauantai',
  sunday: 'Sunnuntai',
};

export const DEFAULT_SETTINGS = {
  wage: 14.5,
  extras: { normal: 0, evening: 2.2, night: 4.1, saturday: 3.0, sunday: 6.0 },
  eveningStart: '18:00',
  nightStart: '23:00',
  nightEnd: '06:00',
};

const minutesOfDay = (date) => date.getHours() * 60 + date.getMinutes();
const parseClock = (value) => {
  const [hours, minutes] = String(value).split(':').map(Number);
  return hours * 60 + minutes;
};

export function categoryAt(date, settings = DEFAULT_SETTINGS) {
  const minute = minutesOfDay(date);
  const eveningStart = parseClock(settings.eveningStart);
  const nightStart = parseClock(settings.nightStart);
  const nightEnd = parseClock(settings.nightEnd);
  const isNight = nightStart > nightEnd
    ? minute >= nightStart || minute < nightEnd
    : minute >= nightStart && minute < nightEnd;
  if (isNight) return 'night';
  const day = date.getDay();
  if (day === 0) return 'sunday';
  if (day === 6) return 'saturday';
  if (minute >= eveningStart && minute < nightStart) return 'evening';
  return 'normal';
}

export function emptyMinutes() {
  return Object.fromEntries(CATEGORIES.map((category) => [category, 0]));
}

export function minutesForShift(shift) {
  const start = new Date(`${shift.date}T${shift.start}:00`);
  let end = new Date(`${shift.date}T${shift.end}:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error('Tarkista päivämäärä ja kellonajat.');
  }
  if (end <= start) end = new Date(end.getTime() + 24 * 60 * 60 * 1000);
  const total = Math.round((end - start) / 60000);
  if (total <= 0 || total > 36 * 60) {
    throw new Error('Vuoron pituuden pitää olla välillä 1 minuutti–36 tuntia.');
  }
  const breakMinutes = Math.max(0, Number(shift.breakMinutes) || 0);
  if (breakMinutes >= total) {
    throw new Error('Tauon pitää olla lyhyempi kuin vuoro.');
  }
  return { start, end, total, breakMinutes };
}

export function splitMinutes(shift, settings = DEFAULT_SETTINGS) {
  const { start, end, total, breakMinutes } = minutesForShift(shift);
  const raw = emptyMinutes();
  for (let cursor = start.getTime(); cursor < end.getTime(); cursor += 60000) {
    raw[categoryAt(new Date(cursor), settings)] += 1;
  }
  // The unpaid break is spread proportionally across the categories so the
  // arithmetic stays transparent even when it falls across a supplement boundary.
  const paid = emptyMinutes();
  const paidTotal = total - breakMinutes;
  const exact = {};
  for (const category of CATEGORIES) {
    exact[category] = (raw[category] * paidTotal) / total;
    paid[category] = Math.floor(exact[category]);
  }
  let remaining = paidTotal - CATEGORIES.reduce((sum, category) => sum + paid[category], 0);
  const byFraction = [...CATEGORIES].sort(
    (a, b) => (exact[b] - Math.floor(exact[b])) - (exact[a] - Math.floor(exact[a])),
  );
  for (let index = 0; remaining > 0; index += 1, remaining -= 1) {
    paid[byFraction[index % byFraction.length]] += 1;
  }
  return { raw, paid, total, breakMinutes, paidTotal };
}

export function calculateShift(shift, settings = DEFAULT_SETTINGS) {
  const minutes = splitMinutes(shift, settings);
  const wage = Number(shift.wage) > 0 ? Number(shift.wage) : Number(settings.wage) || 0;
  const extras = { ...DEFAULT_SETTINGS.extras, ...(settings.extras || {}) };
  const categoryPay = {};
  for (const category of CATEGORIES) {
    const hours = minutes.paid[category] / 60;
    categoryPay[category] = hours * (wage + (Number(extras[category]) || 0));
  }
  const base = (minutes.paidTotal / 60) * wage;
  const supplements = CATEGORIES.reduce(
    (sum, category) => sum + (minutes.paid[category] / 60) * (Number(extras[category]) || 0),
    0,
  );
  const manualExtra = Number(shift.manualExtra) || 0;
  return {
    ...minutes,
    totalMinutes: minutes.total,
    wage,
    categoryPay,
    base,
    supplements,
    manualExtra,
    total: base + supplements + manualExtra,
  };
}

export function summarize(shifts, settings = DEFAULT_SETTINGS) {
  const summary = {
    shifts: shifts.length,
    minutes: emptyMinutes(),
    paidMinutes: 0,
    base: 0,
    supplements: 0,
    manualExtra: 0,
    total: 0,
  };
  for (const shift of shifts) {
    const result = calculateShift(shift, settings);
    summary.paidMinutes += result.paidTotal;
    summary.base += result.base;
    summary.supplements += result.supplements;
    summary.manualExtra += result.manualExtra;
    summary.total += result.total;
    for (const category of CATEGORIES) summary.minutes[category] += result.paid[category];
  }
  return summary;
}

export function formatEUR(value) {
  return new Intl.NumberFormat('fi-FI', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
  }).format(value || 0);
}

export function formatHours(minutes) {
  return `${(minutes / 60).toFixed(2).replace('.', ',')} h`;
}

const csvCell = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;

export function toCSV(shifts, settings = DEFAULT_SETTINGS) {
  const rows = [[
    'Päivä', 'Alku', 'Loppu', 'Tauko min', 'Tunti palkka', 'Normaalit h',
    'Ilta h', 'Yö h', 'Lauantai h', 'Sunnuntai h', 'Lisä €', 'Yhteensä €', 'Muistiinpano',
  ]];
  for (const shift of shifts) {
    const result = calculateShift(shift, settings);
    rows.push([
      shift.date,
      shift.start,
      shift.end,
      result.breakMinutes,
      result.wage.toFixed(2),
      ...CATEGORIES.map((category) => (result.paid[category] / 60).toFixed(2)),
      result.manualExtra.toFixed(2),
      result.total.toFixed(2),
      shift.note || '',
    ]);
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}`;
}

export function shiftId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}