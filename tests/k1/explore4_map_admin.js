// Map workspace, cameras workspace, settings/admin pages (read-only).
const { launch, snap, inventory, hoverTip, save, BASE } = require('./k1lib');
const WS_MAP = process.env.K1_WS_MAP || '6a33db22f76622a724855f81';
const WS_CAM = process.env.K1_WS_CAM || '6af0807ca506762b5acb3af4';
const steps = [];
async function step(name, fn) {
  try { const r = await fn(); steps.push({ name, ok: true, r }); console.log('OK  ', name, r ? JSON.stringify(r).slice(0, 400) : ''); }
  catch (e) { steps.push({ name, ok: false, err: e.message.split('\n')[0] }); console.log('FAIL', name, e.message.split('\n')[0]); }
}
const esc = p => p.keyboard.press('Escape').then(() => p.waitForTimeout(500));
const texts = (p, sel) => p.$$eval(sel, es => es.filter(e => e.getBoundingClientRect().width > 0).map(e => e.innerText.trim().replace(/\s+/g, ' ')).filter(Boolean));

(async () => {
  const { browser, page, log } = await launch();
  // MAP
  await page.goto(`${BASE}/workspaces/${WS_MAP}`); await page.waitForTimeout(12000);
  await step('map toasts', async () => { await snap(page, '90_map'); return texts(page, '.p-toast-message'); });
  await step('map tool buttons', async () => {
    const btns = await page.$$('.map-container button, app-map button, [class*=map] button');
    const out = [];
    for (const [i, b] of btns.entries()) {
      const box = await b.boundingBox(); if (!box || box.x < 1300 || box.y < 200 || box.y > 520) continue;
      const tip = await hoverTip(page, b);
      await b.click().catch(() => {}); await page.waitForTimeout(2000); await snap(page, `91_maptool_${i}`);
      out.push({ i, xy: [Math.round(box.x), Math.round(box.y)], tip, panel: (await texts(page, '.p-overlaypanel, .layers-panel, [class*=layer] label, [class*=panel] label')).slice(0, 40) });
      await b.click().catch(() => {}); await esc(page);
    }
    return out;
  });
  await step('map search', async () => { const s = await page.$('input[placeholder*="חפש"]'); if (!s) return 'none'; await s.fill('כביש 1'); await page.waitForTimeout(3000); await snap(page, '92_map_search'); const t = await texts(page, '.esri-search__suggestions-list li, .p-autocomplete-items li, [class*=search] li'); await s.fill(''); return t.slice(0, 10); });
  await step('map right-click', async () => { await page.mouse.click(800, 500, { button: 'right' }); await page.waitForTimeout(1500); await snap(page, '93_map_ctx'); const t = await texts(page, '.p-contextmenu li, .map-context-menu li, [class*=context] li'); await esc(page); return t; });
  await step('map legend / bottom panels', async () => { const r = []; for (const txt of ['מקרא חומרה', 'אין מיקום']) { const el = page.locator(`text=${txt}`).first(); if (await el.count()) { await el.click().catch(() => {}); await page.waitForTimeout(1500); await snap(page, `94_map_${txt.replace(/\s/g, '_')}`); r.push({ txt, panel: (await texts(page, '.p-overlaypanel, .legend, [class*=legend], [class*=no-location]')).slice(0, 20) }); await esc(page); } } return r; });
  await step('map inventory', async () => (await inventory(page, '95_map')).length);

  // CAMERAS
  await page.goto(`${BASE}/workspaces/${WS_CAM}`); await page.waitForTimeout(10000);
  await step('cameras list', async () => { await snap(page, '100_cams'); return texts(page, '[data-testid^=camera-item-]'); });
  await step('camera grid bar', async () => { const out = []; for (const tid of ['btn-grid-bar-grid-config', 'btn-grid-bar-saved-views']) { const b = await page.$(`[data-testid=${tid}]`); if (!b) { out.push({ tid, found: false }); continue; } await b.click(); await page.waitForTimeout(2000); await snap(page, `101_${tid}`); out.push({ tid, panel: (await texts(page, '.p-dialog, .p-sidebar, [role=dialog]')).slice(0, 3) }); await esc(page); } return out; });
  await step('camera item right-click', async () => { const c = await page.$('[data-testid^=camera-item-]'); if (!c) return 'none'; await c.click({ button: 'right' }); await page.waitForTimeout(1200); await snap(page, '102_cam_ctx'); const t = await texts(page, '.p-contextmenu li, [class*=context] li'); await esc(page); return t; });
  await step('camera info icon', async () => { const i = await page.$('.pi-info-circle'); if (!i) return 'none'; await i.click(); await page.waitForTimeout(1200); await snap(page, '103_cam_info'); const t = await texts(page, '.p-overlaypanel, .p-tooltip, [role=dialog]'); await esc(page); return t; });
  await step('cameras inventory', async () => (await inventory(page, '104_cams')).length);

  // SETTINGS / ADMIN
  await page.goto(`${BASE}/k1admin`); await page.waitForTimeout(6000);
  await step('admin home', async () => { await snap(page, '110_admin'); await inventory(page, '110_admin'); return { url: page.url(), menu: await texts(page, 'li.sidebar-item, .admin-menu a, nav a') }; });
  const links = await page.$$eval('a[href^="/k1admin"], a[routerlink], li.sidebar-item a', es => [...new Set(es.map(e => e.getAttribute('href')).filter(h => h && h.startsWith('/k1admin')))]);
  console.log('ADMIN LINKS', links);
  let i = 0;
  for (const href of links.slice(0, 25)) {
    await step(`admin ${href}`, async () => { await page.goto(`${BASE}${href}`); await page.waitForTimeout(5000); await snap(page, `111_admin_${i}`); await inventory(page, `111_admin_${i}`); i++; return { url: page.url(), heads: (await texts(page, 'h1, h2, h3, th, .p-tabview-nav li')).slice(0, 25) }; });
  }
  for (const href of ['/k1admin/system-permissions', '/k1admin/resource-permissions', '/k1admin/data-hub', '/k1admin/watermark', '/settings']) {
    if (links.includes(href)) continue;
    await step(`direct ${href}`, async () => { await page.goto(`${BASE}${href}`); await page.waitForTimeout(5000); await snap(page, `112_direct_${href.replace(/\W/g, '_')}`); return { url: page.url(), heads: (await texts(page, 'h1, h2, h3, th')).slice(0, 15) }; });
  }

  save('119_steps_map_admin.json', steps); save('119_log_map_admin.json', log);
  console.log('BLOCKED', log.blocked.map(b => b.slice(0, 200)));
  console.log('ERRORS', [...new Set(log.errors)].slice(0, 20));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
