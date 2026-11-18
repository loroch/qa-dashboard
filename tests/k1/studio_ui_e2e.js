// End-to-end check of the Test Studio tab in the QA dashboard UI (not K1 itself).
// UI_URL defaults to the test Vite server on 5174.
const { chromium } = require('playwright');
const path = require('path');
const OUT = path.join(__dirname, '..', '..', '.playwright-mcp', 'studio-ui');
require('fs').mkdirSync(OUT, { recursive: true });
const UI = process.env.UI_URL || 'http://localhost:5174';
(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  // sign in to the dashboard as admin (password from the repo .env, never printed)
  const envTxt = require('fs').readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
  const adminPw = (envTxt.match(/^AUTH_ADMIN_PASSWORD=(.*)$/m) || [])[1]?.trim();
  await page.goto(`${UI}/login`, { waitUntil: 'domcontentloaded' });
  await page.getByPlaceholder('Enter username').fill('admin');
  await page.locator('input[type=password]').fill(adminPw || '');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.waitForTimeout(3000);
  await page.goto(`${UI}/classic`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Test Studio' }).click();
  await page.getByText('1 · What to test').waitFor();
  await page.screenshot({ path: `${OUT}/1_empty.png`, fullPage: true });
  // pick features: open areas and tick a few
  for (const [area, feats] of [['Cameras', ['Camera list & status', 'Grid layout', 'Saved views']], ['Workspaces', ['New workspace dialog']],
                                ['Settings / admin (/k1admin)', ['Admin access by role', 'Users & roles list']], ['Events table', ['Filter by event status']]]) {
    await page.getByRole('button', { name: area, exact: true }).click();
    for (const f of feats) await page.locator('label').filter({ hasText: f }).first().locator('input').check();
  }
  await page.getByPlaceholder(/e.g. Check that filtering/).fill('Report which admin pages the Operator user can open, and how many cameras are online vs offline.');
  await page.screenshot({ path: `${OUT}/2_selected.png`, fullPage: true });
  const t0 = Date.now();
  await page.getByRole('button', { name: 'Plan the tests with AI' }).click();
  await page.getByRole('button', { name: 'Run on the environment' }).waitFor({ timeout: 300000 });
  console.log('plan ready in', Math.round((Date.now() - t0) / 1000), 's');
  await page.screenshot({ path: `${OUT}/3_plan.png`, fullPage: true });
  await page.getByRole('button', { name: 'Run on the environment' }).click();
  await page.getByText(/^3 · Results — run #/).waitFor({ timeout: 60000 });
  await page.waitForTimeout(15000);
  await page.screenshot({ path: `${OUT}/4_running.png`, fullPage: true });
  await page.getByText(/Rewrite report/).waitFor({ timeout: 1200000 });
  console.log('report ready in', Math.round((Date.now() - t0) / 1000), 's');
  await page.screenshot({ path: `${OUT}/5_report.png`, fullPage: true });
  const summary = await page.locator('text=tests passed').first().innerText().catch(() => '');
  console.log('summary', summary);
  console.log('ERRORS', errs.slice(0, 10));
  await browser.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
