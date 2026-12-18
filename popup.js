import { DAY_NAMES, nextRun, describe, formatWhen } from './schedule.js';

const $ = id => document.getElementById(id);
let state = { reminders: [], paused: false, history: [] };
let editingId = null;
let formType = 'interval';
let formDays = [1, 2, 3, 4, 5];

async function load() {
  state = await chrome.storage.local.get({ reminders: [], paused: false, history: [] });
  render();
}
async function save() {
  await chrome.storage.local.set({ reminders: state.reminders, paused: state.paused });
  render();
}

// ---------- list ----------
function render() {
  $('pauseAll').checked = state.paused;
  const list = $('list');
  list.innerHTML = '';
  $('empty').hidden = state.reminders.length > 0;

  for (const r of state.reminders) {
    const card = document.createElement('div');
    card.className = 'card' + (r.enabled && !state.paused ? '' : ' off');
    card.innerHTML = `
      <label class="switch" title="On / Off"><input type="checkbox" ${r.enabled ? 'checked' : ''}><span></span></label>
      <div class="info">
        <div class="name"></div>
        <div class="sub"></div>
        <div class="next"></div>
      </div>
      <div class="actions">
        <button class="icon" data-a="send" title="Send now">▶</button>
        <button class="icon" data-a="edit" title="Edit">✎</button>
        <button class="icon" data-a="del" title="Delete">🗑</button>
      </div>`;
    card.querySelector('.name').textContent = r.name;
    card.querySelector('.sub').textContent = describe(r) + ' · ' + modeText(r.mode);
    card.querySelector('.next').textContent =
      !r.enabled ? 'Off' : state.paused ? 'Paused' : 'Next: ' + formatWhen(r.nextRun);

    card.querySelector('input').onchange = e => {
      r.enabled = e.target.checked;
      r.nextRun = r.enabled ? nextRun(r) : null;
      save();
    };
    card.querySelector('[data-a=send]').onclick = e => sendNow(r, e.target);
    card.querySelector('[data-a=edit]').onclick = () => openForm(r);
    card.querySelector('[data-a=del]').onclick = () => {
      if (!confirm(`Delete "${r.name}"?`)) return;
      state.reminders = state.reminders.filter(x => x.id !== r.id);
      save();
    };
    list.appendChild(card);
  }

  const h = $('history');
  h.innerHTML = '';
  for (const it of state.history) {
    const li = document.createElement('li');
    li.textContent = `${formatWhen(it.at)} — ${it.name}: ${it.status}`;
    h.appendChild(li);
  }
  if (!state.history.length) h.innerHTML = '<li class="muted">Nothing yet</li>';
}

function modeText(m) {
  return m === 'auto' ? 'Auto send' : m === 'ask' ? 'Ask first' : 'Remind only';
}

async function sendNow(r, btn) {
  btn.textContent = '…';
  btn.disabled = true;
  const res = await chrome.runtime.sendMessage({ type: 'sendNow', id: r.id });
  btn.textContent = res && res.ok ? '✓' : '✕';
  if (res && !res.ok) alert('Could not send: ' + res.error);
  setTimeout(load, 1200);
}

$('pauseAll').onchange = e => { state.paused = e.target.checked; save(); };
$('addBtn').onclick = () => openForm(null);

// ---------- form ----------
function setType(t) {
  formType = t;
  document.querySelectorAll('#fType button').forEach(b => b.classList.toggle('on', b.dataset.v === t));
  $('intervalBox').hidden = t !== 'interval';
  $('dailyBox').hidden = t !== 'daily';
}
document.querySelectorAll('#fType button').forEach(b => b.onclick = () => setType(b.dataset.v));

function renderDays() {
  const box = $('fDays');
  box.innerHTML = '';
  [1, 2, 3, 4, 5, 6, 0].forEach(d => {
    const b = document.createElement('button');
    b.textContent = DAY_NAMES[d];
    b.className = formDays.includes(d) ? 'on' : '';
    b.onclick = () => {
      formDays = formDays.includes(d) ? formDays.filter(x => x !== d) : [...formDays, d];
      renderDays();
    };
    box.appendChild(b);
  });
}

function openForm(r) {
  editingId = r ? r.id : null;
  $('formTitle').textContent = r ? 'Edit reminder' : 'New reminder';
  $('fName').value = r ? r.name : '';
  $('fMsg').value = r ? r.message : '';
  $('fLink').value = r ? r.link || '' : '';
  $('fChat').value = r ? r.chatName || '' : '';
  document.querySelector('.adv').open = !!(r && r.link && !r.chatName);
  $('fEvery').value = r ? String(r.every || 2) : '2';
  $('fStart').value = r ? r.start || '10:00' : '10:00';
  $('fEnd').value = r ? r.end || '18:00' : '18:00';
  $('fTime').value = r ? r.time || '10:00' : '10:00';
  $('fMode').value = r ? r.mode : 'auto';
  formDays = r ? [...r.days] : [1, 2, 3, 4, 5];
  setType(r ? r.type : 'interval');
  renderDays();
  $('formErr').textContent = '';
  $('listView').hidden = true;
  $('formView').hidden = false;
  $('fName').focus();
}

function closeForm() {
  $('formView').hidden = true;
  $('listView').hidden = false;
}

$('cancelBtn').onclick = closeForm;

$('saveBtn').onclick = () => {
  const err = msg => { $('formErr').textContent = msg; };
  const name = $('fName').value.trim();
  const message = $('fMsg').value.trim();
  const link = $('fLink').value.trim();
  const chatName = $('fChat').value.trim();
  if (!name) return err('Please add a name.');
  if (!message) return err('Please write a message.');
  if (link && !/^https:\/\/teams\.(microsoft\.com|cloud\.microsoft|live\.com)\//i.test(link))
    return err('Link must be a Teams link (https://teams.microsoft.com/...).');
  if (!chatName && !link && $('fMode').value !== 'notify') return err('Add the chat name.');
  if (!formDays.length) return err('Pick at least one day.');
  if (formType === 'interval' && $('fStart').value === $('fEnd').value)
    return err('"From" and "To" can\'t be the same time.');

  const old = state.reminders.find(x => x.id === editingId);
  const r = {
    id: editingId || crypto.randomUUID(),
    name, message, link, chatName,
    type: formType,
    every: Number($('fEvery').value),
    start: $('fStart').value,
    end: $('fEnd').value,
    time: $('fTime').value,
    days: formDays,
    mode: $('fMode').value,
    enabled: old ? old.enabled : true
  };
  r.nextRun = r.enabled ? nextRun(r) : null;

  if (old) state.reminders = state.reminders.map(x => x.id === r.id ? r : x);
  else state.reminders.push(r);
  save();
  closeForm();
};

// ---------- share: export / import ----------
$('exportBtn').onclick = () => {
  const data = state.reminders.map(({ nextRun, enabled, ...rest }) => rest);
  const blob = new Blob([JSON.stringify({ app: 'teams-reminder', reminders: data }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'teams-reminders.json';
  a.click();
};

$('importBtn').onclick = () => $('importFile').click();
$('importFile').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const json = JSON.parse(await file.text());
    const items = (json.reminders || []).filter(x => x && x.name && x.message && Array.isArray(x.days));
    for (const x of items) {
      state.reminders.push({ ...x, id: crypto.randomUUID(), enabled: false, nextRun: null });
    }
    await save();
    alert(`Imported ${items.length} reminder(s). They are OFF — check the chat link, then turn them on.`);
  } catch {
    alert('This file is not a valid reminders file.');
  }
  e.target.value = '';
};

chrome.storage.onChanged.addListener(() => { if (!$('listView').hidden) load(); });
load();
