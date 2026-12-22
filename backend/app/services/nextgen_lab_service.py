"""
NextGen Playwright Lab — run Playwright scripts against the NextGen environment from inside the hub.

A run is the user's script body wrapped in a fixed harness that gives it:
  page, context      a fresh Chromium page (HTTPS errors ignored — the lab env uses an internal CA)
  login(user?, pw?)  signs in through /sign-in with the hub's QA account
  open(route)        navigates and waits for the rendered page (never 'networkidle': SSE streams stay open)
  step(name, fn)     a named step: timed, screenshotted, recorded pass/fail (a failure throws)
  test(id, title, fn) one QA check grouping steps (Version Validation); CFG.allowWrites=false blocks API writes (418)
  expect.visible(selector) / expect.text(words) / expect.ok(cond, msg)
  log(...)           a line in the live console
  CFG                { url, user, routes }
Console errors and every failed (>=400) XHR/fetch are recorded for the whole run.

The harness prints one RESULT_JSON line at the end; the node process runs in a thread
(Windows' Proactor loop has trouble with asyncio subprocess pipes — same as the Validation Portal).
"""
import asyncio
import json
import logging
import os
import shutil
import subprocess
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from sqlalchemy import select

from app.database.db import NextGenLabRunORM, get_session_factory

logger = logging.getLogger(__name__)

LAB_DIR = Path(__file__).parent.parent.parent / "data" / "nextgen_lab"
RESULT_MARKER = "RESULT_JSON:"
DEFAULT_ROUTES = ["/overview", "/activity", "/users", "/roles", "/organizations", "/sessions", "/features",
                  "/password-policy", "/settings", "/video"]

HARNESS = r"""
const { chromium } = require('playwright');
const CFG = JSON.parse(process.env.LAB_CONFIG);
const out = { steps: [], tests: [], console: [], failedRequests: [], blockedWrites: [], apiCalls: [], pages: [], sessionEvents: [], passed: false, error: null,
              allowWrites: CFG.allowWrites !== false };
const log = (...a) => console.log('[lab]', ...a);
// POSTs that only read data (or sign in) — allowed even when writes are blocked.
const READ_POST = [/\/auth\//, /sign-in/, /refresh/, /search/i, /filter/i, /query/i, /\/count/, /\/list/, /preview/i,
  /telemetry/i, /client-logs/i];
(async () => {
  let browser;
  try { browser = await chromium.launch(CFG.channel ? { channel: CFG.channel } : {}); }
  catch (e) { log('bundled Chromium unavailable, using installed Chrome'); browser = await chromium.launch({ channel: 'chrome' }); }
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  let currentTest = null, currentStep = null;
  // evidence: every page the browser landed on (main frame only)
  let navCount = 0, stepCalls = [];
  page.on('framenavigated', f => { if (f !== page.mainFrame()) return; navCount++; const u = f.url().replace(CFG.url, '') || '/';
    if (out.pages.length < 80 && out.pages[out.pages.length - 1]?.url !== u) out.pages.push({ url: u, step: currentStep, test: currentTest && currentTest.id }); });
  const clip = (v, n) => { try { return (typeof v === 'string' ? v : JSON.stringify(v)).slice(0, n); } catch (_) { return ''; } };
  function recordCall(method, url, status, ms, body, resBody, blocked) {
    if (stepCalls.length < 40) stepCalls.push({ m: method, p: url.replace(CFG.url, ''), s: status, ms, blocked: !!blocked,
                                                req: body === undefined ? '' : clip(body, 400), res: clip(resBody, 700) });
    if (out.apiCalls.length >= 200) return;
    out.apiCalls.push({ m: method, p: url.replace(CFG.url, ''), s: status, ms, blocked: !!blocked, step: currentStep,
                        test: currentTest && currentTest.id, req: body === undefined ? '' : clip(body, 500), res: clip(resBody, 1200) });
  }
  page.on('console', m => { if (m.type() === 'error' && !/418|teapot/.test(m.text())) out.console.push(m.text().slice(0, 300)); });
  page.on('response', r => {
    const t = r.request().resourceType();
    if ((t === 'xhr' || t === 'fetch') && r.status() >= 400 && r.status() !== 418)
      out.failedRequests.push(`${r.status()} ${r.request().method()} ${r.url().replace(CFG.url, '')}`.slice(0, 250));
  });
  // K1-NG authenticates API calls with a short-lived Bearer token held in memory (the cookie only carries the
  // refresh token), so api() reuses the newest Authorization header the signed-in page itself sent.
  let bearer = null;
  page.on('request', q => { const a = q.headers()['authorization']; if (a && /^bearer /i.test(a) && q.url().includes('/api/')) bearer = a; });
  // who the QA account is: the sign-in answer carries userId / tenantId (GET /auth/me does not)
  const me = { userId: null, tenantId: null, email: CFG.user || null };
  page.on('response', r => { if (/\/auth\/sign-in$/.test(r.url().split('?')[0]) && r.status() < 300)
    r.json().then(b => { if (b && b.userId) { me.userId = b.userId; me.tenantId = b.tenantId || null; } }).catch(() => {}); });
  // Version Validation read-only runs: every API write is answered 418 instead of reaching the server.
  if (CFG.allowWrites === false) {
    await page.route('**/api/**', route => {
      const req = route.request(); const m = req.method(); const u = req.url();
      if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS' || READ_POST.some(rx => rx.test(u))) return route.continue();
      out.blockedWrites.push(`${m} ${u.replace(CFG.url, '')} ${(req.postData() || '').slice(0, 160)}`.slice(0, 300));
      return route.fulfill({ status: 418, contentType: 'application/json', body: '{"blockedByQaGuard":true}' });
    });
  }
  let shots = 0;
  async function snap() { const p = `${CFG.shotPrefix}_${++shots}.png`; await page.screenshot({ path: p }).catch(() => {}); return shots; }
  // A step that only called api() never touched the browser: a screenshot of the page would just show whatever
  // was left open (usually the page after sign-in). Picture the API calls themselves instead.
  const esc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  async function snapApi(name, calls, error) {
    const p = `${CFG.shotPrefix}_${++shots}.png`;
    const rows = calls.map(c => {
      const col = c.blocked ? '#f59e0b' : c.s >= 400 ? '#f87171' : '#4ade80';
      return `<div class="c"><div><b>${esc(c.m)}</b> ${esc(c.p)} <span style="color:${col}">&rarr; ${c.blocked ? '418 blocked (read-only run, never sent)' : c.s}</span> <i>${c.ms} ms</i></div>` +
        (c.req ? `<pre>request: ${esc(c.req)}</pre>` : '') + `<pre>response: ${esc(c.res)}</pre></div>`;
    }).join('');
    const html = `<html><body style="margin:0;background:#0b1220;color:#e2e8f0;font:13px Consolas,monospace;padding:18px">
      <div style="font:600 16px Segoe UI,sans-serif;margin-bottom:4px">${esc(name)}</div>
      <div style="color:#94a3b8;font-family:Segoe UI,sans-serif;margin-bottom:12px">API-only step: no browser action. The browser stayed on ${esc(page.url().replace(CFG.url, '') || '/')}. These are the calls the step made:</div>
      ${rows}${error ? `<div style="margin-top:12px;padding:8px;border:1px solid #f87171;color:#fca5a5">FAILED: ${esc(error)}</div>` : ''}
      <style>.c{border:1px solid #1e293b;border-radius:6px;padding:8px;margin-bottom:8px}pre{margin:4px 0 0;white-space:pre-wrap;word-break:break-all;color:#cbd5e1}i{color:#64748b}</style></body></html>`;
    let pg;
    try { pg = await context.newPage(); await pg.setViewportSize({ width: 1440, height: 900 }); await pg.setContent(html); await pg.screenshot({ path: p }); }
    catch (_) { await page.screenshot({ path: p }).catch(() => {}); }
    finally { if (pg) await pg.close().catch(() => {}); }
    return shots;
  }
  const apiOnly = (nav0, calls) => calls.length > 0 && navCount === nav0;
  async function step(name, fn) {
    const t0 = Date.now(); log('step:', name);
    const prevStep = currentStep; currentStep = name;
    const nav0 = navCount, prevCalls = stepCalls; stepCalls = [];
    const done = () => { const mine = stepCalls; stepCalls = prevCalls.concat(mine).slice(0, 40); return mine; };
    try {
      await fn();
      currentStep = prevStep;
      const calls = done(), api = apiOnly(nav0, calls);
      out.steps.push({ name, ok: true, ms: Date.now() - t0, kind: api ? 'api' : 'ui', calls: calls.length,
                       shot: api ? await snapApi(name, calls) : await snap(), url: page.url(), test: currentTest && currentTest.id });
      log(`  ok (${Date.now() - t0} ms)`);
    } catch (e) {
      currentStep = prevStep;
      const calls = done(), api = apiOnly(nav0, calls);
      let msg = String((e && e.message) || e).split('\n')[0].slice(0, 600);
      const detail = String((e && e.message) || e).slice(0, 2500);
      const k = kicked();
      if (k && k !== 'not-signed-in' && !/^SESSION/.test(msg)) msg = `SESSION ${k.toUpperCase()}: the QA account was signed out mid-step (another sign-in as the same account) - original error: ${msg}`.slice(0, 600);
      // what the page actually offered at the moment of failure — the "Explain failure" AI reads it
      let outline = '';
      try { outline = await page.locator('body').ariaSnapshot({ timeout: 5000 }); }
      catch (_) { outline = await page.locator('body').innerText({ timeout: 3000 }).catch(() => ''); }
      out.steps.push({ name, ok: false, ms: Date.now() - t0, error: msg, detail, outline: String(outline).slice(0, 12000),
                       kind: api ? 'api' : 'ui', calls: calls.length,
                       shot: api ? await snapApi(name, calls, msg) : await snap(), url: page.url(), title: await page.title().catch(() => ''),
                       test: currentTest && currentTest.id });
      log('  FAILED:', msg);
      throw e;
    }
  }
  // test(id, title, fn): one QA check — its own pass/fail, steps, failed API calls and blocked writes.
  async function test(id, title, fn) {
    const t0 = Date.now(); log('TEST', id, title);
    const rec = { id: String(id), title, ok: false, ms: 0, error: null };
    const s0 = out.steps.length, f0 = out.failedRequests.length, b0 = out.blockedWrites.length;
    currentTest = { id: rec.id, f0 };
    out.tests.push(rec);
    try { await fn(); rec.ok = true; }
    catch (e) {
      rec.error = String((e && e.message) || e).split('\n')[0].slice(0, 600);
      if (!out.steps.slice(s0).some(s => !s.ok))
        out.steps.push({ name: '(test body)', ok: false, ms: Date.now() - t0, error: rec.error, shot: await snap(), url: page.url(), test: rec.id });
      log('  TEST FAILED:', rec.error);
    }
    rec.ms = Date.now() - t0;
    rec.steps = out.steps.slice(s0).map((s, i) => s0 + i);
    rec.failedRequests = out.failedRequests.slice(f0);
    rec.blockedWrites = out.blockedWrites.slice(b0);
    currentTest = null;
  }
  process.on('unhandledRejection', e => { try { log('ignored unhandled promise rejection:', String((e && e.message) || e).slice(0, 200)); } catch (_) {} });
  // K1-NG keeps server-sent-event streams open (flags, users, camera status), so the network
  // never goes idle: wait for the rendered shell instead of 'networkidle'.
  const loginPathOf = () => CFG.loginPath || '/sign-in';
  // on the sign-in page: why. 'revoked' / 'idle-timeout'… = the app ended the session; 'not-signed-in' = never signed in
  const kicked = () => { const u = String(page.url()); if (!u.includes(loginPathOf())) return null;
    const m = u.match(/sessionEndReason=([\w-]+)/); return m ? m[1] : 'not-signed-in'; };
  // k1-ng-dev enforces one session per user: another sign-in as the QA account (a person, the hub, another run)
  // revokes this one. Record it as evidence, sign in again and go on.
  async function recover(where) {
    const reason = kicked() || 'unauthorized';
    if (reason === 'not-signed-in') {       // the script skipped login(): sign in for it rather than fail on the sign-in page
      log(`not signed in at ${where} - signing in automatically (the script did not call login())`);
      out.autoLogin = (out.autoLogin || 0) + 1;
      bearer = null;
      await login();
      return;
    }
    out.sessionEvents.push({ at: new Date().toISOString(), step: currentStep, test: currentTest && currentTest.id, reason, where });
    log(`SESSION ${reason.toUpperCase()} at ${where} (another sign-in as the QA account) - signing in again`);
    if (out.sessionEvents.length > 3) throw new Error(`SESSION REVOKED repeatedly (${reason}): someone keeps signing in as the QA account - stop other uses of it and re-run`);
    bearer = null;
    await loginOnce(CFG.user, CFG.password);
  }
  async function open(route, ms = 30000) {
    await openOnce(route, ms);
    if (kicked() && !String(route).startsWith(loginPathOf())) { await recover(`open(${route})`); await openOnce(route, ms); }
  }
  async function openOnce(route, ms) {
    await page.goto(CFG.url + route, { waitUntil: 'domcontentloaded', timeout: ms });
    await page.locator('main, [role=main], router-outlet + *').first().waitFor({ state: 'attached', timeout: ms }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector('mat-progress-spinner, mat-spinner, .mat-mdc-progress-spinner, [aria-busy=true]'),
      null, { timeout: ms }).catch(() => {});
    await page.waitForTimeout(600);
  }
  async function login(user = CFG.user, password = CFG.password) {
    try { return await loginOnce(user, password); }
    catch (e) { log('login failed, retrying once:', String(e.message || e).slice(0, 120)); await page.waitForTimeout(5000); return await loginOnce(user, password); }
  }
  async function loginOnce(user, password) {
    if (!user || !password) throw new Error('No QA account configured in the settings');
    const loginPath = CFG.loginPath || '/sign-in';
    await page.goto(CFG.url + loginPath, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const pwd = page.locator('#password, input[type=password]').first();
    await pwd.waitFor({ state: 'visible', timeout: 60000 });   // classic K1 can take ~30 s to render the form
    await page.locator('#email, input[autocomplete=username], input[type=email], input[name=email], input[formcontrolname=email], ' +
                       'input[formcontrolname=username], input[name=username], input[type=text]').first().fill(user);
    await pwd.fill(password);
    // click and wait together: waiting after a bare click can resolve before the request starts
    await Promise.all([
      page.waitForURL(u => !String(u).includes(loginPath), { timeout: 45000 }).catch(() => {}),
      page.locator('button[type=submit], button:has-text("Sign In"), button:has-text("Log in"), button:has-text("Login")').first().click(),
    ]);
    await page.waitForTimeout(2500);
    // logged in = off the login route AND no visible password field (the app can sit on "/" before redirecting)
    if (String(page.url()).includes(loginPath) || await pwd.isVisible().catch(() => false))
      throw new Error('Login failed — still on the login page as ' + user);
  }
  async function api(method, path, body, headers = {}) {
    method = String(method || 'GET').toUpperCase();
    const url = /^https?:/.test(path) ? path : CFG.url + (String(path).startsWith('/api/') ? path : '/api/v1' + (String(path).startsWith('/') ? '' : '/') + path);
    if (!bearer) {   // make the app call its API once so its token is seen (open() signs in first if needed)
      await open('/overview').catch(e => log('api(): could not open /overview:', String(e.message || e).slice(0, 120)));
      for (let i = 0; i < 20 && !bearer; i++) await page.waitForTimeout(500);
      if (!bearer) throw new Error('api(): no Bearer token seen — call login() first');
    }
    if (CFG.allowWrites === false && !['GET', 'HEAD', 'OPTIONS'].includes(method) && !READ_POST.some(rx => rx.test(url))) {
      out.blockedWrites.push(`${method} ${url.replace(CFG.url, '')} ${JSON.stringify(body || '').slice(0, 160)}`.slice(0, 300));
      log('api(): write blocked (read-only run):', method, url.replace(CFG.url, ''));
      recordCall(method, url, 418, 0, body, 'blocked by the read-only guard — never sent', true);
      return { status: 418, ok: false, blocked: true, headers: {}, body: { blockedByQaGuard: true } };
    }
    const tc = Date.now();
    const send = () => page.request.fetch(url, { method, headers: { authorization: bearer, ...headers },
      ...(body !== undefined ? { data: body } : {}), failOnStatusCode: false, timeout: 30000 });
    let res = await send();
    if (res.status() === 401 && !/\/auth\//.test(url)) {
      recordCall(method, url, 401, Date.now() - tc, body, 'session no longer valid - signing in again and retrying once');
      await recover(`api(${method} ${url.replace(CFG.url, '')})`);
      if (!bearer) { await openOnce('/overview', 30000).catch(() => {}); for (let i = 0; i < 20 && !bearer; i++) await page.waitForTimeout(500); }
      res = await send();
    }
    const text = await res.text().catch(() => '');
    let parsed = text; try { parsed = JSON.parse(text); } catch (_) {}
    if (res.status() >= 400 && res.status() !== 418) out.failedRequests.push(`${res.status()} ${method} ${url.replace(CFG.url, '')}`.slice(0, 250));
    recordCall(method, url, res.status(), Date.now() - tc, body, parsed);
    log(`  api ${method} ${url.replace(CFG.url, '')} -> ${res.status()}`);
    return { status: res.status(), ok: res.ok(), headers: res.headers(), body: parsed };
  }
  // whoami(): {userId, tenantId, email} of the signed-in QA account, e.g. to place it in a test organisation
  // (POST /users/{userId}/organisations) and take it out again in Cleanup.
  async function whoami() {
    if (!me.userId && me.email) {
      const r = await api('GET', '/users?search=' + encodeURIComponent(me.email) + '&pageSize=20');
      const row = ((r.body && r.body.rows) || []).find(u => String(u.email).toLowerCase() === String(me.email).toLowerCase());
      if (row) me.userId = row.id;
    }
    if (!me.userId) throw new Error('SETUP: could not find the QA account\'s own user id');
    log('whoami: ' + me.userId);
    return { ...me };
  }
  const expect = {
    async visible(selector, ms = 15000) { await page.locator(selector).first().waitFor({ state: 'visible', timeout: ms }); },
    async hidden(selector, ms = 15000) { await page.locator(selector).first().waitFor({ state: 'hidden', timeout: ms }); },
    async text(words, ms = 15000) { await page.getByText(words, { exact: false }).first().waitFor({ state: 'visible', timeout: ms }); },
    async count(selector, min = 1) { const n = await page.locator(selector).count(); if (n < min) throw new Error(`expected at least ${min} × ${selector}, found ${n}`); return n; },
    ok(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); },
    noFailedRequests(pattern) {
      const from = currentTest ? currentTest.f0 : 0;
      const bad = out.failedRequests.slice(from).filter(r => !pattern || r.includes(pattern));
      if (bad.length) throw new Error('failed API calls: ' + bad.slice(0, 5).join(' | '));
    },
  };
  try {
    /*__USER_SCRIPT__*/
    out.passed = out.tests.length ? out.tests.every(t => t.ok) : (out.steps.length > 0 && out.steps.every(s => s.ok));
  } catch (e) {
    out.error = String((e && e.message) || e).split('\n')[0].slice(0, 1000);
  } finally {
    await browser.close().catch(() => {});
    console.log('RESULT_JSON:' + JSON.stringify(out));
  }
})().catch(e => { console.log('RESULT_JSON:' + JSON.stringify({ ...out, error: String(e.message || e) })); });
"""

TEMPLATES = {
    "smoke": {
        "name": "Smoke — sign in and open every main page",
        "script": """// Sign in, open every main page, record console errors and failed API calls.
await step('Sign in', () => login());
for (const route of CFG.routes) {
  try {
    await step(`Open ${route}`, async () => {
      await open(route);
      expect.ok(!page.url().includes('/sign-in'), 'bounced back to sign-in');
      const text = (await page.locator('body').innerText()).trim();
      expect.ok(text.length > 40, 'the page rendered (almost) nothing');
      expect.ok(!/something went wrong|unexpected error|not found/i.test(text), 'the page shows an error');
    });
  } catch (e) { /* the failed step is recorded; keep going */ }
}
""",
    },
    "login": {
        "name": "Sign-in only",
        "script": """await step('Sign in', () => login());
await step('Shell is shown', () => expect.visible('nav, mat-sidenav, [role=navigation]'));
""",
    },
    "blank": {
        "name": "Blank script",
        "script": """await step('Sign in', () => login());
await step('Open the video wall', async () => {
  await open('/video');
  await expect.visible('body');
});
""",
    },
}


def _node_path() -> str:
    root_modules = Path(__file__).parent.parent.parent.parent / "node_modules"
    parts = [str(root_modules)]
    if os.environ.get("NODE_PATH"):
        parts.append(os.environ["NODE_PATH"])
    return os.pathsep.join(parts)


def _iso(d):
    return d.isoformat() if d else None


class NextGenLabService:
    def __init__(self):
        self.live: dict[int, list[str]] = {}
        self._tasks: set = set()

    async def create_run(self, name: str, script: str, cfg: dict, issue_key: Optional[str] = None,
                         kind: str = "script", routes: Optional[list[str]] = None,
                         allow_writes: Optional[bool] = None, plan: Optional[dict] = None) -> dict:
        # allow_writes=False → the harness answers every API write with 418 (Version Validation read-only runs);
        # None keeps the Lab's normal behaviour (no guard). `plan` is accepted for parity with the classic lab.
        async with get_session_factory()() as session:
            row = NextGenLabRunORM(name=name[:200] or "Lab run", issue_key=(issue_key or "").upper() or None,
                                   kind=kind, env_url=cfg["env"]["url"], script=script, status="pending")
            session.add(row)
            await session.commit()
            run_id = row.id
        self.live[run_id] = []
        task = asyncio.create_task(self._execute(run_id, script, cfg, routes or DEFAULT_ROUTES, kind, allow_writes))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return await self.get_run(run_id)

    async def _set(self, run_id: int, **values) -> None:
        async with get_session_factory()() as session:
            row = await session.get(NextGenLabRunORM, run_id)
            for k, v in values.items():
                setattr(row, k, v)
            await session.commit()

    async def _execute(self, run_id: int, script: str, cfg: dict, routes: list[str], kind_of_run: str = "script",
                       allow_writes: Optional[bool] = None) -> None:
        LAB_DIR.mkdir(parents=True, exist_ok=True)
        js = LAB_DIR / f"run_{run_id}.js"
        js.write_text(HARNESS.replace("/*__USER_SCRIPT__*/", script), encoding="utf-8")
        lab_cfg = {"url": cfg["env"]["url"].rstrip("/"), "user": cfg["env"].get("user") or "",
                   "password": cfg["env"].get("password") or "", "routes": routes,
                   "loginPath": cfg["env"].get("login_path") or "/sign-in",
                   "shotPrefix": str(LAB_DIR / f"run_{run_id}"), "channel": os.environ.get("PW_CHANNEL") or None,
                   "allowWrites": allow_writes is not False}
        env = {**os.environ, "LAB_CONFIG": json.dumps(lab_cfg), "NODE_PATH": _node_path()}
        node = shutil.which("node") or "node"
        lines = self.live.setdefault(run_id, [])
        await self._set(run_id, status="running")

        def _blocking() -> int:
            proc = subprocess.Popen([node, str(js)], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            try:
                for raw in iter(proc.stdout.readline, b""):
                    lines.append(raw.decode("utf-8", "ignore").rstrip())
                return proc.wait(timeout=900)
            except subprocess.TimeoutExpired:
                proc.kill()
                lines.append("[lab] killed after 15 minutes")
                return -1

        try:
            code = await asyncio.to_thread(_blocking)
            text = "\n".join(lines)
            result = None
            idx = text.rfind(RESULT_MARKER)
            if idx >= 0:
                try:
                    result, _ = json.JSONDecoder().raw_decode(text[idx + len(RESULT_MARKER):])
                except ValueError:
                    result = None
            log = "\n".join(l for l in lines if not l.startswith(RESULT_MARKER))
            if result is None:
                status = "error"
                result = {"error": f"The script reported no result (exit code {code})", "steps": []}
            else:
                status = "passed" if result.get("passed") else "failed"
            await self._set(run_id, status=status, log_output=log[-200_000:], result_json=json.dumps(result),
                            finished_at=datetime.now(timezone.utc))
            if status != "passed" and kind_of_run not in ("bugval", "vval"):   # validation runs report in their own tab
                from app.services.nextgen_hub_service import get_nextgen_hub_service
                run = await self.get_run(run_id)
                failed = next((s for s in result.get("steps", []) if not s.get("ok")), None)
                await get_nextgen_hub_service().notify(
                    "warning", "lab", f"Lab run #{run_id} {status}: {run['name']}",
                    (failed or {}).get("error") or result.get("error") or "", run.get("issue_key") or "")
        except Exception as exc:
            logger.error("Lab run %s crashed: %s", run_id, exc, exc_info=True)
            await self._set(run_id, status="error", log_output="\n".join(lines)[-200_000:],
                            result_json=json.dumps({"error": str(exc), "steps": []}),
                            finished_at=datetime.now(timezone.utc))
        finally:
            self.live.pop(run_id, None)

    async def mark_interrupted(self) -> None:
        """A restart kills the node processes; their rows would otherwise stay 'running' forever."""
        async with get_session_factory()() as session:
            rows = (await session.execute(select(NextGenLabRunORM).where(
                NextGenLabRunORM.status.in_(("pending", "running"))))).scalars().all()
            for r in rows:
                r.status = "error"
                r.result_json = json.dumps({"error": "Interrupted by a server restart", "steps": []})
            await session.commit()

    async def get_run(self, run_id: int) -> Optional[dict]:
        async with get_session_factory()() as session:
            r = await session.get(NextGenLabRunORM, run_id)
        if not r:
            return None
        live = self.live.get(run_id)
        return {"id": r.id, "name": r.name, "issue_key": r.issue_key, "kind": r.kind, "env_url": r.env_url,
                "script": r.script, "status": r.status,
                "log": "\n".join(live) if live is not None else (r.log_output or ""),
                "result": json.loads(r.result_json) if r.result_json else None,
                "created_at": _iso(r.created_at), "finished_at": _iso(r.finished_at)}

    async def save_explanation(self, run_id: int, explanation: dict) -> None:
        async with get_session_factory()() as session:
            r = await session.get(NextGenLabRunORM, run_id)
            res = json.loads(r.result_json) if r.result_json else {}
            res["explanation"] = explanation
            r.result_json = json.dumps(res)
            await session.commit()

    async def save_result_field(self, run_id: int, field: str, value) -> None:
        async with get_session_factory()() as session:
            r = await session.get(NextGenLabRunORM, run_id)
            res = json.loads(r.result_json) if r.result_json else {}
            res[field] = value
            r.result_json = json.dumps(res)
            await session.commit()

    async def list_runs(self, limit: int = 50, exclude_kind: Optional[tuple] = ("bugval", "vval")) -> list[dict]:
        async with get_session_factory()() as session:
            q = select(NextGenLabRunORM)
            if exclude_kind:
                q = q.where(NextGenLabRunORM.kind.notin_(tuple(exclude_kind)))
            rows = (await session.execute(q.order_by(NextGenLabRunORM.id.desc()).limit(limit))).scalars().all()
        out = []
        for r in rows:
            res = json.loads(r.result_json) if r.result_json else {}
            steps = res.get("steps") or []
            out.append({"id": r.id, "name": r.name, "issue_key": r.issue_key, "kind": r.kind, "status": r.status,
                        "steps": len(steps), "failed_steps": sum(1 for s in steps if not s.get("ok")),
                        "created_at": _iso(r.created_at), "finished_at": _iso(r.finished_at)})
        return out

    @staticmethod
    def screenshot_path(run_id: int, n: int) -> Path:
        return LAB_DIR / f"run_{run_id}_{int(n)}.png"


_service: Optional[NextGenLabService] = None


def get_nextgen_lab_service() -> NextGenLabService:
    global _service
    if _service is None:
        _service = NextGenLabService()
    return _service
