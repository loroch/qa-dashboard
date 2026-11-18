// Cleanup after write suites: unhandle every QA-AUTO event that the QA user still holds (writes enabled).
const { launch, BASE } = require('./k1lib');
(async () => {
  const { browser, page, log } = await launch({ allowWrites: true });
  await page.goto(`${BASE}/workspaces/6a33db1bf76622a724855f4e`);
  await page.locator('[data-testid^="event-row-"]').first().waitFor({ timeout: 45000 }); await page.waitForTimeout(3000);
  const rows = await page.$$eval('[data-testid^="event-row-"]', es => es.map(e => ({ id: e.getAttribute('data-testid').replace('event-row-', ''), t: e.innerText.replace(/\s+/g, ' ') })));
  const mine = rows.filter(r => r.t.includes('QA-AUTO'));
  console.log('QA-AUTO events on page 1:', mine.map(r => r.id + ' ' + r.t.slice(0, 90)));
  for (const r of mine) {
    await page.locator(`[data-testid="event-row-${r.id}"] td`).first().click();
    await page.locator('.event-details-modal').filter({ visible: true }).first().waitFor({ timeout: 40000 }); await page.waitForTimeout(3000);
    const un = page.locator('[data-testid=btn-unhandle-event]').filter({ visible: true });
    if (await un.count()) { await un.first().click(); await page.waitForTimeout(3000); console.log(r.id, 'unhandled'); }
    else console.log(r.id, 'not handled by us');
    await page.keyboard.press('Escape'); await page.waitForTimeout(1500);
  }
  console.log('writes', log.api.filter(a => /^PUT /.test(a)));
  await browser.close();
})().catch(e => { console.error('ERR', e.message.split('\n')[0]); process.exit(1); });
