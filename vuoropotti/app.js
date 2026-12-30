import {
  CATEGORIES,
  CATEGORY_LABELS,
  DEFAULT_SETTINGS,
  calculateShift,
  formatEUR,
  formatHours,
  shiftId,
  summarize,
  toCSV,
} from './calc.js';
import { APP_VERSION, BUSINESS_URL, FREE_SHIFT_LIMIT, PRO_CODE_SHA256, PRO_URL } from './config.js';

const STORAGE_KEY = 'vuoropotti.v1';
const $ = (id) => document.getElementById(id);
const clone = (value) => JSON.parse(JSON.stringify(value));

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Array.isArray(saved.shifts)) {
      return {
        settings: normalizeSettings(saved.settings),
        shifts: saved.shifts.filter((shift) => shift && shift.id && shift.date),
      };
    }
  } catch {
    // A damaged local store should not make the app unusable.
  }
  return { settings: clone(DEFAULT_SETTINGS), shifts: [] };
}

function normalizeSettings(saved = {}) {
  return {
    ...clone(DEFAULT_SETTINGS),
    ...saved,
    extras: { ...clone(DEFAULT_SETTINGS.extras), ...(saved.extras || {}) },
  };
}

let state = loadState();
let pro = localStorage.getItem('vuoropotti.pro') === '1';
let toastTimer;

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function localISODate(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character]);
}

function toast(message) {
  const element = $('toast');
  element.textContent = message;
  element.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('visible'), 3500);
}

function fillSettingsForm() {
  $('wage').value = state.settings.wage;
  $('eveningExtra').value = state.settings.extras.evening;
  $('nightExtra').value = state.settings.extras.night;
  $('saturdayExtra').value = state.settings.extras.saturday;
  $('sundayExtra').value = state.settings.extras.sunday;
  $('eveningStart').value = state.settings.eveningStart;
  $('nightStart').value = state.settings.nightStart;
  $('nightEnd').value = state.settings.nightEnd;
}

function readSettingsForm() {
  const number = (id) => Math.max(0, Number($(id).value) || 0);
  state.settings = normalizeSettings({
    wage: number('wage'),
    extras: {
      normal: 0,
      evening: number('eveningExtra'),
      night: number('nightExtra'),
      saturday: number('saturdayExtra'),
      sunday: number('sundayExtra'),
    },
    eveningStart: $('eveningStart').value || '18:00',
    nightStart: $('nightStart').value || '23:00',
    nightEnd: $('nightEnd').value || '06:00',
  });
}

function filteredShifts() {
  const month = $('monthFilter').value;
  return [...state.shifts]
    .filter((shift) => !month || shift.date.startsWith(month))
    .sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`));
}

function formatDate(date) {
  return new Intl.DateTimeFormat('fi-FI', {
    weekday: 'short', day: 'numeric', month: 'numeric',
  }).format(new Date(`${date}T12:00:00`));
}

function render() {
  const shifts = filteredShifts();
  const summary = summarize(shifts, state.settings);
  $('sumTotal').textContent = formatEUR(summary.total);
  $('sumHours').textContent = formatHours(summary.paidMinutes);
  $('sumExtras').textContent = formatEUR(summary.supplements + summary.manualExtra);
  $('sumShifts').textContent = String(summary.shifts);

  if (!shifts.length) {
    $('shiftList').innerHTML = '<div class="empty">Ei vuoroja tälle kuukaudelle. Lisää ensimmäinen vuoro lomakkeella.</div>';
  } else {
    $('shiftList').innerHTML = shifts.map((shift) => {
      const result = calculateShift(shift, state.settings);
      const extras = result.supplements + result.manualExtra;
      return `<article class="shift-row">
        <div class="shift-main">
          <strong>${escapeHtml(formatDate(shift.date))} · ${escapeHtml(shift.start)}–${escapeHtml(shift.end)}</strong>
          <small>${formatHours(result.paidTotal)} · ${formatEUR(result.wage)}/h${shift.note ? ` · ${escapeHtml(shift.note)}` : ''}</small>
        </div>
        <div class="shift-money">
          <strong>${formatEUR(result.total)}</strong>
          <small>lisät ${formatEUR(extras)}</small>
        </div>
        <button class="delete-shift" type="button" data-delete="${escapeHtml(shift.id)}" aria-label="Poista vuoro ${escapeHtml(shift.date)}">×</button>
      </article>`;
    }).join('');
  }

  $('categoryBreakdown').innerHTML = CATEGORIES
    .filter((category) => summary.minutes[category] > 0)
    .map((category) => `<span class="pill">${CATEGORY_LABELS[category]} <strong>${formatHours(summary.minutes[category])}</strong></span>`)
    .join('');
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showProOffer() {
  if (window.confirm(`Ilmaisversion ${FREE_SHIFT_LIMIT} vuoron raja täyttyi. Avataanko Pro-ostos (4,99 €)?`)) {
    window.open(PRO_URL, '_blank', 'noopener');
  }
}

async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function updateProUI() {
  $('proLink').hidden = pro;
  $('proForm').hidden = pro;
  $('proStatus').textContent = pro
    ? 'Pro käytössä tällä laitteella — vuorohistoria on rajaton.'
    : 'Syötä maksun jälkeen saamasi koodi. Koodi aktivoi Pron vain tälle laitteelle.';
}

$('settingsForm').addEventListener('submit', (event) => {
  event.preventDefault();
  readSettingsForm();
  saveState();
  render();
  toast('Palkka-asetukset tallennettu.');
});

$('proForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const code = $('proCode').value.trim().toUpperCase();
  try {
    if (await sha256(code) !== PRO_CODE_SHA256) {
      $('proStatus').textContent = 'Koodi ei täsmää. Tarkista maksun jälkeinen viesti.';
      return;
    }
    pro = true;
    localStorage.setItem('vuoropotti.pro', '1');
    updateProUI();
    toast('Pro aktivoitu tällä laitteella.');
  } catch {
    $('proStatus').textContent = 'Aktivointi ei onnistunut tässä selaimessa. Kokeile HTTPS-osoitetta.';
  }
});

$('shiftForm').addEventListener('submit', (event) => {
  event.preventDefault();
  $('formError').hidden = true;
  if (!pro && state.shifts.length >= FREE_SHIFT_LIMIT) {
    showProOffer();
    return;
  }
  const shift = {
    id: shiftId(),
    date: $('shiftDate').value,
    start: $('shiftStart').value,
    end: $('shiftEnd').value,
    breakMinutes: Math.max(0, Number($('shiftBreak').value) || 0),
    wage: $('shiftWage').value === '' ? '' : Math.max(0, Number($('shiftWage').value) || 0),
    manualExtra: Math.max(0, Number($('shiftExtra').value) || 0),
    note: $('shiftNote').value.trim(),
  };
  try {
    calculateShift(shift, state.settings);
  } catch (error) {
    $('formError').textContent = error.message;
    $('formError').hidden = false;
    return;
  }
  state.shifts.push(shift);
  saveState();
  $('monthFilter').value = shift.date.slice(0, 7);
  $('shiftWage').value = '';
  $('shiftExtra').value = '0';
  $('shiftNote').value = '';
  render();
  toast('Vuoro lisätty ja palkka laskettu.');
});

$('shiftList').addEventListener('click', (event) => {
  const button = event.target.closest('[data-delete]');
  if (!button) return;
  state.shifts = state.shifts.filter((shift) => shift.id !== button.dataset.delete);
  saveState();
  render();
  toast('Vuoro poistettu.');
});

$('monthFilter').addEventListener('change', render);

$('exportCsv').addEventListener('click', () => {
  const shifts = filteredShifts();
  if (!shifts.length) {
    toast('Ei vietäviä vuoroja.');
    return;
  }
  download(`vuoropotti-${$('monthFilter').value || 'kaikki'}.csv`, toCSV(shifts, state.settings), 'text/csv;charset=utf-8');
});

$('printReport').addEventListener('click', () => window.print());

$('exportBackup').addEventListener('click', () => {
  const backup = {
    app: 'vuoropotti',
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    settings: state.settings,
    shifts: state.shifts,
  };
  download(`vuoropotti-varmuuskopio-${localISODate()}.json`, JSON.stringify(backup, null, 2), 'application/json');
});

$('importBackup').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const backup = JSON.parse(await file.text());
    if (!backup || !Array.isArray(backup.shifts)) throw new Error('Virheellinen varmuuskopio.');
    const settings = normalizeSettings(backup.settings);
    const valid = backup.shifts.filter((shift) => {
      try {
        calculateShift(shift, settings);
        return shift.id && shift.date && shift.start && shift.end;
      } catch {
        return false;
      }
    });
    if (!window.confirm(`Palautetaanko ${valid.length} vuoroa? Nykyiset vuorot korvataan.`)) return;
    state = { settings, shifts: valid };
    saveState();
    fillSettingsForm();
    render();
    const rejected = backup.shifts.length - valid.length;
    toast(`Varmuuskopio palautettu.${rejected ? ` Hylättiin ${rejected} viallista riviä.` : ''}`);
  } catch (error) {
    toast(`Palautus epäonnistui: ${error.message}`);
  } finally {
    event.target.value = '';
  }
});

$('businessLink').href = BUSINESS_URL;
$('proLink').href = PRO_URL;
$('shiftDate').value = localISODate();
$('monthFilter').value = localISODate().slice(0, 7);
fillSettingsForm();
render();
updateProUI();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // The app works online even if offline registration is unavailable.
    });
  });
}