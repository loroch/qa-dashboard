/**
 * capture_env.js — K1 environment screenshot capture for Handover tab
 *
 * Usage: node capture_env.js '<json_args>'
 * Args JSON: { url, user, password, hint, out_dir }
 *
 * Outputs a JSON array of { path, description } to stdout.
 * Never throws — returns [] on failure so the caller degrades gracefully.
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

async function capture(args) {
  const { url, user, password, hint = '', out_dir } = args;
  const shots = [];

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1280, height: 800 },
    });
    const page = await ctx.newPage();

    // Go to the app
    await page.goto(url, { timeout: 30000, waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);

    // Try to log in if a password field is visible
    const pwdSel = 'input[type="password"]';
    const hasPwd = await page.locator(pwdSel).count();
    if (hasPwd > 0) {
      // Fill username — try several common selectors
      for (const sel of [
        'input[type="text"]',
        'input[name="username"]',
        'input[name="user"]',
        'input[id*="user" i]',
        'input[placeholder*="user" i]',
        'input[placeholder*="login" i]',
      ]) {
        const el = page.locator(sel).first();
        if (await el.count() > 0) {
          await el.fill(user);
          break;
        }
      }
      await page.locator(pwdSel).first().fill(password);

      // Submit
      for (const sel of [
        'button[type="submit"]',
        'input[type="submit"]',
        'button:has-text("Login")',
        'button:has-text("Sign in")',
        'button:has-text("Log in")',
      ]) {
        const el = page.locator(sel).first();
        if (await el.count() > 0) {
          await el.click();
          break;
        }
      }
      // If no submit button, press Enter
      await page.keyboard.press('Enter');
      await page.waitForTimeout(4000);
    }

    // Screenshot 1: app after login
    const shot1 = path.join(out_dir, 'env_01_main.jpg');
    await page.screenshot({ path: shot1, type: 'jpeg', quality: 75, fullPage: false });
    shots.push({ path: shot1, description: 'Application main view after login' });

    // If hint given, try to find and click relevant nav item
    if (hint) {
      const words = hint.toLowerCase().split(/\s+/).slice(0, 3);
      for (const word of words) {
        const navEl = page.locator(`nav a:has-text("${word}"), [role="menuitem"]:has-text("${word}"), li:has-text("${word}")`).first();
        if (await navEl.count() > 0) {
          await navEl.click();
          await page.waitForTimeout(2000);
          break;
        }
      }
    }

    // Screenshot 2: after navigation
    const shot2 = path.join(out_dir, 'env_02_feature.jpg');
    await page.screenshot({ path: shot2, type: 'jpeg', quality: 75, fullPage: false });
    shots.push({ path: shot2, description: `Feature area: ${hint || 'main view'}` });

    // Scroll down and take one more
    await page.evaluate(() => window.scrollTo(0, 300));
    await page.waitForTimeout(1000);
    const shot3 = path.join(out_dir, 'env_03_detail.jpg');
    await page.screenshot({ path: shot3, type: 'jpeg', quality: 75, fullPage: false });
    shots.push({ path: shot3, description: 'Scrolled view — additional UI details' });

  } catch (err) {
    process.stderr.write(`capture_env error: ${err.message}\n`);
  } finally {
    await browser.close();
  }

  return shots;
}

(async () => {
  try {
    const args = JSON.parse(process.argv[2] || '{}');
    if (!args.out_dir) fs.mkdirSync(args.out_dir = '/tmp/handover_caps', { recursive: true });
    const result = await capture(args);
    process.stdout.write(JSON.stringify(result));
  } catch (e) {
    process.stderr.write(`fatal: ${e.message}\n`);
    process.stdout.write('[]');
  }
})();
