"""
Classic K1 Playwright Lab — run Playwright scripts against the Classic K1 environment.

The harness knows the real K1 Classic UI (workspaces, side panels, PrimeNG widgets — see
classic_k1_knowledge.py), groups steps into test cases (`test(id, title, fn)`), and by default
blocks every write request so exploratory / AI-generated runs cannot change data or send to SAP.
Runs of kind "studio" carry the AI test plan (plan_json) and get an AI report when they finish.
"""
import asyncio
import json
import logging
import os
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from sqlalchemy import select

from app.database.db import ClassicLabRunORM, get_session_factory

logger = logging.getLogger(__name__)

LAB_DIR = Path(__file__).parent.parent.parent / "data" / "classic_lab"
RESULT_MARKER = "RESULT_JSON:"
DEFAULT_ROUTES = ["/dashboard", "/k1admin", "/settings"]
RUN_TIMEOUT_S = 1800

HARNESS = r"""
const { chromium } = require('playwright');
const CFG = JSON.parse(process.env.LAB_CONFIG);
const out = { steps: [], tests: [], console: [], failedRequests: [], blockedWrites: [], passed: false, error: null,
              allowWrites: !!CFG.allowWrites };
const log = (...a) => console.log('[lab]', ...a);
// POSTs that only read data — allowed even when writes are blocked.
const READ_POST = [/\/auth\//, /\/users\/login/, /connect-ws/, /by-filters/, /\/events\/map/, /search/i, /filter/i, /query/i,
  /\/count/, /\/list/, /users\/ws\/notify/, /audittrail/, /keepAlive/, /client-logs/, /vmss\/tokens/, /restore-audit/,
  /prepare-vms/, /severity\/compute/, /watermark\/preview/];
(async () => {
  let browser;
  try { browser = await chromium.launch(CFG.channel ? { channel: CFG.channel } : {}); }
  catch (e) { log('bundled Chromium unavailable, using installed Chrome'); browser = await chromium.launch({ channel: 'chrome' }); }
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1600, height: 950 },
                                             locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const page = await context.newPage();
  let currentTest = null;
  page.on('console', m => { if (m.type() === 'error' && !/418|teapot/.test(m.text())) out.console.push(m.text().slice(0, 300)); });
  page.on('response', r => {
    const t = r.request().resourceType();
    if ((t === 'xhr' || t === 'fetch') && r.status() >= 400 && r.status() !== 418)
      out.failedRequests.push(`${r.status()} ${r.request().method()} ${r.url().replace(CFG.url, '')}`.slice(0, 250));
  });
  if (!CFG.allowWrites) {
    await page.route('**/api/**', route => {
      const req = route.request(); const m = req.method(); const u = req.url();
      if (m === 'GET' || m === 'OPTIONS' || READ_POST.some(rx => rx.test(u))) return route.continue();
      out.blockedWrites.push(`${m} ${u.replace(CFG.url, '')} ${(req.postData() || '').slice(0, 160)}`.slice(0, 300));
      return route.fulfill({ status: 418, contentType: 'application/json', body: '{"blockedByQaGuard":true}' });
    });
  }
  let shots = 0;
  async function snap() { const p = `${CFG.shotPrefix}_${++shots}.png`; await page.screenshot({ path: p }).catch(() => {}); return shots; }
  async function step(name, fn) {
    const t0 = Date.now(); log('step:', name);
    try {
      await fn();
      out.steps.push({ name, ok: true, ms: Date.now() - t0, shot: await snap(), url: page.url(), test: currentTest && currentTest.id });
      log(`  ok (${Date.now() - t0} ms)`);
    } catch (e) {
      const msg = String((e && e.message) || e).split('\n')[0].slice(0, 600);
      const detail = String((e && e.message) || e).slice(0, 2500);
      let outline = '';
      try { outline = await page.locator('body').ariaSnapshot({ timeout: 5000 }); }
      catch (_) { outline = await page.locator('body').innerText({ timeout: 3000 }).catch(() => ''); }
      out.steps.push({ name, ok: false, ms: Date.now() - t0, error: msg, detail, outline: String(outline).slice(0, 12000),
                       shot: await snap(), url: page.url(), title: await page.title().catch(() => ''),
                       test: currentTest && currentTest.id });
      log('  FAILED:', msg);
      throw e;
    }
  }
  async function test(id, title, fn) {
    const t0 = Date.now(); log('TEST', id, title);
    const rec = { id: String(id), title, ok: false, ms: 0, error: null };
    const s0 = out.steps.length, f0 = out.failedRequests.length, b0 = out.blockedWrites.length;
    currentTest = { id: rec.id, f0 };
    out.tests.push(rec);
    try { await fn(); rec.ok = true; }
    catch (e) {
      rec.error = String((e && e.message) || e).split('\n')[0].slice(0, 600);
      if (!out.steps.slice(s0).some(s => !s.ok))
        out.steps.push({ name: '(test body)', ok: false, ms: Date.now() - t0, error: rec.error, shot: await snap(), url: page.url(), test: rec.id });
      log('  TEST FAILED:', rec.error);
    }
    rec.ms = Date.now() - t0;
    rec.steps = out.steps.slice(s0).map((s, i) => s0 + i);
    rec.failedRequests = out.failedRequests.slice(f0);
    rec.blockedWrites = out.blockedWrites.slice(b0);
    currentTest = null;
  }
  async function shellReady(ms = 45000) {
    await page.locator('[data-testid=sidebar-menu-dashboard], #loginFormBtnLocal, #password').first()
      .waitFor({ state: 'visible', timeout: ms }).catch(() => {});
    await page.waitForTimeout(1500);
  }
  async function open(route, ms = 45000) {
    await page.goto(CFG.url + route, { waitUntil: 'domcontentloaded', timeout: ms });
    await shellReady(ms);
  }
  async function login(user = CFG.user, password = CFG.password) {
    if (!user || !password) throw new Error('No QA account configured in the settings');
    const loginPath = CFG.loginPath || '/auth/login';
    await page.goto(CFG.url + loginPath, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const pwd = page.locator('#password, input[type=password]').first();
    await pwd.waitFor({ state: 'visible', timeout: 60000 });
    await page.locator('#email, #username, input[name=email], input[name=username], input[type=text]').first().fill(user);
    await pwd.fill(password);
    await page.locator('#loginFormBtnLocal, button[type=submit], button:has-text("כניסה"), button:has-text("Login")').first().click();
    await page.waitForURL(u => !String(u).includes(loginPath), { timeout: 45000 }).catch(() => {});
    if (String(page.url()).includes(loginPath)) throw new Error('Login failed — still on the login page as ' + user);
    await shellReady();
  }
  // A forgotten waitForResponse/waitFor promise must not crash the whole run: log it and carry on.
  process.on('unhandledRejection', e => { try { log('ignored unhandled promise rejection:', String((e && e.message) || e).slice(0, 200)); } catch (_) {} });
  // After save / cancel / close of a handled event K1 asks 'שחרר את האירוע מנעילה?' (כן = release the lock, לא = keep it).
  // Answer it automatically so it never blocks the next click. Default: כן (release) — set k1.keepLock = true to answer לא.
  const lockDialog = page.locator('.p-confirm-dialog').filter({ hasText: 'שחרר את האירוע מנעילה' });
  await page.addLocatorHandler(lockDialog, async () => {
    const keep = k1.keepLock;
    log('auto-answer lock dialog:', keep ? 'לא (keep lock)' : 'כן (release lock)');
    await lockDialog.locator(keep ? '.confirm-reject-btn' : '.confirm-accept-btn').first().click();
    await page.waitForTimeout(1200);
  }).catch(e => log('lock handler not installed', String(e).slice(0, 120)));
  const k1 = {
    keepLock: false,
    async texts(sel) {
      return page.$$eval(sel, es => es.filter(e => e.getBoundingClientRect().width > 0)
        .map(e => (e.innerText || '').trim().replace(/\s+/g, ' ')).filter(Boolean));
    },
    async home() { await open('/dashboard'); },
    async workspace(name) {
      const sel = `[data-testid="sidebar-workspace-${String(name).toLowerCase()}"]`;
      if (!(await page.locator(sel).count())) await k1.home();
      await page.locator(sel).first().click();
      await page.waitForTimeout(3000);
    },
    async eventsTable(name = 'events') {
      await k1.workspace(name);
      await page.locator('[data-testid^="event-row-"]').first().waitFor({ state: 'visible', timeout: 45000 });
      return page.locator('[data-testid^="event-row-"]').count();
    },
    async search(text) {
      const s = page.locator('input.search-input').first();
      await s.fill(String(text)); await s.press('Enter'); await page.waitForTimeout(3500);
      return page.$$eval('[data-testid^="event-row-"]', es => es.map(e => e.getAttribute('data-testid').replace('event-row-', '')));
    },
    async openEvent(id) {
      if (!(await page.locator('[data-testid^="event-row-"]').count())) await k1.eventsTable();
      let row;
      if (id) { await k1.search(id); row = page.locator(`[data-testid="event-row-${id}"]`).first(); }
      else row = page.locator('[data-testid^="event-row-"]').first();
      await row.locator('td').first().click();
      // the panel element can exist hidden in the DOM — wait for a visible one
      await page.locator('.event-details-modal').filter({ visible: true }).first().waitFor({ state: 'visible', timeout: 40000 });
      await page.waitForTimeout(3000);
    },
    async tab(name) {
      await page.locator('a.p-tabview-nav-link').filter({ hasText: name }).filter({ visible: true }).first().click();
      await page.waitForTimeout(2000);
    },
    async closePanel() { await page.keyboard.press('Escape'); await page.waitForTimeout(1200); },
    async openWizard() {
      await page.locator('[data-testid=btn-navbar-create-event]').first().click();
      await page.locator('[data-testid=btn-save-event]').first().waitFor({ state: 'visible', timeout: 30000 });
      await page.waitForTimeout(2500);
    },
    async closeOverlay() {
      const h = page.locator('.p-sidebar-header').filter({ visible: true }).first();
      if (await h.count()) { const b = await h.boundingBox(); if (b) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); }
      else await page.mouse.click(800, 70);
      await page.waitForTimeout(500);
    },
    async dropdownOptions(target) {
      const d = typeof target === 'string' ? page.locator(target).first() : target;
      await d.click(); await page.waitForTimeout(900);
      const t = await k1.texts('.p-dropdown-items li, .p-multiselect-items li');
      await k1.closeOverlay();
      if (await page.locator('.p-dropdown-items, .p-multiselect-items').first().isVisible().catch(() => false)) await d.click().catch(() => {});
      return t;
    },
    async rowMenu(id) {
      const row = id ? page.locator(`[data-testid="event-row-${id}"]`).first() : page.locator('[data-testid^="event-row-"]').first();
      await row.click({ button: 'right' }); await page.waitForTimeout(1000);
      return k1.texts('.p-contextmenu li');
    },
    async pickType(search = 'תאונה קלה', leaf = 'תאונה קלה / בינונית') {
      const picker = page.locator('[data-testid=event-type-picker]').filter({ visible: true }).first();
      await picker.locator('input.search-input').fill(search); await page.waitForTimeout(2000);
      const item = picker.locator('.selectable-item').filter({ hasText: leaf }).first();
      // the search result groups are sometimes left collapsed — open collapsed headers until the leaf shows
      for (let i = 0; i < 6 && !(await item.isVisible().catch(() => false)); i++) {
        const closed = picker.locator('[aria-expanded=false]').filter({ visible: true });
        if (!(await closed.count())) break;
        await closed.first().click(); await page.waitForTimeout(800);
      }
      await item.click(); await page.waitForTimeout(1500);
    },
    async choose(dropdown, option) {
      const d = typeof dropdown === 'string' ? page.locator(dropdown).filter({ visible: true }).first() : dropdown;
      await d.click(); await page.waitForTimeout(800);
      await page.locator('.p-dropdown-items li').filter({ hasText: option }).first().click(); await page.waitForTimeout(800);
    },
    // Create an event through the wizard and return its id. Needs CFG.allowWrites.
    async createEvent(o = {}) {
      const short = o.short || ('QA-AUTO ' + new Date().toISOString().slice(5, 16).replace('T', ' '));
      if (!CFG.allowWrites) throw new Error('createEvent needs writes — enable "Allow writes" for this run');
      await k1.openWizard();
      await k1.choose(page.locator('p-dropdown').filter({ hasText: 'סטטוס אירוע' }).first(), o.status || 'בתהליך פתיחה');
      await k1.pickType(o.typeSearch || 'תאונה קלה', o.typeLeaf || 'תאונה קלה / בינונית');
      await page.getByText(o.traffic || 'ללא חסימה', { exact: true }).first().click(); await page.waitForTimeout(500);
      await page.getByRole('textbox', { name: 'תיאור קצר' }).first().fill(short);
      for (const [sel, v] of [['#lng', String(o.lng || '34.857778')], ['#lat', String(o.lat || '32.021930')]]) {
        const f = page.locator(sel).first(); await f.click(); await f.fill(''); await f.type(v, { delay: 20 }); await f.press('Tab'); await page.waitForTimeout(1200);
      }
      await k1.choose(page.locator('[data-testid=event-directions-picker]').nth(1), o.direction || 'שני הכיוונים');
      const resp = page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/v1\/events(\?|$)/.test(r.url()), { timeout: 30000 });
      await page.locator('[data-testid=btn-save-event]').first().click();
      const r = await resp; if (r.status() >= 400) throw new Error('create failed: HTTP ' + r.status());
      let id = null; try { const j = await r.json(); id = j.Id || j.id || j.EventId || (j.data && (j.data.Id || j.data.id)) || null; } catch (_) {}
      await page.locator('[data-testid=btn-save-event]').filter({ visible: true }).first().waitFor({ state: 'hidden', timeout: 20000 }).catch(() => {});
      if (!id) {   // fall back: newest row created by this user with our short description
        await k1.eventsTable();
        id = await page.$$eval('[data-testid^="event-row-"]', (es, s) => { const e = es.find(x => x.innerText.includes(s)); return e ? e.getAttribute('data-testid').replace('event-row-', '') : null; }, short);
      }
      if (!id) throw new Error('createEvent: the event was saved but its id could not be read (POST response / table row)');
      log('created event', id, short);
      return id;
    },
    async admin(path = '') { await open(String(path).startsWith('/settings') ? path : '/k1admin' + path); await page.waitForTimeout(2500); },
    async toasts() { return k1.texts('.p-toast-message'); },
    panel() { return page.locator('.event-details-modal').filter({ visible: true }).first(); },
    footerButton(name) {
      return page.locator('.app-p-sidebar-footer button').filter({ visible: true }).filter({ hasText: new RegExp('^\\s*' + name + '\\s*$') }).first();
    },
    // Lock the open event to the QA user (לטפל). Needs writes.
    async handle() {
      const un = page.locator('[data-testid=btn-unhandle-event]').filter({ visible: true });
      if (await un.count()) return;
      await page.locator('[data-testid=btn-handle-event]').filter({ visible: true }).first().click();
      await un.first().waitFor({ state: 'visible', timeout: 15000 }); await page.waitForTimeout(1000);
    },
    // Release the lock (לא לטפל) if we hold it; safe to call when not handled.
    async unhandle() {
      const un = page.locator('[data-testid=btn-unhandle-event]').filter({ visible: true });
      if (await un.count()) { await un.first().click(); await page.waitForTimeout(2000); return true; }
      return false;
    },
    // Handle + ערוך: the panel fields become editable.
    async edit() {
      await k1.handle();
      const b = k1.footerButton('ערוך');
      for (let i = 0; i < 40 && !(await b.isEnabled().catch(() => false)); i++) await page.waitForTimeout(250);
      await b.click(); await page.waitForTimeout(1200);
    },
    // שמור in the details panel; waits for the PUT and returns its HTTP status. The lock dialog that follows is auto-answered.
    async save() {
      const s = page.locator('[data-testid=btn-save-event]').filter({ visible: true }).first();
      for (let i = 0; i < 40 && !(await s.isEnabled().catch(() => false)); i++) await page.waitForTimeout(250);
      const resp = page.waitForResponse(r => ['PUT', 'PATCH', 'POST'].includes(r.request().method()) && /\/api\/v1\/events\/\d+/.test(r.url()), { timeout: 30000 }).catch(() => null);
      await s.click();
      const r = await resp; await page.waitForTimeout(2500);
      const st = r ? r.status() : null; log('save →', r ? r.request().method() + ' ' + st : 'no request seen');
      return st;
    },
    // Link the OPEN event (must be in edit mode: k1.edit()) to a parent event id via ⊕ → 'קשר לאירוע אב'.
    async linkParent(parentId) {
      await k1.panel().locator('p-button.duplicate-event, .duplicate-event button').first().click(); await page.waitForTimeout(800);
      await page.locator('.p-menu:visible .p-menuitem, .p-tieredmenu:visible .p-menuitem').filter({ hasText: 'קשר לאירוע אב' }).first().click();
      const sheet = page.locator('.p-sidebar-bottom').filter({ visible: true }).last();
      await sheet.waitFor({ state: 'visible', timeout: 15000 });
      await sheet.locator('#filter').fill(String(parentId)); await page.waitForTimeout(3000);
      const row = sheet.locator('tbody tr').filter({ hasText: String(parentId) }).first();
      await row.waitFor({ state: 'visible', timeout: 15000 });
      // selecting = the row's radio (a plain row click does not select)
      await row.locator('p-tableradiobutton .p-radiobutton-box, .p-radiobutton-box, [role=radio]').first().click(); await page.waitForTimeout(600);
      const btn = sheet.getByRole('button', { name: 'קשר לאב' });
      for (let i = 0; i < 20 && !(await btn.isEnabled()); i++) await page.waitForTimeout(250);
      await btn.click(); await page.waitForTimeout(2000);
    },
    // Set the reminder of the OPEN event (edit mode). date 'DD/MM/YYYY', time 'HH:MM'. A clock icon covers the time input,
    // so the inputs are filled without clicking them. Save with k1.save().
    // The reminder form has its OWN שמור/עדכן button (separate from the panel footer). Date is picked from the calendar popup
    // (day `day` of next month), time is typed. Returns the reminder section text after saving (expect 'תזכורת הוגדרה').
    async setReminder(day = 15, time = '10:30', message = 'QA-AUTO reminder') {
      let d = page.locator('#reminderDate').filter({ visible: true }).first();
      if (!(await d.count())) { await k1.panel().getByRole('button', { name: /הגדר מתזכורת/ }).first().click(); await page.waitForTimeout(1200); }
      d = page.locator('#reminderDate').filter({ visible: true }).first();
      await d.waitFor({ state: 'visible', timeout: 10000 });
      await d.click({ force: true }); await page.waitForTimeout(800);
      const pop = page.locator('.p-datepicker').filter({ visible: true }).first();
      await pop.locator('.p-datepicker-next').first().click(); await page.waitForTimeout(500);
      await pop.locator('td:not(.p-datepicker-other-month) span:not(.p-disabled)').filter({ hasText: new RegExp('^' + day + '$') }).first().click();
      await page.waitForTimeout(600);
      const t = page.locator('#reminderTime').filter({ visible: true }).first();
      // a p-calendar time-only input ignores fill(): type it key by key, fall back to the popup's hour arrow
      await t.click({ force: true }); await t.press('Control+a'); await t.pressSequentially(time, { delay: 80 }); await page.waitForTimeout(600);
      const form = page.locator('.event-reminder-container').filter({ visible: true }).first();
      if (/נדרש להזין שעה/.test(await form.innerText().catch(() => '')) || !(await t.inputValue())) {
        const tp = page.locator('.p-datepicker-timeonly, .p-timepicker').filter({ visible: true }).first();
        if (await tp.count()) { await tp.locator('.p-hour-picker button').first().click(); await page.waitForTimeout(400); }
      }
      const msg = page.locator('#reminderMessage').filter({ visible: true }).first();
      if (await msg.count()) { await msg.click(); await msg.fill(message); }
      const vals = [await d.inputValue(), await t.inputValue()]; log('reminder values', JSON.stringify(vals));
      await form.locator('.form-actions button, [reminderActions] button, button').filter({ hasText: /^\s*(שמור|עדכן)\s*$/ }).first().click();
      await page.waitForTimeout(2500);
      const txt = (await form.innerText().catch(() => '')).replace(/\s+/g, ' ');
      log('reminder section', txt.slice(0, 300));
      return txt;
    },
    // Text of the reminder section of the open event (expands the collapsed 'הגדר מתזכורת' accordion first).
    async readReminder() {
      const box = page.locator('.event-reminder-container').filter({ visible: true }).first();
      if (!(await box.count())) { await k1.panel().getByRole('button', { name: /הגדר מתזכורת/ }).first().click(); await page.waitForTimeout(1500); }
      return (await box.innerText().catch(() => '')).replace(/\s+/g, ' ');
    },
  };
  const expect = {
    async visible(selector, ms = 15000) { await page.locator(selector).first().waitFor({ state: 'visible', timeout: ms }); },
    async hidden(selector, ms = 15000) { await page.locator(selector).first().waitFor({ state: 'hidden', timeout: ms }); },
    async text(words, ms = 15000) { await page.getByText(words, { exact: false }).first().waitFor({ state: 'visible', timeout: ms }); },
    async count(selector, min = 1) { const n = await page.locator(selector).count(); if (n < min) throw new Error(`expected at least ${min} × ${selector}, found ${n}`); return n; },
    ok(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); },
    noFailedRequests(pattern) {
      const from = currentTest ? currentTest.f0 : 0;
      const bad = out.failedRequests.slice(from).filter(r => !pattern || r.includes(pattern));
      if (bad.length) throw new Error('failed API calls: ' + bad.slice(0, 5).join(' | '));
    },
  };
  try {
    /*__USER_SCRIPT__*/
    out.passed = out.tests.length ? out.tests.every(t => t.ok) : (out.steps.length > 0 && out.steps.every(s => s.ok));
  } catch (e) {
    out.error = String((e && e.message) || e).split('\n')[0].slice(0, 1000);
  } finally {
    await browser.close().catch(() => {});
    console.log('RESULT_JSON:' + JSON.stringify(out));
  }
})().catch(e => { console.log('RESULT_JSON:' + JSON.stringify({ ...out, error: String(e.message || e) })); });
"""

INVESTIGATION_SCRIPT = r"""
await login();
const explore = {};
async function capture() {
  await page.waitForTimeout(3000);
  let outline = '';
  try { outline = await page.locator('body').ariaSnapshot({ timeout: 8000 }); }
  catch (_) { outline = await page.locator('body').innerText({ timeout: 5000 }).catch(() => ''); }
  return { title: await page.title().catch(() => ''), url: page.url(), outline: String(outline).slice(0, 3000) };
}
for (const ws of ['events', 'map', 'cameras']) {
  await step('explore workspace ' + ws, async () => { await k1.workspace(ws); explore['workspace:' + ws] = await capture(); });
}
await step('explore event details', async () => { await k1.openEvent(); explore['event-details'] = await capture(); await k1.closePanel(); });
await step('explore create wizard', async () => { await k1.openWizard(); explore['create-wizard'] = await capture(); await k1.closePanel(); });
await step('explore admin', async () => { await k1.admin(''); explore['/k1admin'] = await capture(); });
log('EXPLORE_DATA:' + JSON.stringify(explore));
""".strip()

TEMPLATES = {
    "smoke": {
        "name": "Smoke — sign in and open every workspace",
        "script": """await login();
await test('S1', 'Dashboard shows the workspace tiles', async () => {
  await step('open dashboard', async () => { await k1.home(); await expect.text('סביבת העבודה שלי'); });
});
for (const ws of ['events', 'map', 'cameras']) {
  await test('WS-' + ws, 'Workspace ' + ws + ' opens without API errors', async () => {
    await step('open ' + ws, async () => { await k1.workspace(ws); await page.waitForTimeout(4000); });
    await step('no failed API calls', async () => expect.noFailedRequests());
  });
}
await test('S2', 'Settings (admin) opens', async () => {
  await step('open /k1admin', async () => { await k1.admin(''); await expect.text('הגדרות'); });
});""",
    },
    "events": {
        "name": "Events table — load, search, row menu, details tabs",
        "script": """await login();
await test('E1', 'Events table loads with rows', async () => {
  await step('open events', async () => { const n = await k1.eventsTable(); expect.ok(n > 0, 'no rows'); });
});
await test('E2', 'Search by event id', async () => {
  await step('search first id', async () => {
    const id = (await page.locator('[data-testid^="event-row-"]').first().getAttribute('data-testid')).replace('event-row-', '');
    const rows = await k1.search(id); expect.ok(rows.includes(id), 'event ' + id + ' not found by search');
    await k1.search('');
  });
});
await test('E3', 'Row context menu has the 7 actions', async () => {
  await step('right-click first row', async () => { const items = await k1.rowMenu(); log(items); expect.ok(items.length >= 7, 'menu items: ' + items.join(', ')); await page.keyboard.press('Escape'); });
});
await test('E4', 'Event details tabs load', async () => {
  await step('open first event', async () => k1.openEvent());
  for (const t of ['פרטי אירוע', 'פונה', 'יומן', 'אב ובן', 'הקצאה', 'איתורים', 'מדיה', 'מצלמות'])
    await step('tab ' + t, async () => k1.tab(t));
  await step('no failed API calls', async () => expect.noFailedRequests());
  await k1.closePanel();
});""",
    },
    "wizard": {
        "name": "Create-event wizard — fields and validation (no save)",
        "script": """await login();
await test('W1', 'Wizard opens with its 5 tabs', async () => {
  await step('open wizard', async () => k1.openWizard());
  await step('tabs', async () => { const t = await k1.texts('a.p-tabview-nav-link'); log(t); expect.ok(['פרטי אירוע', 'פונה', 'יומן', 'הקצאה', 'מדיה'].every(x => t.join(' ').includes(x)), 'tabs: ' + t.join(', ')); });
});
await test('W2', 'Empty save is rejected', async () => {
  await step('save empty', async () => { await page.locator('[data-testid=btn-save-event]').first().click(); await expect.text('אנא בחר סטטוס אירוע'); });
});
await test('W3', 'Priority and severity values', async () => {
  await step('priority', async () => { const o = await k1.dropdownOptions('[data-testid=priority-picker] p-dropdown'); expect.ok(o.length === 3, o.join(',')); });
  await step('severity', async () => { const o = await k1.dropdownOptions('[data-testid=severity-picker] p-dropdown'); expect.ok(o.length === 5, o.join(',')); });
  await k1.closePanel();
});""",
    },
}


def _iso(d):
    return d.isoformat() if d else None


def _now():
    return datetime.now(timezone.utc)


class ClassicLabService:
    def __init__(self):
        self._runs: dict[int, asyncio.Task] = {}

    async def mark_interrupted(self):
        async with get_session_factory()() as session:
            q = select(ClassicLabRunORM).where(ClassicLabRunORM.status.in_(("pending", "running")))
            for r in (await session.execute(q)).scalars().all():
                r.status = "error"
                r.log_output = (r.log_output or "") + "\n[interrupted by restart]"
                r.finished_at = _now()
            await session.commit()

    def screenshot_path(self, run_id: int, n: int) -> Path:
        return LAB_DIR / str(run_id) / f"shot_{n}.png"

    async def list_runs(self, limit: int = 50, kind: Optional[str] = None) -> list[dict]:
        async with get_session_factory()() as session:
            q = select(ClassicLabRunORM).order_by(ClassicLabRunORM.id.desc()).limit(limit)
            if kind:
                q = q.where(ClassicLabRunORM.kind == kind)
            rows = (await session.execute(q)).scalars().all()
        result = []
        for r in rows:
            res = json.loads(r.result_json) if r.result_json else {}
            steps = res.get("steps") or []
            tests = res.get("tests") or []
            result.append({
                "id": r.id, "name": r.name, "issue_key": r.issue_key, "kind": r.kind,
                "env_url": r.env_url, "status": r.status, "created_at": _iso(r.created_at),
                "finished_at": _iso(r.finished_at),
                "steps": len(steps), "failed_steps": sum(1 for s in steps if not s.get("ok")),
                "tests": len(tests), "failed_tests": sum(1 for t in tests if not t.get("ok")),
                "verdict": (res.get("report") or {}).get("verdict"),
            })
        return result

    async def get_run(self, run_id: int) -> Optional[dict]:
        async with get_session_factory()() as session:
            r = await session.get(ClassicLabRunORM, run_id)
        if not r:
            return None
        res = json.loads(r.result_json) if r.result_json else {}
        return {
            "id": r.id, "name": r.name, "issue_key": r.issue_key, "kind": r.kind,
            "env_url": r.env_url, "status": r.status, "script": r.script,
            "log": r.log_output, "result": res,
            "plan": json.loads(r.plan_json) if getattr(r, "plan_json", None) else None,
            "created_at": _iso(r.created_at), "finished_at": _iso(r.finished_at),
        }

    async def get_investigation(self) -> Optional[dict]:
        from app.services.classic_hub_service import get_classic_hub_service
        return await get_classic_hub_service()._get_setting("classic_investigation_cache")

    async def _update_result(self, run_id: int, key: str, data) -> None:
        async with get_session_factory()() as session:
            r = await session.get(ClassicLabRunORM, run_id)
            if r:
                res = json.loads(r.result_json) if r.result_json else {}
                res[key] = data
                r.result_json = json.dumps(res)
                await session.commit()

    async def save_explanation(self, run_id: int, data: dict) -> None:
        await self._update_result(run_id, "explanation", data)

    async def save_report(self, run_id: int, data: dict) -> None:
        await self._update_result(run_id, "report", data)

    async def create_run(self, name: str, script: str, cfg: dict, issue_key: Optional[str] = None,
                         kind: str = "script", routes: Optional[list] = None, allow_writes: bool = False,
                         plan: Optional[dict] = None) -> dict:
        env = cfg.get("env") or {}
        url = (env.get("url") or "").rstrip("/")
        async with get_session_factory()() as session:
            row = ClassicLabRunORM(name=name[:200], script=script, issue_key=issue_key, kind=kind, env_url=url,
                                   plan_json=json.dumps(plan) if plan else None)
            session.add(row)
            await session.commit()
            run_id = row.id

        loop = asyncio.get_event_loop()
        task = loop.create_task(self._run(run_id, script, cfg, routes or DEFAULT_ROUTES, kind=kind,
                                          allow_writes=allow_writes))
        self._runs[run_id] = task
        task.add_done_callback(lambda _: self._runs.pop(run_id, None))
        return {"id": run_id, "status": "pending"}

    async def _run(self, run_id: int, script: str, cfg: dict, routes: list, kind: str = "script",
                   allow_writes: bool = False) -> None:
        env = cfg.get("env") or {}
        url = (env.get("url") or "").rstrip("/")
        run_dir = LAB_DIR / str(run_id)
        run_dir.mkdir(parents=True, exist_ok=True)

        lab_cfg = {
            "url": url,
            "user": env.get("user") or "",
            "password": env.get("password") or "",
            "loginPath": env.get("login_path") or "/auth/login",
            "routes": routes,
            "allowWrites": bool(allow_writes),
            "shotPrefix": str(run_dir / "shot"),
        }
        harness = HARNESS.replace("/*__USER_SCRIPT__*/", script)
        script_path = run_dir / "run.js"
        script_path.write_text(harness, encoding="utf-8")

        log_lines = []

        async with get_session_factory()() as session:
            r = await session.get(ClassicLabRunORM, run_id)
            if r:
                r.status = "running"
                await session.commit()

        result_json = None
        error_msg = None

        def _blocking():
            nonlocal result_json, error_msg
            node_path = shutil.which("node") or "node"
            env_vars = {**os.environ, "LAB_CONFIG": json.dumps(lab_cfg)}
            try:
                proc = subprocess.Popen(
                    [node_path, str(script_path)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                    env=env_vars, cwd=str(run_dir), text=True, encoding="utf-8", errors="replace",
                )
                for line in iter(proc.stdout.readline, ""):
                    line = line.rstrip()
                    log_lines.append(line)
                    if line.startswith(RESULT_MARKER):
                        try:
                            result_json = json.loads(line[len(RESULT_MARKER):])
                        except Exception:
                            pass
                proc.wait(timeout=RUN_TIMEOUT_S)
            except Exception as exc:
                error_msg = str(exc)

        await asyncio.to_thread(_blocking)

        status = "error"
        if result_json is not None:
            status = "passed" if result_json.get("passed") else "failed"
            if result_json.get("error") and not result_json.get("steps"):
                status = "error"
        elif error_msg:
            result_json = {"error": error_msg, "steps": [], "passed": False}

        async with get_session_factory()() as session:
            r = await session.get(ClassicLabRunORM, run_id)
            if r:
                r.status = status
                r.log_output = "\n".join(log_lines)[-100000:]
                r.result_json = json.dumps(result_json or {})
                r.finished_at = _now()
                await session.commit()

        from app.services.classic_hub_service import get_classic_hub_service
        hub = get_classic_hub_service()
        if kind == "investigate":
            try:
                outlines = {}
                for line in log_lines:
                    if line.startswith("[lab] EXPLORE_DATA:") or line.startswith("EXPLORE_DATA:"):
                        outlines = json.loads(line.split("EXPLORE_DATA:", 1)[1])
                        break
                await hub._put_setting("classic_investigation_cache", {
                    "outlines": outlines, "run_id": run_id, "saved_at": _now().isoformat(),
                })
            except Exception as exc:
                logger.warning("Could not save investigation cache: %s", exc)

        # Test Studio runs get an AI report as soon as they finish.
        if kind == "studio" and status in ("passed", "failed"):
            try:
                from app.services.classic_ai_service import get_classic_ai_service
                await get_classic_ai_service().studio_report(run_id)
            except Exception as exc:
                logger.warning("Studio report for run %s failed: %s", run_id, exc)
                await self.save_report(run_id, {"error": f"AI report failed: {exc}"})

        if status in ("failed", "error"):
            try:
                await hub.notify("warning", "lab", f"Lab run failed: {(await get_run_name(run_id))}",
                                 f"status={status}", url)
            except Exception:
                pass


async def get_run_name(run_id: int) -> str:
    async with get_session_factory()() as session:
        r = await session.get(ClassicLabRunORM, run_id)
        return r.name if r else str(run_id)


_service: Optional[ClassicLabService] = None


def get_classic_lab_service() -> ClassicLabService:
    global _service
    if _service is None:
        _service = ClassicLabService()
    return _service
