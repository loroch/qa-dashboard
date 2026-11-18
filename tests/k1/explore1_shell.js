// Explore the app shell: navbar + sidebar tooltips, then each workspace.
const { launch, snap, inventory, hoverTip, save } = require('./k1lib');
(async () => {
  const { browser, page, log } = await launch();
  await snap(page, '10_dashboard'); await inventory(page, '10_dashboard');
  const tips = [];
  const els = await page.$$('[data-testid^=sidebar-], [data-testid^=btn-navbar], header button, header a, header i.pi, header img');
  for (const el of els) {
    const box = await el.boundingBox(); if (!box) continue;
    tips.push({ testid: await el.getAttribute('data-testid'), text: (await el.innerText().catch(() => '')).trim().slice(0, 40), xy: [Math.round(box.x), Math.round(box.y)], tip: await hoverTip(page, el) });
  }
  save('11_tooltips.json', tips);
  const wsLinks = await page.$$eval('[data-testid^=sidebar-workspace-]', es => es.map(e => e.getAttribute('data-testid')));
  console.log('WORKSPACES', wsLinks);
  let i = 0;
  for (const tid of wsLinks) {
    await page.click(`[data-testid="${tid}"]`).catch(e => console.log('click fail', tid, e.message));
    await page.waitForTimeout(10000);
    console.log(tid, '->', page.url());
    await snap(page, `12_ws_${i}`); await inventory(page, `12_ws_${i}`); i++;
  }
  save('19_log_shell.json', log);
  console.log('TIPS', JSON.stringify(tips.filter(t => t.tip.length || t.testid)));
  console.log('BLOCKED', log.blocked); console.log('ERRORS', log.errors.slice(0, 15));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
