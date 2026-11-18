// Shared helpers for driving the K1 classic web client (dev1-nati) with Playwright.
// Run scripts with: NODE_PATH=<qa-dashboard>/node_modules node tests/k1/<script>.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.K1_URL || 'https://dev1-nati.citylab.local';
const USER = process.env.K1_USER || 'sm1_dev1';
const PASS = process.env.K1_PASS;   // set K1_PASS in your shell; never commit the password
if (!PASS) throw new Error('Set K1_PASS (the QA account password) before running the K1 scripts');
const OUT = process.env.K1_OUT || path.join(__dirname, '..', '..', '.playwright-mcp', 'k1dev1');
fs.mkdirSync(OUT, { recursive: true });

// Read-only guard: every write is blocked unless K1_ALLOW_WRITES=1.
// POSTs that only read (login, searches, filters) are let through by pattern.
const READ_POST = [/\/auth\//, /\/users\/login/, /connect-ws/, /by-filters/, /\/events\/map/, /search/i, /filter/i, /query/i, /\/count/, /\/list/, /users\/ws\/notify/, /audittrail/, /\/reports?\//i,
  /keepAlive/, /severity\/compute/,/client-logs/, /vmss\/tokens/, /restore-audit/, /prepare-vms/];

async function launch({ headless = true, allowWrites = process.env.K1_ALLOW_WRITES === '1' } = {}) {
  const browser = await chromium.launch({ headless, args: ['--ignore-certificate-errors'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1600, height: 950 }, locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  const page = await ctx.newPage();
  const log = { api: [], blocked: [], errors: [] };
  page.on('console', m => { if (m.type() === 'error') log.errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', e => log.errors.push('PAGEERROR ' + e.message.slice(0, 300)));
  page.on('response', r => { const u = r.url(); if (u.includes('/api/')) log.api.push(`${r.request().method()} ${r.status()} ${u.replace(BASE, '')}`); });
  if (!allowWrites) {
    await page.route('**/api/**', route => {
      const req = route.request(); const m = req.method(); const u = req.url();
      if (m === 'GET' || m === 'OPTIONS' || READ_POST.some(rx => rx.test(u))) return route.continue();
      log.blocked.push(`${m} ${u.replace(BASE, '')} ${(req.postData() || '').slice(0, 200)}`);
      return route.fulfill({ status: 418, contentType: 'application/json', body: '{"blockedByQaGuard":true}' });
    });
  }
  await page.goto(`${BASE}/auth/login`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.fill('#email', USER); await page.fill('#password', PASS);
  await page.click('#loginFormBtnLocal').catch(() => page.press('#password', 'Enter'));
  await page.waitForURL(/dashboard|workspaces|organizations/, { timeout: 60000 });
  await page.waitForTimeout(3000);
  return { browser, ctx, page, log };
}

async function snap(page, name) { await page.screenshot({ path: path.join(OUT, `${name}.png`) }); }

// Inventory of visible interactive elements: testid, aria-label, title, tooltip, icon, text.
async function inventory(page, name, scope = 'body') {
  const sel = ['button', 'a', '[role=button]', '[role=tab]', '[role=menuitem]', 'input', 'select', '[data-testid]', '[ptooltip]', 'i.pi'].map(s => `${scope} ${s}`).join(', ');
  const items = await page.$$eval(sel, els => {
    const seen = new Set(); const out = [];
    for (const e of els) {
      const r = e.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
      const iconEl = e.tagName === 'I' ? e : e.querySelector && e.querySelector('i.pi, mat-icon, img, svg use');
      const icon = iconEl ? (iconEl.tagName === 'I' ? iconEl.className : iconEl.tagName === 'IMG' ? iconEl.getAttribute('src') : iconEl.tagName === 'use' ? iconEl.getAttribute('href') || iconEl.getAttribute('xlink:href') : iconEl.textContent) : undefined;
      const rec = {
        tag: e.tagName.toLowerCase(), testid: e.getAttribute('data-testid') || undefined, id: e.id || undefined,
        aria: e.getAttribute('aria-label') || undefined, title: e.getAttribute('title') || undefined,
        tip: e.getAttribute('ptooltip') || e.getAttribute('mattooltip') || undefined, icon: icon || undefined,
        fc: e.getAttribute('formcontrolname') || undefined, type: e.getAttribute('type') || undefined,
        text: (e.innerText || e.value || '').trim().replace(/\s+/g, ' ').slice(0, 60) || undefined,
        disabled: e.disabled || e.getAttribute('aria-disabled') === 'true' || undefined,
        xy: [Math.round(r.x), Math.round(r.y)],
      };
      const key = JSON.stringify([rec.tag, rec.testid, rec.aria, rec.text, rec.icon, rec.xy]);
      if (!seen.has(key)) { seen.add(key); out.push(rec); }
    }
    return out;
  });
  fs.writeFileSync(path.join(OUT, `${name}.inv.json`), JSON.stringify(items, null, 1));
  return items;
}

// Hover an element and return any tooltip text that appears.
async function hoverTip(page, el) {
  await el.hover({ timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(600);
  return page.$$eval('.p-tooltip, [role=tooltip], .mat-tooltip, .mdc-tooltip', ts => ts.map(t => t.innerText.trim()).filter(Boolean));
}

function save(name, data) { fs.writeFileSync(path.join(OUT, name), typeof data === 'string' ? data : JSON.stringify(data, null, 1)); }

module.exports = { launch, snap, inventory, hoverTip, save, BASE, OUT };
