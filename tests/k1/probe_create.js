// Create ONE QA-AUTO event through the wizard (writes enabled by K1_ALLOW_WRITES=1). Approved by the user 2026-11-18.
const { launch, snap, BASE } = require('./k1lib');
(async () => {
  const { browser, page, log } = await launch();
  const stamp = new Date().toISOString().slice(5, 16).replace('T', ' ');
  const say = (...a) => console.log(...a);
  const closeOverlay = async () => { const h = page.locator('.p-sidebar-header').filter({ visible: true }).first(); const b = await h.boundingBox(); if (b) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(500); };
  await page.click('[data-testid=btn-navbar-create-event]');
  await page.locator('[data-testid=btn-save-event]').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(3000);
  // status
  await page.locator('p-dropdown').filter({ hasText: 'סטטוס אירוע' }).first().click(); await page.waitForTimeout(800);
  await page.locator('.p-dropdown-items li').filter({ hasText: 'בתהליך פתיחה' }).first().click(); await page.waitForTimeout(800);
  say('status set');
  // classification
  const picker = page.locator('[data-testid=event-type-picker]');
  await picker.locator('input.search-input').fill('תאונה קלה'); await page.waitForTimeout(2000);
  await picker.locator('.selectable-item').filter({ hasText: 'תאונה קלה / בינונית' }).first().click(); await page.waitForTimeout(2000);
  say('type:', (await picker.innerText()).replace(/\s+/g, ' ').slice(0, 120));
  // traffic disruption
  await page.getByText('ללא חסימה', { exact: true }).first().click(); await page.waitForTimeout(800);
  // descriptions
  const shortBox = page.getByRole('textbox', { name: 'תיאור קצר' }).first();
  say('short box', await shortBox.count(), await shortBox.isVisible().catch(() => false), await shortBox.isEditable().catch(() => false));
  await shortBox.click({ timeout: 10000 }).catch(e => say('short click fail', e.message.split('\n')[0]));
  await shortBox.fill(`QA-AUTO ${stamp}`, { timeout: 10000 }).catch(e => say('short fill fail', e.message.split('\n')[0]));
  await snap(page, 'C0_short');
  const longBox = page.getByRole('textbox', { name: 'תיאור', exact: true }).first();
  await longBox.click({ timeout: 10000 }).catch(e => say('long click fail', e.message.split('\n')[0]));
  await longBox.fill('QA-AUTO automated test — safe to ignore', { timeout: 10000 }).catch(e => say('long fill fail', e.message.split('\n')[0]));
  // location: right-click the wizard map → Pin
  const map = page.locator('.app-p-sidebar .esri-view-surface, .app-p-sidebar canvas').filter({ visible: true }).first();
  const mb = await map.boundingBox(); say('map box', mb && [Math.round(mb.x), Math.round(mb.y), Math.round(mb.width)]);
  if (!(await page.locator('[data-testid=btn-save-event]').filter({ visible: true }).count())) throw new Error('wizard closed');
  for (const [sel, v] of [['#lng', '34.857778'], ['#lat', '32.021930']]) {
    const f = page.locator(sel).first(); await f.click(); await f.fill(''); await f.type(v, { delay: 30 }); await f.press('Tab'); await page.waitForTimeout(1500);
  }
  say('lat/lng', await page.inputValue('#lat').catch(() => '?'), await page.inputValue('#lng').catch(() => '?'));
  // region + direction (required)
  const region = page.locator('[data-testid=region-picker]');
  say('region now', (await region.innerText()).trim());
  if ((await region.innerText()).includes('מרחב') && !(await region.innerText()).includes('מרחב מרכז')) {
    await region.click(); await page.waitForTimeout(800); await page.locator('.p-dropdown-items li').filter({ hasText: 'מרחב מרכז' }).first().click(); await page.waitForTimeout(800);
  }
  const dirs = page.locator('[data-testid=event-directions-picker]');
  await dirs.nth(1).click(); await page.waitForTimeout(800); await page.locator('.p-dropdown-items li').filter({ hasText: 'שני הכיוונים' }).first().click(); await page.waitForTimeout(800);
  await snap(page, 'C2_filled');
  // save
  await page.click('[data-testid=btn-save-event]'); await page.waitForTimeout(8000);
  await snap(page, 'C3_after_save');
  say('toasts', await page.$$eval('.p-toast-message', es => es.map(e => e.innerText.replace(/\s+/g, ' '))));
  say('wizard still open', await page.locator('[data-testid=btn-save-event]').filter({ visible: true }).count());
  say('writes', log.api.filter(a => /^(POST|PUT) /.test(a) && !/by-filters|keepAlive|client-logs|severity|ws\/notify|token/.test(a)).slice(-10));
  // find it
  await page.goto(`${BASE}/workspaces/6a33db1bf76622a724855f4e`); await page.waitForTimeout(8000);
  await page.fill('input.search-input', 'QA-AUTO'); await page.press('input.search-input', 'Enter'); await page.waitForTimeout(4000);
  say('QA-AUTO rows', await page.$$eval('[data-testid^="event-row-"]', es => es.map(e => e.getAttribute('data-testid'))));
  await snap(page, 'C4_search');
  await browser.close();
})().catch(e => { console.error('ERR', e.message.split('\n')[0]); process.exit(1); });
