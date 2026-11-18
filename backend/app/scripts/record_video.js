/**
 * record_video.js — K1 feature demo recorder for Handover tab
 *
 * Usage: node record_video.js '<json_args>'
 *
 * Args JSON:
 *   { url, user, password, out_dir, play_script, feature_name }
 *
 * play_script: JS function body (no imports, no browser launch).
 *   Available variables: page, showTitle, url, user, password
 *
 * Outputs JSON: { video_path, type } or { error }
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

async function run(args) {
  const { url, user, password, out_dir, play_script, feature_name = 'Feature Demo' } = args;

  fs.mkdirSync(out_dir, { recursive: true });

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  });

  let videoPath = null;

  try {
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1280, height: 720 },
      recordVideo: {
        dir: out_dir,
        size: { width: 1280, height: 720 },
      },
    });

    const page = await ctx.newPage();

    // ── Overlay helper: shows a purple banner for 3 s ──────────────────────
    async function showTitle(text, durationMs = 3000) {
      await page.evaluate(({ t, d }) => {
        let el = document.getElementById('__qa_step_banner');
        if (!el) {
          el = document.createElement('div');
          el.id = '__qa_step_banner';
          el.style.cssText = [
            'position:fixed', 'top:0', 'left:0', 'right:0',
            'background:rgba(79,70,229,0.92)', 'color:#fff',
            'font-family:"Segoe UI",system-ui,sans-serif',
            'font-size:17px', 'font-weight:600', 'padding:10px 24px',
            'z-index:2147483647', 'text-align:center',
            'letter-spacing:.02em', 'pointer-events:none',
          ].join(';');
          document.body.appendChild(el);
        }
        el.textContent = t;
        el.style.display = 'block';
        clearTimeout(el.__hide);
        el.__hide = setTimeout(() => { el.style.display = 'none'; }, d);
      }, { t: text, d: durationMs });
    }

    // ── Run the AI-generated play_script ───────────────────────────────────
    if (play_script) {
      let fn;
      try {
        fn = new Function(
          'page', 'showTitle', 'url', 'user', 'password',
          `return (async () => { ${play_script} })()`
        );
      } catch (syntaxErr) {
        const preview = play_script.slice(0, 200).replace(/\n/g, '\\n');
        throw new Error(`Playwright script syntax error: ${syntaxErr.message} | script starts: ${preview}`);
      }
      await fn(page, showTitle, url, user, password);
    } else {
      // Minimal fallback: login + screenshot
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await showTitle(`${feature_name} — Live Demo`, 5000);
      await page.waitForTimeout(5000);
    }

    await page.waitForTimeout(2000);
    await ctx.close(); // Flushes the video file

    const files = fs.readdirSync(out_dir).filter(f => f.endsWith('.webm'));
    if (files.length) videoPath = path.join(out_dir, files[0]);

  } finally {
    await browser.close();
  }

  return videoPath ? { video_path: videoPath, type: 'webm' } : { error: 'No video file produced' };
}

(async () => {
  try {
    const args = JSON.parse(process.argv[2] || '{}');
    if (!args.out_dir) args.out_dir = '/tmp/handover_video_' + Date.now();
    const result = await run(args);
    process.stdout.write(JSON.stringify(result));
  } catch (e) {
    process.stderr.write(`fatal: ${e.stack || e.message}\n`);
    process.stdout.write(JSON.stringify({ error: e.message }));
  }
})();
