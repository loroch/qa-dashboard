// Create-event wizard walk-through (read-only: Save is network-blocked by k1lib).
const { launch, snap, inventory, save, BASE } = require('./k1lib');
const steps = [];
async function step(name, fn) {
  try { const r = await fn(); steps.push({ name, ok: true, r }); console.log('OK  ', name, r ? JSON.stringify(r).slice(0, 500) : ''); }
  catch (e) { steps.push({ name, ok: false, err: e.message.split('\n')[0] }); console.log('FAIL', name, e.message.split('\n')[0]); }
}
// Escape closes the whole wizard side panel, so close overlays by clicking the wizard title instead.
const esc = p => p.click('text=אירוע חדש', { timeout: 3000 }).catch(() => {}).then(() => p.waitForTimeout(500));
const texts = (p, sel) => p.$$eval(sel, es => es.filter(e => e.getBoundingClientRect().width > 0).map(e => e.innerText.trim().replace(/\s+/g, ' ')).filter(Boolean));
const W = '.app-p-sidebar';

(async () => {
  const { browser, page, log } = await launch();
  await page.goto(`${BASE}/dashboard`); await page.waitForTimeout(5000);
  await page.click('[data-testid=btn-navbar-create-event]');
  await page.waitForSelector('[data-testid=btn-save-event]', { timeout: 20000 }); await page.waitForTimeout(4000);
  await snap(page, '120_wiz');

  await step('status dropdown', async () => { await page.click(`${W} p-dropdown:has-text("סטטוס אירוע")`); await page.waitForTimeout(1000); const t = await texts(page, '.p-dropdown-items li'); await snap(page, '121_wiz_status'); await esc(page); return t; });
  await step('type picker', async () => { await page.click('[data-testid=event-type-picker] input'); await page.waitForTimeout(2000); await snap(page, '122_wiz_type'); const t = await texts(page, '[data-testid=event-type-picker] li, .p-overlay li, .cdk-overlay-pane li, .type-option'); await esc(page); return t.slice(0, 40); });
  await step('type search "תאונה"', async () => { await page.fill('[data-testid=event-type-picker] input', 'תאונה'); await page.waitForTimeout(2000); await snap(page, '123_wiz_type_search'); const t = await texts(page, '[data-testid=event-type-picker] li, .p-overlay li, .cdk-overlay-pane li'); await page.fill('[data-testid=event-type-picker] input', ''); await esc(page); return t.slice(0, 20); });
  await step('priority options', async () => { await page.click('[data-testid=priority-picker] p-dropdown'); await page.waitForTimeout(800); const t = await texts(page, '.p-dropdown-items li'); await esc(page); return t; });
  await step('severity options', async () => { await page.click('[data-testid=severity-picker] p-dropdown'); await page.waitForTimeout(800); const t = await texts(page, '.p-dropdown-items li'); await esc(page); return t; });
  await step('direction options', async () => { const out = []; for (const d of await page.$$('[data-testid=event-directions-picker]')) { await d.click(); await page.waitForTimeout(800); out.push(await texts(page, '.p-dropdown-items li')); await esc(page); } return out; });
  await step('site type + region options', async () => { const out = {}; for (const [k, sel] of [['sitetype', '#sitetype'], ['region', '[data-testid=region-picker]']]) { await page.click(sel); await page.waitForTimeout(800); out[k] = await texts(page, '.p-dropdown-items li'); await esc(page); } return out; });
  await step('reminder', async () => { await page.click(`${W} :text("הגדר מתזכורת")`); await page.waitForTimeout(1000); await snap(page, '124_wiz_reminder'); return texts(page, `${W} label`); });
  await step('properties full scroll', async () => { const c = await page.$(`${W} .app-p-sidebar-content`); for (let y = 0; y < 4; y++) { await c.evaluate((e, y) => { const sc = e.querySelector('.p-tabview-panels') || e; sc.scrollTop = y * 700; }, y); await page.waitForTimeout(700); await snap(page, `125_wiz_props_${y}`); } return (await texts(page, `${W} label`)).length; });
  await step('tabs', async () => {
    const out = [];
    const tabs = await page.$$(`${W} a.p-tabview-nav-link`);
    for (const [i, t] of tabs.entries()) {
      const name = (await t.innerText()).trim(); await t.click(); await page.waitForTimeout(2500);
      await snap(page, `126_wiz_tab_${i}`); await inventory(page, `126_wiz_tab_${i}`, W);
      out.push({ name, labels: (await texts(page, `${W} .p-tabview-panel:not([hidden]) label, ${W} .p-tabview-panel:not([hidden]) button`)).slice(0, 40) });
    }
    return out;
  });
  await step('responder tab units', async () => { await page.click(`${W} a.p-tabview-nav-link:has-text("הקצאה")`); await page.waitForTimeout(2000); const dd = await page.$(`${W} .p-tabview-panel:not([hidden]) p-dropdown, ${W} .p-tabview-panel:not([hidden]) p-multiselect`); if (!dd) return texts(page, `${W} .p-tabview-panel:not([hidden])`); await dd.click(); await page.waitForTimeout(1000); const t = await texts(page, '.p-dropdown-items li, .p-multiselect-items li'); await snap(page, '127_wiz_units'); await esc(page); return t; });
  await step('map right-click in wizard', async () => { await page.click(`${W} a.p-tabview-nav-link:has-text("פרטי אירוע")`); await page.waitForTimeout(1500); await page.mouse.click(500, 450, { button: 'right' }); await page.waitForTimeout(1500); await snap(page, '128_wiz_map_ctx'); const t = await texts(page, '.p-contextmenu li, [class*=context-menu] li'); await esc(page); return t; });
  await step('save empty -> validation', async () => { await page.click('[data-testid=btn-save-event]'); await page.waitForTimeout(2500); await snap(page, '129_wiz_validation'); return { toasts: await texts(page, '.p-toast-message'), invalid: (await texts(page, `${W} .ng-invalid label, ${W} .p-error, ${W} small`)).slice(0, 20) }; });
  await step('close', async () => { await page.click('[data-testid=btn-close-event]'); await page.waitForTimeout(2000); await snap(page, '130_wiz_close'); const t = await texts(page, '.p-confirm-dialog, .p-dialog-content'); const acc = await page.$('.p-confirm-dialog-accept'); if (acc) await acc.click(); return t; });
  await step('reports modal', async () => { await page.click('[data-testid=navbar-reports-link]'); await page.waitForTimeout(3000); await snap(page, '131_reports'); await inventory(page, '131_reports'); return texts(page, '[role=dialog], .p-dialog, .report-menu, .p-menu'); });

  save('139_steps_wizard.json', steps); save('139_log_wizard.json', log);
  console.log('BLOCKED', log.blocked.map(b => b.slice(0, 200)));
  console.log('ERRORS', [...new Set(log.errors)].slice(0, 15));
  console.log('HTTP ERRORS', log.api.filter(a => / [45]\d\d /.test(a)));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
