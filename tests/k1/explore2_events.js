// Explore the EVENTS workspace read-only: toolbar, filters, search, paging, row menu,
// event details tabs, create wizard, navbar panels. Writes are blocked by k1lib.
const { launch, snap, inventory, save, BASE } = require('./k1lib');
const WS_EVENTS = process.env.K1_WS_EVENTS || '6a33db1bf76622a724855f4e';
const steps = [];
async function step(name, fn) {
  try { const r = await fn(); steps.push({ name, ok: true, r }); console.log('OK  ', name, r ? JSON.stringify(r).slice(0, 300) : ''); }
  catch (e) { steps.push({ name, ok: false, err: e.message.split('\n')[0] }); console.log('FAIL', name, e.message.split('\n')[0]); }
}
const esc = p => p.keyboard.press('Escape').then(() => p.waitForTimeout(500));
const texts = (p, sel) => p.$$eval(sel, es => es.filter(e => e.getBoundingClientRect().width > 0).map(e => e.innerText.trim().replace(/\s+/g, ' ')).filter(Boolean));

(async () => {
  const { browser, page, log } = await launch();
  await page.goto(`${BASE}/workspaces/${WS_EVENTS}`); await page.waitForTimeout(9000);
  await page.waitForSelector('[data-testid^=event-row-]', { timeout: 30000 });

  await step('columns', () => texts(page, 'thead th'));
  await step('views dropdown', async () => { await page.click('[data-testid=template-selector-dropdown]'); await page.waitForTimeout(1200); await snap(page, '20_views'); const t = await texts(page, '.p-dropdown-items li, [data-testid^=template-selector-option-], [data-testid=template-selector-empty]'); await esc(page); return t; });
  await step('filter bar toggle', async () => { await page.click('[data-testid=btn-toggle-filter-bar]'); await page.waitForTimeout(2000); await snap(page, '21_filterbar'); return texts(page, '[data-testid=visible-filters-row] button'); });
  await step('more filters', async () => { await page.click('[data-testid=filter-toggle-more]'); await page.waitForTimeout(1200); await snap(page, '22_morefilters'); const t = await texts(page, '[data-testid=more-filters-panel] label'); await esc(page); return t; });
  await step('first filter popup', async () => {
    const btns = await page.$$('[data-testid^=filter-toggle-]:not([data-testid=filter-toggle-more])');
    const out = [];
    for (const [i, b] of btns.entries()) {
      const tid = await b.getAttribute('data-testid');
      await b.click(); await page.waitForTimeout(1200); if (i < 6) await snap(page, `23_filter_${i}`);
      out.push({ tid, opts: (await texts(page, '[data-testid^=filter-popup-] label, [data-testid^=filter-popup-] .p-dropdown-label')).slice(0, 25) });
      await esc(page);
    }
    return out;
  });
  await step('column picker', async () => { await page.click('.icon-holder .pi-filter'); await page.waitForTimeout(1200); await snap(page, '24_columns'); const t = await texts(page, '.p-overlaypanel label, .p-multiselect-panel li, .cdk-overlay-pane label'); await esc(page); return t; });
  await step('date filter', async () => { await page.click('.events-date-filter'); await page.waitForTimeout(1200); await snap(page, '25_date'); const t = await texts(page, '.p-overlaypanel, .p-datepicker, .p-dropdown-items li'); await esc(page); return t.slice(0, 5); });
  await step('archive toggle', async () => { await page.click('img.archive-icon'); await page.waitForTimeout(4000); await snap(page, '26_archive'); const n = await texts(page, '.p-paginator, .events-page-amount'); await page.click('img.archive-icon'); await page.waitForTimeout(3000); return n; });
  await step('view toggles', async () => { const b = await page.$$('.view-toggle-btn'); const r = []; for (const [i, x] of b.entries()) { await x.click(); await page.waitForTimeout(2500); await snap(page, `27_view_${i}`); r.push(await x.getAttribute('class')); } if (b[0]) await b[0].click(); return r; });
  await step('search', async () => { await page.fill('input.search-input', '19259'); await page.keyboard.press('Enter'); await page.waitForTimeout(4000); await snap(page, '28_search'); const rows = await page.$$eval('[data-testid^=event-row-]', es => es.map(e => e.getAttribute('data-testid'))); await page.fill('input.search-input', ''); await page.keyboard.press('Enter'); await page.waitForTimeout(3000); return rows; });
  await step('page size', async () => { await page.click('.events-page-amount'); await page.waitForTimeout(1000); const t = await texts(page, '.p-dropdown-items li'); await esc(page); return t; });
  await step('paginator page 2', async () => { await page.click('.p-paginator-pages button:nth-child(2)'); await page.waitForTimeout(3500); const first = await page.$eval('[data-testid^=event-row-]', e => e.getAttribute('data-testid')); await page.click('.p-paginator-pages button:nth-child(1)'); await page.waitForTimeout(3000); return first; });

  // Row context menu
  await step('row context menu', async () => { await page.click('[data-testid^=event-row-] >> nth=0', { button: 'right' }); await page.waitForTimeout(1200); await snap(page, '30_ctxmenu'); const t = await page.$$eval('.p-contextmenu li, [data-automationid^=context-menu]', es => es.filter(e => e.getBoundingClientRect().width > 0).map(e => ({ t: e.innerText.trim(), icon: e.querySelector('.pi, img')?.className || e.querySelector('img')?.src, dis: e.className.includes('disabled') }))); await esc(page); return t; });

  // Event details
  await step('open details', async () => { await page.click('[data-testid^=event-row-] >> nth=0'); await page.waitForTimeout(5000); await snap(page, '31_details'); await inventory(page, '31_details', '.p-sidebar'); return texts(page, '.p-sidebar .p-sidebar-bottom button, .p-sidebar [data-testid^=btn-]'); });
  await step('details tabs', async () => {
    const tabs = await page.$$('.event-tabview .p-tabview-nav li');
    const out = [];
    for (const [i, t] of tabs.entries()) { const name = (await t.innerText()).trim(); await t.click(); await page.waitForTimeout(2500); await snap(page, `32_tab_${i}`); await inventory(page, `32_tab_${i}`, '.p-sidebar'); out.push(name); }
    return out;
  });
  await step('duplicate + menu', async () => { await page.click('p-button.duplicate-event'); await page.waitForTimeout(1200); await snap(page, '33_plusmenu'); const t = await texts(page, '.duplicate-event-menu li, .p-menu li'); await esc(page); return t; });
  await step('details header text', async () => (await texts(page, '.p-sidebar .p-sidebar-header, .p-sidebar header')).slice(0, 3));
  await step('close details', async () => { await esc(page); await page.waitForTimeout(1000); const c = await page.$('.p-sidebar .p-sidebar-close'); if (c) await c.click().catch(() => {}); await page.waitForTimeout(1500); });

  // Create wizard (cancel out)
  await step('create wizard', async () => {
    await page.click('[data-testid=btn-navbar-create-event]'); await page.waitForTimeout(4000); await snap(page, '40_wizard'); await inventory(page, '40_wizard');
    const tabs = await page.$$('.p-dialog .p-tabview-nav li, .p-sidebar .p-tabview-nav li');
    const out = [];
    for (const [i, t] of tabs.entries()) { const name = (await t.innerText()).trim(); await t.click().catch(() => {}); await page.waitForTimeout(2000); await snap(page, `41_wiz_${i}`); await inventory(page, `41_wiz_${i}`); out.push(name); }
    return out;
  });
  await step('wizard required check (save without data, blocked anyway)', async () => { const b = await page.$('[data-testid=btn-save-event]'); if (!b) return 'no save btn'; await b.click(); await page.waitForTimeout(2000); await snap(page, '42_wiz_validation'); return texts(page, '.p-error, .error, .invalid-feedback, small.p-invalid, .p-toast-message'); });
  await step('wizard close', async () => { const b = await page.$('[data-testid=btn-close-event]'); if (b) await b.click(); else await esc(page); await page.waitForTimeout(1500); await snap(page, '43_wiz_closed'); return texts(page, '.p-confirm-dialog, .p-dialog-footer button'); });
  await esc(page);

  // Navbar panels
  await step('version info', async () => { await page.click('[data-testid=btn-navbar-version-info]'); await page.waitForTimeout(1500); await snap(page, '50_version'); const t = await texts(page, '.app-version-container, .version-panel, .p-overlaypanel'); await esc(page); await page.click('[data-testid=btn-navbar-version-info]').catch(() => {}); return t; });
  await step('language menu', async () => { await page.click('[data-testid=navbar-language-trigger]'); await page.waitForTimeout(1000); await snap(page, '51_language'); const t = await texts(page, '[data-automationid^=navbar-language-option]'); await esc(page); return t; });
  await step('reports modal', async () => { await page.click('[data-testid=navbar-reports-link]'); await page.waitForTimeout(2500); await snap(page, '52_reports'); await inventory(page, '52_reports', '.p-dialog'); const t = await texts(page, '.p-dialog label, .p-dialog .p-dropdown-label, .p-dialog h1, .p-dialog h2, .p-dialog .p-dialog-title'); return t; });
  await step('reports type list', async () => { const d = await page.$('.p-dialog p-dropdown, .p-dialog .p-dropdown'); if (!d) return 'none'; await d.click(); await page.waitForTimeout(1000); await snap(page, '53_report_types'); const t = await texts(page, '.p-dropdown-items li'); await esc(page); await esc(page); return t; });
  await step('role dropdown', async () => { await page.click('[data-testid=navbar-role-dropdown]'); await page.waitForTimeout(800); const t = await texts(page, '.p-dropdown-items li'); await esc(page); return t; });

  save('29_steps_events.json', steps); save('29_log_events.json', log);
  console.log('BLOCKED', log.blocked.map(b => b.slice(0, 160)));
  console.log('ERRORS', [...new Set(log.errors)].slice(0, 20));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
