// Debug: what opens when a row is clicked, and what the create wizard DOM looks like.
const { launch, snap, save, BASE } = require('./k1lib');
(async () => {
  const { browser, page, log } = await launch();
  await page.goto(`${BASE}/workspaces/6a33db1bf76622a724855f4e`); await page.waitForTimeout(10000);
  const rows = await page.$$('[data-testid^=event-row-]'); console.log('rows', rows.length);
  const r = rows[4];
  const cells = await r.$$('td'); console.log('cells', cells.length);
  await cells[0].click(); await page.waitForTimeout(8000); await snap(page, 'D1_after_row_click');
  const overlay = () => page.evaluate(() => [...document.querySelectorAll('body *')].filter(e => { const c = (e.className && e.className.baseVal === undefined) ? e.className : ''; return /sidebar|details|modal|dialog|drawer|wizard|tabview-nav/.test(c) && e.getBoundingClientRect().width > 100; }).slice(0, 40).map(e => `${e.tagName.toLowerCase()}.${String(e.className).split(' ').slice(0, 4).join('.')} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`));
  console.log('AFTER ROW', JSON.stringify(await overlay(), null, 0));
  console.log('API after click', log.api.slice(-12));
  save('D1_row.html', await page.content());
  await page.keyboard.press('Escape'); await page.waitForTimeout(1500);
  await page.click('[data-testid=btn-navbar-create-event]'); await page.waitForTimeout(7000); await snap(page, 'D2_wizard');
  console.log('WIZARD', JSON.stringify(await overlay(), null, 0));
  const ctrls = await page.$$eval('[formcontrolname], [data-testid], p-dropdown, input, textarea, button', es => es.filter(e => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().x > 990).map(e => `${e.tagName.toLowerCase()} tid=${e.getAttribute('data-testid') || ''} fc=${e.getAttribute('formcontrolname') || ''} id=${e.id} txt=${(e.innerText || e.placeholder || '').trim().slice(0, 30)}`));
  console.log('WIZ CTRLS', JSON.stringify(ctrls.slice(0, 80), null, 0));
  save('D2_wizard.html', await page.content());
  console.log('BLOCKED', log.blocked);
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
