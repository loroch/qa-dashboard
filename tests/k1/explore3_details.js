// Event details panel, create wizard tabs, navbar panels (read-only).
const { launch, snap, inventory, save, BASE } = require('./k1lib');
const WS_EVENTS = process.env.K1_WS_EVENTS || '6a33db1bf76622a724855f4e';
const steps = [];
async function step(name, fn) {
  try { const r = await fn(); steps.push({ name, ok: true, r }); console.log('OK  ', name, r ? JSON.stringify(r).slice(0, 400) : ''); }
  catch (e) { steps.push({ name, ok: false, err: e.message.split('\n')[0] }); console.log('FAIL', name, e.message.split('\n')[0]); }
}
const esc = p => p.keyboard.press('Escape').then(() => p.waitForTimeout(500));
const texts = (p, sel) => p.$$eval(sel, es => es.filter(e => e.getBoundingClientRect().width > 0).map(e => e.innerText.trim().replace(/\s+/g, ' ')).filter(Boolean));
const EVENT = process.env.K1_EVENT || '19259';

(async () => {
  const { browser, page, log } = await launch();
  await page.goto(`${BASE}/workspaces/${WS_EVENTS}`); await page.waitForTimeout(8000);
  await page.waitForSelector('[data-testid^=event-row-]', { timeout: 30000 });

  await step('open details', async () => {
    await page.click(`[data-testid=event-row-${EVENT}] td >> nth=0`);
    await page.waitForSelector('.event-details-modal', { timeout: 20000 });
    await page.waitForTimeout(5000); await snap(page, '60_details');
    await inventory(page, '60_details', '.p-sidebar');
    return { buttons: await texts(page, '.event-details-modal .app-p-sidebar-footer button, .event-details-modal .p-sidebar-header button'), header: (await texts(page, '.p-sidebar .p-sidebar-header, .p-sidebar .event-header, .p-sidebar h2, .p-sidebar h3')).slice(0, 5) };
  });
  await step('details tabs', async () => {
    const tabs = await page.$$('.event-details-modal a.p-tabview-nav-link');
    const out = [];
    for (const [i, t] of tabs.entries()) {
      const name = (await t.innerText()).trim(); await t.click().catch(() => {}); await page.waitForTimeout(3000);
      await snap(page, `61_tab_${i}`); await inventory(page, `61_tab_${i}`, '.p-sidebar');
      out.push({ name, labels: (await texts(page, '.p-sidebar .p-tabview-panel:not([hidden]) label, .p-sidebar .p-tabview-panel:not([hidden]) .label, .p-sidebar .p-tabview-panel:not([hidden]) th')).slice(0, 30) });
    }
    return out;
  });
  await step('plus / duplicate menu', async () => { const b = await page.$('.p-sidebar .duplicate-event, .p-sidebar p-button.duplicate-event button'); if (!b) return 'not found'; await b.click(); await page.waitForTimeout(1200); await snap(page, '62_plus'); const t = await texts(page, '.p-menu li, .p-tieredmenu li, .duplicate-event-menu li'); await esc(page); return t; });
  await step('handle disabled state (no click)', async () => page.$$eval('[data-testid=btn-handle-event], [data-testid=btn-unhandle-event], [data-testid=btn-save-event]', es => es.map(e => ({ tid: e.getAttribute('data-testid'), dis: e.disabled || e.getAttribute('disabled') !== null }))));
  await step('close details', async () => { await esc(page); await page.waitForTimeout(1500); return page.$$eval('.p-sidebar', es => es.filter(e => e.getBoundingClientRect().width > 0).length); });

  // Create wizard — walk tabs and sections, then close
  await step('wizard open', async () => { await page.click('[data-testid=btn-navbar-create-event]'); await page.waitForTimeout(6000); await snap(page, '70_wizard'); return texts(page, '.p-tabview-nav li'); });
  await step('wizard status dropdown', async () => { const d = await page.$('p-dropdown[formcontrolname=NotifStatus], [formcontrolname=NotifStatus]'); if (!d) return 'none'; await d.click(); await page.waitForTimeout(1000); const t = await texts(page, '.p-dropdown-items li'); await snap(page, '71_wiz_status'); await esc(page); return t; });
  await step('wizard type picker', async () => { const d = await page.$('[data-testid=event-type-picker] input, [data-testid=event-type-picker]'); if (!d) return 'none'; await d.click(); await page.waitForTimeout(2000); await snap(page, '72_wiz_type'); const t = await texts(page, '.p-autocomplete-items li, .p-tree li, .p-listbox li, .cdk-overlay-pane li, .p-overlay li'); await esc(page); return t.slice(0, 30); });
  await step('wizard priority + severity', async () => { const r = {}; for (const tid of ['priority-picker', 'severity-picker']) { const d = await page.$(`[data-testid=${tid}] .p-dropdown, [data-testid=${tid}]`); if (!d) continue; await d.click(); await page.waitForTimeout(1000); r[tid] = await texts(page, '.p-dropdown-items li'); await esc(page); } return r; });
  await step('wizard reminder section', async () => { const h = page.locator('text=הגדר מתזכורת').first(); await h.click(); await page.waitForTimeout(1200); await snap(page, '73_wiz_reminder'); const t = await texts(page, '.p-dialog label, .reminder label, p-accordiontab label'); return t.slice(0, 20); });
  await step('wizard scroll properties', async () => { const p = await page.$('.p-tabview-panels'); if (p) { await p.evaluate(e => e.scrollTop = 99999); await page.waitForTimeout(1000); await snap(page, '74_wiz_props_bottom'); } return (await texts(page, '.p-tabview-panel:not([hidden]) label')).slice(0, 60); });
  await step('wizard tabs', async () => {
    const tabs = await page.$$('.app-p-sidebar a.p-tabview-nav-link');
    const out = [];
    for (const [i, t] of tabs.entries()) {
      const name = (await t.innerText()).trim(); if (!name) continue;
      await t.click().catch(() => {}); await page.waitForTimeout(2500); await snap(page, `75_wiz_tab_${i}`); await inventory(page, `75_wiz_tab_${i}`);
      out.push({ name, labels: (await texts(page, '.p-tabview-panel:not([hidden]) label, .p-tabview-panel:not([hidden]) button')).slice(0, 40) });
    }
    return out;
  });
  await step('wizard map right-click', async () => { const m = await page.$('.esri-view-surface, .esri-view, canvas'); if (!m) return 'no map'; const b = await m.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button: 'right' }); await page.waitForTimeout(1500); await snap(page, '76_wiz_map_ctx'); const t = await texts(page, '.p-contextmenu li, .esri-popup, .map-context-menu li'); await esc(page); return t; });
  await step('wizard save empty -> validation', async () => { await page.click('text=פרטי אירוע').catch(() => {}); await page.click('[data-testid=btn-save-event]').catch(() => page.click('button:has-text("שמור")')); await page.waitForTimeout(2500); await snap(page, '77_wiz_validation'); return texts(page, '.p-toast-message, .p-error, small.p-invalid, .error-message, .ng-invalid.ng-touched'); });
  await step('wizard close', async () => { await page.click('[data-testid=btn-close-event]').catch(() => page.click('button:has-text("סגור")')); await page.waitForTimeout(2000); await snap(page, '78_wiz_close'); const t = await texts(page, '.p-confirm-dialog, .p-dialog .p-dialog-content'); const yes = await page.$('.p-confirm-dialog-accept'); if (yes) await yes.click(); await page.waitForTimeout(1000); return t; });

  // Navbar panels
  await step('version info', async () => { await page.click('[data-testid=btn-navbar-version-info]'); await page.waitForTimeout(2000); await snap(page, '80_version'); return texts(page, '.app-version-container, [class*=version]'); });
  await esc(page); await page.mouse.click(800, 600);
  await step('reports modal', async () => { await page.click('[data-testid=navbar-reports-link]'); await page.waitForTimeout(3000); await snap(page, '81_reports'); await inventory(page, '81_reports'); return texts(page, '.p-dialog, [role=dialog]'); });
  await step('reports type list', async () => { const d = await page.$('[role=dialog] .p-dropdown, .p-dialog .p-dropdown'); if (!d) return 'none'; await d.click(); await page.waitForTimeout(1200); await snap(page, '82_report_types'); const t = await texts(page, '.p-dropdown-items li'); await esc(page); return t; });
  await esc(page); await esc(page);

  save('69_steps_details.json', steps); save('69_log_details.json', log);
  console.log('BLOCKED', log.blocked.map(b => b.slice(0, 200)));
  console.log('ERRORS', [...new Set(log.errors)].slice(0, 20));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
