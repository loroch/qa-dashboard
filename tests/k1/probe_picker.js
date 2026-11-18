// Probe the create-wizard classification picker and the new-workspace dialog (read-only; writes blocked).
const { launch, snap, save, BASE } = require('./k1lib');
(async () => {
  const { browser, page, log } = await launch();
  const aria = async () => page.locator('body').ariaSnapshot({ timeout: 8000 }).catch(() => '');
  await page.click('[data-testid=btn-navbar-create-event]');
  await page.locator('[data-testid=btn-save-event]').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(3000);
  const picker = page.locator('[data-testid=event-type-picker]');
  console.log('PICKER HTML', (await picker.evaluate(e => e.outerHTML)).slice(0, 2500));
  await picker.locator('input').first().click(); await page.waitForTimeout(1500); await snap(page, 'P1_picker_open');
  const a1 = await aria(); const i1 = a1.indexOf('סיווג'); console.log('ARIA after click', a1.slice(Math.max(0, i1 - 200), i1 + 2500));
  await picker.locator('input').first().pressSequentially('תאונה', { delay: 80 }); await page.waitForTimeout(2500); await snap(page, 'P2_picker_typed');
  const opts = await page.$$eval('[data-testid=event-type-picker] *, .p-overlay *, .cdk-overlay-pane *', es => [...new Set(es.filter(e => e.children.length === 0 && e.getBoundingClientRect().width > 0).map(e => `${e.tagName.toLowerCase()}.${String(e.className).split(' ').slice(0, 3).join('.')} :: ${(e.innerText || '').trim().slice(0, 60)}`).filter(s => !s.endsWith(':: ')))].slice(0, 60));
  console.log('OPTIONS AFTER TYPING', JSON.stringify(opts, null, 0));
  // try choosing the first visible option-like element
  const cand = page.locator('[data-testid=event-type-picker] li, [data-testid=event-type-picker] [role=option], [data-testid=event-type-picker] .option, .p-overlay li').filter({ visible: true }).first();
  if (await cand.count()) { console.log('CLICK', await cand.innerText()); await cand.click(); await page.waitForTimeout(2000); await snap(page, 'P3_picked'); console.log('PICKER AFTER', (await picker.innerText()).slice(0, 300)); }
  await page.keyboard.press('Escape'); await page.waitForTimeout(1500);
  // new workspace dialog
  await page.goto(`${BASE}/dashboard`); await page.waitForTimeout(4000);
  await page.getByRole('button', { name: /הוסף סביבת עבודה חדשה/ }).first().click(); await page.waitForTimeout(2500); await snap(page, 'P4_ws_dialog');
  const a2 = await aria(); const i2 = a2.indexOf('סביבת'); console.log('WS DIALOG ARIA', a2.slice(Math.max(0, i2 - 300), i2 + 2500));
  console.log('BLOCKED', log.blocked);
  await browser.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
