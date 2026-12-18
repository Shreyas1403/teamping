import { nextRun, fillVars } from './schedule.js';

const TEAMS_URLS = [
  'https://teams.microsoft.com/*',
  'https://teams.cloud.microsoft/*',
  'https://teams.live.com/*'
];
const LATE_LIMIT = 15 * 60 * 1000; // skip runs missed by more than 15 min (PC asleep)
const ICON = 'icons/icon128.png';

// ---------- setup ----------
async function ensureAlarm() {
  const a = await chrome.alarms.get('tick');
  if (!a) await chrome.alarms.create('tick', { periodInMinutes: 1 });
}
chrome.runtime.onInstalled.addListener(() => { ensureAlarm(); updateBadge(); });
chrome.runtime.onStartup.addListener(() => { ensureAlarm(); updateBadge(); });
ensureAlarm();

chrome.alarms.onAlarm.addListener(a => { if (a.name === 'tick' || a.name === 'exact') tick(); });

// Extra alarm at the exact time of the next reminder (the 1-minute tick is a backup)
async function scheduleExact() {
  const { reminders } = await chrome.storage.local.get({ reminders: [] });
  const times = reminders.filter(r => r.enabled && r.nextRun).map(r => r.nextRun);
  await chrome.alarms.clear('exact');
  if (times.length) chrome.alarms.create('exact', { when: Math.max(Date.now() + 1000, Math.min(...times)) });
}
chrome.storage.onChanged.addListener(ch => { if (ch.reminders) scheduleExact(); });
scheduleExact();

async function getState() {
  return chrome.storage.local.get({ reminders: [], paused: false, history: [] });
}

async function updateBadge() {
  const { paused } = await getState();
  chrome.action.setBadgeText({ text: paused ? 'OFF' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#888' });
}
chrome.storage.onChanged.addListener(ch => { if (ch.paused) updateBadge(); });

// ---------- scheduler ----------
let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const { reminders, paused } = await getState();
    const now = Date.now();
    const due = [];
    let changed = false;

    for (const r of reminders) {
      if (!r.enabled) continue;
      if (!r.nextRun) { r.nextRun = nextRun(r, now); changed = true; continue; }
      if (r.nextRun > now) continue;
      const late = now - r.nextRun > LATE_LIMIT;
      r.nextRun = nextRun(r, now);
      changed = true;
      if (late) { await log(r, 'Skipped (PC was off or asleep)'); continue; }
      if (!paused) due.push({ ...r });
    }
    if (changed) await chrome.storage.local.set({ reminders });
    for (const r of due) await fire(r, false); // one by one
  } finally {
    ticking = false;
  }
}

async function log(r, status) {
  const { history } = await getState();
  history.unshift({ name: r.name, status, at: Date.now() });
  await chrome.storage.local.set({ history: history.slice(0, 30) });
}

// ---------- actions ----------
async function fire(r, manual) {
  const text = fillVars(r.message);

  if (r.mode === 'notify') {
    const id = 'open:' + r.id + ':' + Date.now();
    await setPending(id, { link: r.link });
    chrome.notifications.create(id, {
      type: 'basic', iconUrl: ICON, title: '⏰ ' + r.name,
      message: text.slice(0, 250), contextMessage: 'Click to open Teams', priority: 2
    });
    return log(r, 'Reminder shown');
  }

  if (r.mode === 'ask' && !manual) {
    const id = 'ask:' + r.id + ':' + Date.now();
    await setPending(id, { reminder: r, text });
    chrome.notifications.create(id, {
      type: 'basic', iconUrl: ICON, title: 'Send to Teams? — ' + r.name,
      message: text.slice(0, 250), requireInteraction: true, priority: 2,
      buttons: [{ title: 'Send now' }, { title: 'Skip' }]
    });
    return log(r, 'Asked you');
  }

  await doSend(r, text);
}

async function doSend(r, text) {
  const res = await sendToTeams(r, text);
  await log(r, res.ok ? 'Sent ✓' : 'Failed: ' + res.error);
  if (!res.ok) {
    chrome.notifications.create('err:' + Date.now(), {
      type: 'basic', iconUrl: ICON, title: 'Could not send: ' + r.name,
      message: res.error, priority: 2
    });
  }
  return res;
}

// pending notification data (survives service worker restarts)
async function setPending(id, data) {
  const { pending = {} } = await chrome.storage.session.get('pending');
  pending[id] = data;
  await chrome.storage.session.set({ pending });
}
async function takePending(id) {
  const { pending = {} } = await chrome.storage.session.get('pending');
  const data = pending[id];
  delete pending[id];
  await chrome.storage.session.set({ pending });
  return data;
}

chrome.notifications.onButtonClicked.addListener(async (id, idx) => {
  chrome.notifications.clear(id);
  const data = await takePending(id);
  if (!data || !id.startsWith('ask:')) return;
  if (idx === 0) await doSend(data.reminder, data.text);
  else await log(data.reminder, 'Skipped by you');
});

chrome.notifications.onClicked.addListener(async id => {
  chrome.notifications.clear(id);
  const data = await takePending(id);
  if (id.startsWith('open:')) {
    chrome.tabs.create({ url: (data && data.link) || 'https://teams.microsoft.com/' });
  }
});

chrome.notifications.onClosed.addListener(id => { takePending(id); });

// messages from popup
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    if (msg.type === 'sendNow') {
      const { reminders } = await getState();
      const r = reminders.find(x => x.id === msg.id);
      if (!r) return reply({ ok: false, error: 'Not found' });
      if (r.mode === 'notify') { await fire(r, true); return reply({ ok: true }); }
      reply(await doSend(r, fillVars(r.message)));
    }
  })();
  return true; // async reply
});

// ---------- Teams sending ----------
function waitLoaded(tabId, timeout = 60000) {
  return new Promise(resolve => {
    const done = () => { chrome.tabs.onUpdated.removeListener(fn); clearTimeout(t); resolve(); };
    const fn = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, timeout);
    chrome.tabs.onUpdated.addListener(fn);
    chrome.tabs.get(tabId).then(tab => { if (tab.status === 'complete') done(); }).catch(done);
  });
}

// Make Teams open the link in the browser directly (skips the "Open Teams app?" page)
function webLink(link) {
  try {
    const u = new URL(link);
    if (!u.searchParams.has('webjoin')) u.searchParams.set('webjoin', 'true');
    return u.toString();
  } catch {
    return link;
  }
}

async function sendToTeams(r, text) {
  const link = r.link, chatName = (r.chatName || '').trim();
  let tabId, ownTab = false, prevTab = null;
  try {
    // remember the tab you are on, so we can come back to it
    const [cur] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    prevTab = cur || null;

    const teamsTabs = await chrome.tabs.query({ url: TEAMS_URLS });
    if (chatName) {
      // Best way: open Teams normally and click the chat by its name (no links, no "Open app?" page)
      if (teamsTabs.length) {
        tabId = teamsTabs[0].id;
        await chrome.tabs.update(tabId, { active: true });
        await chrome.windows.update(teamsTabs[0].windowId, { focused: true });
      } else {
        const tab = await chrome.tabs.create({ url: 'https://teams.microsoft.com/v2/', active: true });
        tabId = tab.id; ownTab = true;
      }
    } else if (link) {
      const tab = await chrome.tabs.create({ url: webLink(link), active: true });
      tabId = tab.id; ownTab = true;
    } else {
      if (!teamsTabs.length) return { ok: false, error: 'No Teams tab open. Add a chat name.' };
      tabId = teamsTabs[0].id;
      // Teams only accepts typing when its tab is visible
      await chrome.tabs.update(tabId, { active: true });
      await chrome.windows.update(teamsTabs[0].windowId, { focused: true });
    }
    await waitLoaded(tabId);

    // Teams may reload/redirect while loading (e.g. "Use the web app instead"),
    // which stops the script, so try a few times.
    let last = { ok: false, error: 'Teams page did not respond.' };
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const [res] = await chrome.scripting.executeScript({
          target: { tabId }, world: 'MAIN', func: teamsSend, args: [text, chatName]
        });
        last = (res && res.result) || last;
        if (last.ok || last.final) break;
      } catch (e) {
        last = { ok: false, error: String(e && e.message || e) };
        if (/cannot access|permission|blocked/i.test(last.error)) {
          last.error += ' (The browser or your IT policy may block extensions on Teams.)';
          break;
        }
      }
      await new Promise(r => setTimeout(r, 3000));
      await waitLoaded(tabId, 30000);
    }
    return last;
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  } finally {
    if (ownTab && tabId) setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 4000);
    if (prevTab && prevTab.id !== tabId) {
      setTimeout(() => chrome.tabs.update(prevTab.id, { active: true }).catch(() => {}), 4500);
    }
  }
}

// Runs INSIDE the Teams page. Must be self-contained.
async function teamsSend(text, chatName) {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const visible = el => el && (el.offsetParent !== null || el.getClientRects().length > 0);
  const find = sels => {
    for (const s of sels) {
      const el = [...document.querySelectorAll(s)].find(visible);
      if (el) return el;
    }
    return null;
  };
  const editorSel = [
    '[data-tid="ckeditor"][contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    '[contenteditable="true"][aria-label*="message" i]',
    '[contenteditable="true"][aria-label*="reply" i]'
  ];
  const newPostSel = [
    'button[data-tid="channel-start-new-post-button"]',
    'button[data-tid*="new-post" i]',
    'button[aria-label*="Start a post" i]',
    'button[aria-label*="New conversation" i]',
    'button[aria-label*="New post" i]'
  ];
  const sendSel = [
    'button[data-tid="newMessageCommands-send"]',
    'button[name="send"]',
    'button[aria-label="Send" i]',
    'button[title^="Send" i]'
  ];

  // click a button/link by its visible text
  const clickText = re => {
    const el = [...document.querySelectorAll('button, a, [role="button"]')]
      .find(e => visible(e) && re.test((e.innerText || e.getAttribute('aria-label') || '').trim()));
    if (el) { el.click(); return true; }
    return false;
  };

  // 0. open the chat by name (from the chat list on the left)
  if (chatName) {
    const want = chatName.toLowerCase();
    const titleOf = el => ((el.getAttribute('aria-label') || el.innerText || '').split('\n')[0] || '').trim().toLowerCase();
    let item = null;
    for (let i = 0; i < 90 && !item; i++) {
      clickText(/use (the )?web app|continue on this browser|open in (your )?browser|use teams on the web/i);
      const items = [...document.querySelectorAll('[role="treeitem"], [data-tid*="chat-list-item"]')].filter(visible);
      item = items.find(el => titleOf(el) === want) ||
             items.find(el => titleOf(el).startsWith(want)) ||
             items.find(el => (el.innerText || '').toLowerCase().includes(want));
      if (!item) {
        // make sure the Chat section is open
        if (i === 5 || i === 20) { const chatBtn = find(['button[aria-label^="Chat" i]', '[data-tid="app-bar-chat"]', 'button[data-tid*="chat" i][role="tab"]']); if (chatBtn) chatBtn.click(); }
        await sleep(1000);
      }
    }
    if (!item) return { ok: false, final: true, error: `Chat "${chatName}" not found in your Teams chat list. Pin it or check the name.` };
    (item.querySelector('a, [role="button"]') || item).click();
    await sleep(2500); // let the chat open
  }

  // 1. wait for message box (Teams can take a while to load)
  let ed = null;
  for (let i = 0; i < 90 && !ed; i++) {
    ed = find(editorSel);
    if (!ed) {
      // Teams link page: "Open in app / Use the web app instead"
      clickText(/use (the )?web app|continue on this browser|open in (your )?browser|use teams on the web/i);
      if (i > 8) { const np = find(newPostSel); if (np) np.click(); } // channels: "Start a post"
      await sleep(1000);
    }
  }
  if (!ed) {
    const where = (document.title || '') + ' — ' + location.href.slice(0, 80);
    return { ok: false, final: true, error: 'Message box not found on page: ' + where +
      '. Check you are signed in to Teams and the link opens the chat.' };
  }

  // 2. type the message
  ed.focus();
  await sleep(400);
  const dt = new DataTransfer();
  dt.setData('text/plain', text);
  ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  await sleep(600);
  if (!ed.innerText.trim()) {
    text.split('\n').forEach((line, i) => {
      if (i) document.execCommand('insertParagraph');
      document.execCommand('insertText', false, line);
    });
    await sleep(600);
  }
  if (!ed.innerText.trim()) return { ok: false, final: true, error: 'Could not type into the Teams message box.' };

  // 3. press Send
  let btn = find(sendSel);
  for (let i = 0; i < 10 && (!btn || btn.disabled); i++) { await sleep(300); btn = find(sendSel); }
  if (btn && !btn.disabled) btn.click();
  else ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));

  // 4. check the box is empty again (= sent)
  for (let i = 0; i < 10; i++) {
    await sleep(400);
    const box = find(editorSel);
    if (!box || !box.innerText.trim()) return { ok: true };
  }
  return { ok: false, final: true, error: 'Message was typed but Send did not work.' };
}
