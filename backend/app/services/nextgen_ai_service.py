"""
NextGen QA Hub — AI and Slack connectors.

  briefing         Claude reads the hub snapshot and writes the QA status, risks and next steps
  alt_tests        a second opinion on testing: Grok (xAI) by default, Claude as fallback, proposes
                   manual and automation tests for a ticket or a domain that the existing suites miss
  lab_script       Claude drafts a Playwright Lab script that validates a ticket on the environment
  slack_feed       recent messages from the NextGen channels, with ticket keys and alert words flagged
  slack_summary    Claude compiles those channels (threads included) into decisions, action items
                   (QA ones flagged and notified), QA insights and open questions, each linked to its message
"""
import asyncio
import fnmatch
import json
import logging
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

import anthropic
import httpx

from app.config import get_settings
from app.services.env_validation_service import AI_MODEL
from app.services.nextgen_hub_service import KEY_RE, SNAPSHOT_KEY, env_up, get_nextgen_hub_service
from app.services.nextgen_lab_service import DEFAULT_ROUTES

logger = logging.getLogger(__name__)

SLACK_SUMMARY_KEY = "nextgen_slack_summary"
ALERT_RE = re.compile(r"\b(bug|broken|blocker|blocked|fails?|failing|failed|down|crash\w*|regression|urgent|"
                      r"hotfix|rollback|outage|error|deploy\w*|release\w*)\b", re.I)

TEST_SCHEMA = {
    "type": "object",
    "properties": {
        "analysis": {"type": "string"},
        "gaps": {"type": "array", "items": {"type": "string"}},
        "manual_tests": {"type": "array", "items": {
            "type": "object",
            "properties": {"title": {"type": "string"}, "priority": {"type": "string", "enum": ["P0", "P1", "P2"]},
                           "type": {"type": "string"}, "preconditions": {"type": "string"},
                           "steps": {"type": "array", "items": {"type": "string"}}, "expected": {"type": "string"}},
            "required": ["title", "priority", "type", "preconditions", "steps", "expected"], "additionalProperties": False}},
        "automation_tests": {"type": "array", "items": {
            "type": "object",
            "properties": {"title": {"type": "string"}, "priority": {"type": "string", "enum": ["P0", "P1", "P2"]},
                           "level": {"type": "string", "enum": ["unit", "contract", "api-e2e", "ui-e2e", "load", "chaos"]},
                           "where": {"type": "string"}, "sketch": {"type": "string"}},
            "required": ["title", "priority", "level", "where", "sketch"], "additionalProperties": False}},
    },
    "required": ["analysis", "gaps", "manual_tests", "automation_tests"],
    "additionalProperties": False,
}


async def _claude(prompt, schema: dict, max_tokens: int = 12000) -> dict:
    """prompt: a string, or a list of content blocks (text + images)."""
    s = get_settings()
    if not s.anthropic_api_key:
        raise ValueError("ANTHROPIC_API_KEY is not set")
    client = anthropic.AsyncAnthropic(api_key=s.anthropic_api_key)
    msg = await client.messages.create(model=AI_MODEL, max_tokens=max_tokens,
                                       output_config={"format": {"type": "json_schema", "schema": schema}},
                                       messages=[{"role": "user", "content": prompt}])
    if msg.stop_reason == "refusal":
        raise RuntimeError("The model declined this request")
    if msg.stop_reason == "max_tokens":
        raise RuntimeError("The answer was cut off (max_tokens)")
    return json.loads(next((b.text for b in msg.content if getattr(b, "type", "") == "text"), "{}"))


def _json_from_text(text: str) -> dict:
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    start, end = t.find("{"), t.rfind("}")
    return json.loads(t[start:end + 1] if start >= 0 else t)


async def _grok(cfg: dict, prompt: str, schema: dict, system: str = "You are a senior QA engineer giving an independent second opinion.",
                temperature: float = 0.4) -> dict:
    g = cfg["grok"]
    if not g.get("api_key"):
        raise ValueError("No xAI (Grok) API key in the hub settings")
    body = {
        "model": g.get("model") or "grok-4",
        "temperature": temperature,
        "messages": [
            {"role": "system", "content": system + " Answer with one JSON object only, matching this JSON schema: "
                                          + json.dumps(schema)},
            {"role": "user", "content": prompt},
        ],
        "response_format": {"type": "json_object"},
    }
    async with httpx.AsyncClient(timeout=240) as c:
        r = await c.post(f"{(g.get('base_url') or 'https://api.x.ai/v1').rstrip('/')}/chat/completions",
                         headers={"Authorization": f"Bearer {g['api_key']}"}, json=body)
    if r.status_code >= 400:
        raise RuntimeError(f"xAI returned {r.status_code}: {r.text[:300]}")
    content = r.json()["choices"][0]["message"]["content"]
    return _json_from_text(content)


_LAB_BODY_HELP = """a version of the same check for the dashboard's Playwright Lab, which runs it on the dev environment.
            It is the BODY of an async function (no imports, no browser launch) with: page, context, login() (signs in
            as the QA account; call it first), open(route) (navigate + wait for render; NEVER wait for 'networkidle'),
            step(name, async fn) (named, timed, screenshotted; throws on failure), expect.visible(selector),
            expect.text(words), expect.ok(cond, msg), log(...), CFG.url. For API checks call
            api(method, path, body?) after login() — e.g. await api('GET', '/users?limit=50') — it adds the signed-in
            Bearer token (a bare page.request gets 401) and returns {status, ok, headers, body}; path is under /api/v1. Read-only unless the test must create data — then name it 'QA-HUB <timestamp>' and delete it
            in a final step."""


class NextGenAIService:
    def __init__(self):
        self.hub = get_nextgen_hub_service()
        self._slack_users: dict[str, str] = {}

    # ------------------------------------------------------------------
    async def briefing(self) -> dict:
        snap = await self.hub.snapshot()
        if not snap:
            raise ValueError("No snapshot yet — refresh the hub first")
        ux = snap.get("ux") or {}
        compact = {
            "ux_spec": {"release": ux.get("release"), "acs": ux.get("ac_count"), "acs_named_in_tests": ux.get("acs_tested"),
                        "epics": [{"epic": e["epic"], "key": e["epic_key"], "title": e["title"], "jira": e.get("jira"),
                                   "stories": len(e["stories"]), "acs": e["acs"], "acs_tested": e["acs_tested"]}
                                  for e in ux.get("epics", [])]},
            "summary": snap["summary"], "env": {k: snap["env"].get(k) for k in ("url", "version", "healthy", "ready", "login")},
            "domains": snap["domains"], "releases": [r for r in snap["releases"] if r["total"] and r["version"] != "K1-NG-Backlog1.0"][:25],
            "top_epics": snap["epics"][:25], "tests": {k: snap["tests"].get(k) for k in ("ui", "api", "plan", "python")},
            "ci_jobs": snap["tests"].get("ci"), "rule_based_recommendations": snap["recommendations"],
            "open_bugs": [{k: r[k] for k in ("key", "summary", "status", "domain", "priority")}
                          for r in snap["issues"] if r["type"] == "Bug" and r["category"] != "done"][:80],
            "recent_merges": [{k: c[k] for k in ("date", "subject", "keys", "deployed")} for c in snap["recent_changes"][:60]],
        }
        prompt = f"""You are the QA lead for K1-NG, a public-safety command platform rebuilt from scratch, mostly by AI
agents (Claude/Codex) with human gates. Code and tests are written together by the agents, so the QA risk is
in what the agents did NOT think of, what is merged but not deployed or validated, and gaps between Jira and code.

Hub data (JSON): Jira project {snap['project']}, GitLab monorepo, dev environment {snap['env']['url']}:
{json.dumps(compact, default=str)[:90000]}

Write a QA status briefing for the QA manager: a one-line headline, a short status paragraph, the state of each
important domain, the top risks (with evidence from the data), and concrete next steps for manual testers and for
automation. Use the real numbers. Do not repeat the rule-based recommendations word for word — build on them."""
        schema = {
            "type": "object",
            "properties": {
                "headline": {"type": "string"}, "status": {"type": "string"},
                "domains": {"type": "array", "items": {"type": "object", "properties": {
                    "domain": {"type": "string"}, "state": {"type": "string"},
                    "risk": {"type": "string", "enum": ["high", "medium", "low"]}},
                    "required": ["domain", "state", "risk"], "additionalProperties": False}},
                "risks": {"type": "array", "items": {"type": "object", "properties": {
                    "title": {"type": "string"}, "evidence": {"type": "string"},
                    "severity": {"type": "string", "enum": ["high", "medium", "low"]}},
                    "required": ["title", "evidence", "severity"], "additionalProperties": False}},
                "manual_next_steps": {"type": "array", "items": {"type": "string"}},
                "automation_next_steps": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["headline", "status", "domains", "risks", "manual_next_steps", "automation_next_steps"],
            "additionalProperties": False,
        }
        data = await _claude(prompt, schema)
        data["generated_at"] = datetime.now(timezone.utc).isoformat()
        snap["briefing"] = data
        await self.hub._put_setting(SNAPSHOT_KEY, snap)
        return data

    # ------------------------------------------------------------------
    async def alt_tests(self, issue_key: Optional[str], domain: Optional[str], provider: str = "grok",
                        extra: str = "") -> dict:
        cfg = await self.hub.get_config(reveal=True)
        snap = await self.hub.snapshot() or {}
        subject, dom = "", domain
        if issue_key:
            d = await self.hub.issue_detail(issue_key)
            dom = dom or (d.get("row") or {}).get("domain")
            subject = (f"TICKET {d['key']} ({d['type']}, status {d['status']}): {d['summary']}\n"
                       f"Description:\n{d['description'][:6000]}\n"
                       f"Linked: {json.dumps(d['links'])[:1500]}\n"
                       f"Code changes: {json.dumps(d['changes'][:20])[:3000]}")
            ux = self.hub.ux_context(d["key"])
            if ux:
                subject += ("\n\nUX REFERENCE (the agreed UI/UX spec from the K1 prototype and Figma — acceptance "
                            "criteria and the states every surface must handle; test against these):\n" + ux[:12000])
        elif domain:
            bugs = [f"{r['key']} {r['summary']} [{r['status']}]" for r in snap.get("issues", [])
                    if r["domain"] == domain and r["type"] == "Bug"][:60]
            stories = [f"{r['key']} {r['summary']} [{r['status']}]" for r in snap.get("issues", [])
                       if r["domain"] == domain and r["type"] in ("Story", "Task") and r["code_state"] != "none"][:80]
            drow = next((x for x in snap.get("domains", []) if x["domain"] == domain), {})
            subject = (f"DOMAIN {domain}. Risk data: {json.dumps(drow)}\nDelivered stories/tasks:\n" + "\n".join(stories)
                       + "\nBugs found so far:\n" + "\n".join(bugs))
        else:
            raise ValueError("Give a ticket key or a domain")
        existing = (snap.get("test_titles") or {}).get(dom or "", [])[:300]
        prompt = f"""Product: K1-NG, a public-safety command platform (operators watch live/recorded video from VMS
systems such as Milestone XProtect, manage cameras, PTZ, bookmarks, tours, users/roles/permissions, multi-tenant
organisations; NestJS API + Angular web; PostgreSQL with row-level security). It was built mostly by AI agents
that wrote their own tests, so the tests tend to confirm the happy path the agent designed.

{subject}

Automated tests that ALREADY exist for this area (titles; ui = Playwright UI e2e, api = API e2e):
{chr(10).join(existing) if existing else '(none found)'}
{('Extra context from the QA manager: ' + extra) if extra else ''}

As an independent tester, find what is NOT covered: negative paths, permissions and tenant isolation, concurrency
(two operators), failure of external systems (VMS offline, slow network), data edge cases, localisation/RTL,
accessibility, performance under load, upgrade/migration, security. Give an analysis, the coverage gaps, 6-12
manual tests (exploratory/acceptance, real steps a tester can follow on the dev environment) and 6-12 automation
tests with the level (unit, contract, api-e2e, ui-e2e, load, chaos), where they belong in the repo
(platform/tools/e2e/ui/specs/<area>, platform/tools/e2e/api/suites, libs/<scope>/<layer>) and a short sketch.
Do not repeat tests that already exist."""
        used = provider
        if provider == "grok" and cfg["grok"].get("api_key"):
            data = await _grok(cfg, prompt, TEST_SCHEMA)
        else:
            used = "claude"
            data = await _claude(prompt, TEST_SCHEMA)
        data["provider"] = used
        data["subject"] = issue_key or domain
        data["existing_tests_considered"] = len(existing)
        return data

    # ------------------------------------------------------------------
    @staticmethod
    def _test_samples(repo, ref: str, level: str, where: str, title: str) -> tuple[list[str], str]:
        """The closest existing tests in the NextGen repo (same folder first, then the level's home), so generated code
        follows the repo's conventions. Returns (paths, text)."""
        from app.services.nextgen_hub_service import _git
        roots = {"ui-e2e": ["platform/tools/e2e/ui/specs", "platform/tools/e2e/ui"],
                 "api-e2e": ["platform/tools/e2e/api/suites"],
                 "load": ["platform/tools/e2e/api/suites"], "chaos": ["connectors/mock-vms/tests", "platform/tools/e2e/api/suites"],
                 "contract": ["connectors/mock-vms/tests", "platform/libs"], "unit": ["platform/libs", "platform/apps"]}
        helpers = {"ui-e2e": ["platform/tools/e2e/ui/README.md", "platform/tools/e2e/ui/lib/fixtures.mjs", "platform/tools/e2e/ui/lib/pages.mjs"],
                   "api-e2e": ["platform/tools/e2e/api/README.md", "platform/tools/e2e/api/lib/harness.mjs", "platform/tools/e2e/api/lib/http.mjs"],
                   "load": ["platform/tools/e2e/api/lib/http.mjs"], "chaos": ["connectors/mock-vms/app/chaos_hooks.py"]}
        test_re = re.compile(r"(\.(spec|test)\.(ts|mjs|js)$|/suites/[^/]+\.mjs$|/tests/test_[^/]+\.py$)")
        words = {w for w in re.findall(r"[a-z]{4,}", (title + " " + where).lower())}
        dirs = []
        w = (where or "").strip().strip("/")
        if "/" in w:
            dirs.append(w.rsplit("/", 1)[0])
        dirs += roots.get(level, ["platform"])
        picked: list[str] = []
        for dr in dirs:
            try:
                files = [f for f in _git(repo, "ls-tree", "-r", "--name-only", ref, dr, timeout=30).splitlines() if test_re.search(f)]
            except Exception:
                files = []
            if not files:
                continue
            files.sort(key=lambda f: -len(words & set(re.findall(r"[a-z]{4,}", f.lower()))))
            picked = files[:2]
            break
        text, used = "", []
        for f in picked + helpers.get(level, []):
            try:
                body = _git(repo, "show", f"{ref}:{f}", timeout=30)
            except Exception:
                continue
            cap = 7000 if f in picked else 3000
            text += f"\n===== {f} =====\n{body[:cap]}\n"
            used.append(f)
            if len(text) > 20000:
                break
        return used, text

    async def advisor_test_code(self, test: dict, issue_key: Optional[str] = None, domain: Optional[str] = None,
                                provider: str = "claude") -> dict:
        """Turn one Advisor automation-test suggestion into real code for the NextGen repo (following the closest
        existing tests), plus a Playwright Lab version when it can run against the dev environment."""
        cfg = await self.hub.get_config(reveal=True)
        repo = self.hub._repo_dir(cfg)
        ref = f"origin/{cfg['repo'].get('deploy_branch') or 'develop'}"
        level = test.get("level") or "ui-e2e"
        samples, sample_text = ([], "")
        if (repo / ".git").exists():
            samples, sample_text = await asyncio.to_thread(self._test_samples, repo, ref, level, test.get("where") or "",
                                                           test.get("title") or "")
        subject = ""
        if issue_key:
            d = await self.hub.issue_detail(issue_key)
            subject = f"TICKET {d['key']} ({d['type']}): {d['summary']}\n{(d.get('description') or '')[:4000]}"
            ux = self.hub.ux_context(d["key"])
            if ux:
                subject += "\nUX REFERENCE (agreed acceptance criteria):\n" + ux[:5000]
        elif domain:
            subject = f"DOMAIN {domain}"
        runnable = level in ("ui-e2e", "api-e2e")
        prompt = f"""Write the automated test below for the K1-NG monorepo (NestJS API + Angular web, PostgreSQL with
row-level security, multi-tenant; Playwright UI e2e in platform/tools/e2e/ui, API e2e suites in platform/tools/e2e/api;
unit tests next to the code; Python connector tests under connectors/*/tests).

{subject}

THE TEST TO WRITE
  title:    {test.get('title')}
  priority: {test.get('priority')}
  level:    {level}
  where:    {test.get('where')}
  sketch:   {test.get('sketch')}

EXISTING TESTS AND HELPERS IN THE REPO (branch {ref}) — copy their imports, fixtures, helpers, naming and structure;
use only helpers that really exist here, never invent an API:
{sample_text or '(the repo clone is not available — write idiomatic Playwright / Jest / k6 code and say so in notes)'}

Return:
  path      the file path in the repo (keep the suggested 'where' unless the samples show a different convention)
  language  ts | mjs | js | py
  code      the complete file, ready to commit: real assertions, test data named 'QA-HUB <timestamp>' and cleanup
  run       the command to run it locally (from the samples / README)
  notes     what it needs (accounts, flags, seeded data, a chaos proxy…) and anything you assumed
  lab_script {_LAB_BODY_HELP if runnable else 'empty string — this level cannot run in the Lab'}
{await self.api_block() if runnable else ''}"""
        schema = {"type": "object", "properties": {
            "path": {"type": "string"}, "language": {"type": "string"}, "code": {"type": "string"},
            "run": {"type": "string"}, "notes": {"type": "string"}, "lab_script": {"type": "string"}},
            "required": ["path", "language", "code", "run", "notes", "lab_script"], "additionalProperties": False}
        if provider == "grok" and cfg["grok"].get("api_key"):
            data = await _grok(cfg, prompt, schema, temperature=0.2,
                               system="You are a senior QA automation engineer on the K1-NG codebase.")
            for k in ("path", "language", "code", "run", "notes", "lab_script"):
                data.setdefault(k, "")
            if not str(data.get("code") or "").strip():
                raise RuntimeError("Grok returned no code")
            data["provider"] = "grok"
        else:
            data = await _claude(prompt, schema, max_tokens=16000)
            data["provider"] = "claude"
        if not runnable:
            data["lab_script"] = ""
        data["samples"] = samples
        data["title"] = test.get("title")
        data["level"] = level
        data["issue_key"] = issue_key
        return data

    # ------------------------------------------------------------------
    # Generated tests: an Advisor batch — generate the code of every automation test, and optionally run the Lab
    # versions on the dev environment. Batches are kept (last 30) for the "Generated tests" tab.
    _BATCH_KEY = "nextgen_advisor_batches"

    async def _batches(self) -> list:
        if getattr(self, "_batch_cache", None) is None:
            self._batch_cache = await self.hub._get_setting(self._BATCH_KEY) or []
            self._batch_lock = asyncio.Lock()
            for b in self._batch_cache:      # a restart interrupted these
                for it in b["items"]:
                    if it.get("state") in ("queued", "generating"):
                        it["state"] = "error"; it["error"] = "Interrupted by a server restart"
                    if it.get("run_state") == "queued":
                        it["run_state"] = None
        return self._batch_cache

    async def _save_batches(self):
        await self.hub._put_setting(self._BATCH_KEY, self._batch_cache[:30])

    async def _batch(self, bid: int) -> dict:
        b = next((x for x in await self._batches() if x["id"] == bid), None)
        if not b:
            raise ValueError(f"No generated-tests batch #{bid}")
        return b

    async def create_batch(self, tests: list, issue_key: Optional[str], domain: Optional[str], provider: str,
                           run: bool, allow_writes: bool, analysis: str = "") -> dict:
        if not tests:
            raise ValueError("No automation tests to generate")
        batches = await self._batches()
        bid = max([b["id"] for b in batches], default=0) + 1
        b = {"id": bid, "subject": issue_key or domain or "", "issue_key": issue_key, "domain": domain,
             "provider": provider, "run": run, "allow_writes": allow_writes, "analysis": analysis[:2000],
             "created_at": datetime.now(timezone.utc).isoformat(),
             "items": [{"i": i, "test": t, "state": "queued", "code": None, "error": None,
                        "run_id": None, "run_state": "queued" if run and t.get("level") in ("ui-e2e", "api-e2e") else None}
                       for i, t in enumerate(tests)]}
        batches.insert(0, b)
        await self._save_batches()
        task = asyncio.create_task(self._run_batch(bid, generate=True, run=run))
        self._bg = getattr(self, "_bg", set()); self._bg.add(task); task.add_done_callback(self._bg.discard)
        return b

    async def run_batch(self, bid: int, allow_writes: Optional[bool] = None, only: Optional[list] = None) -> dict:
        """Run (again) the Lab versions of a batch's generated tests."""
        b = await self._batch(bid)
        if allow_writes is not None:
            b["allow_writes"] = bool(allow_writes)
        n = 0
        for it in b["items"]:
            if (only is None or it["i"] in only) and (it.get("code") or {}).get("lab_script") and it.get("run_state") not in ("queued", "running"):
                it["run_state"] = "queued"; it["run_id"] = None; n += 1
        if not n:
            raise ValueError("Nothing to run: no generated test has a Lab version yet")
        b["run"] = True
        await self._save_batches()
        task = asyncio.create_task(self._run_batch(bid, generate=False, run=True))
        self._bg = getattr(self, "_bg", set()); self._bg.add(task); task.add_done_callback(self._bg.discard)
        return b

    async def _run_batch(self, bid: int, generate: bool, run: bool):
        from app.services.nextgen_lab_service import get_nextgen_lab_service
        b = await self._batch(bid)
        lab = get_nextgen_lab_service()
        sem_gen, sem_run = asyncio.Semaphore(3), asyncio.Semaphore(1)   # one Lab run at a time: one QA account

        async def one(it):
            if generate and it["state"] == "queued":
                async with sem_gen:
                    it["state"] = "generating"; await self._save_batches()
                    try:
                        it["code"] = await self.advisor_test_code(it["test"], b.get("issue_key"), b.get("domain"), b["provider"])
                        it["state"] = "done"
                    except Exception as exc:
                        it["state"] = "error"; it["error"] = str(exc)[:500]
                        if it.get("run_state") == "queued":
                            it["run_state"] = None
                    await self._save_batches()
            if run and it.get("run_state") == "queued":
                script = (it.get("code") or {}).get("lab_script")
                if not script:
                    it["run_state"] = None; await self._save_batches(); return
                async with sem_run:
                    try:
                        cfg = await self.hub.get_config(reveal=True)
                        r = await lab.create_run(f"Advisor #{bid} — {it['test'].get('title', '')[:120]}", script, cfg,
                                                 issue_key=b.get("issue_key"), kind="advisor",
                                                 allow_writes=None if b.get("allow_writes") else False)
                        it["run_id"] = r["id"]; it["run_state"] = "running"; await self._save_batches()
                        for _ in range(400):           # up to ~20 min per test
                            await asyncio.sleep(3)
                            rr = await lab.get_run(r["id"])
                            if rr and rr["status"] not in ("pending", "running"):
                                it["run_state"] = rr["status"]
                                break
                        else:
                            it["run_state"] = "error"
                    except Exception as exc:
                        it["run_state"] = "error"; it["error"] = (it.get("error") or "") + f" Run: {str(exc)[:300]}"
                    await self._save_batches()

        await asyncio.gather(*(one(it) for it in b["items"]))
        b["finished_at"] = datetime.now(timezone.utc).isoformat()
        await self._save_batches()

    async def list_batches(self) -> list:
        out = []
        for b in await self._batches():
            its = b["items"]
            out.append({k: b[k] for k in ("id", "subject", "issue_key", "domain", "provider", "run", "created_at") if k in b}
                       | {"finished_at": b.get("finished_at"), "total": len(its),
                          "generated": sum(1 for i in its if i["state"] == "done"),
                          "gen_errors": sum(1 for i in its if i["state"] == "error"),
                          "pending": sum(1 for i in its if i["state"] in ("queued", "generating") or i.get("run_state") in ("queued", "running")),
                          "runnable": sum(1 for i in its if (i.get("code") or {}).get("lab_script")),
                          "passed": sum(1 for i in its if i.get("run_state") == "passed"),
                          "failed": sum(1 for i in its if i.get("run_state") in ("failed", "error"))})
        return out

    async def get_batch(self, bid: int) -> dict:
        return await self._batch(bid)

    async def delete_batch(self, bid: int) -> dict:
        batches = await self._batches()
        self._batch_cache = [b for b in batches if b["id"] != bid]
        await self._save_batches()
        return {"ok": True}

    # ------------------------------------------------------------------
    async def epic_lab_script(self, epic_key: str) -> dict:
        """Generate a combined Playwright script that validates all children of an Epic that have test changes."""
        snap = await self.hub.snapshot()
        if not snap:
            raise ValueError("No snapshot available — refresh the hub first")
        epic_key = epic_key.upper()
        epic = next((e for e in snap.get("epics", []) if e["key"] == epic_key), None)
        if not epic:
            raise ValueError(f"Epic {epic_key} not found in snapshot")
        children_with_tests = [
            i for i in snap.get("issues", [])
            if i.get("parent") == epic_key and i.get("test_files") and int(i.get("test_files") or 0) > 0
        ]
        if not children_with_tests:
            raise ValueError(f"No child tickets of {epic_key} have test file changes in their MRs")
        ticket_lines = "\n".join(
            f"  - {i['key']} ({i['type']}): {i['summary']} [status: {i['status']}, code: {i['code_state']}]"
            for i in children_with_tests[:20]
        )
        prompt = f"""Write the BODY of a Playwright script that validates the key acceptance criteria for
the following child tickets of Epic {epic_key}: {epic['summary']}.

CHILD TICKETS WITH TEST COVERAGE ({len(children_with_tests)} tickets):
{ticket_lines}

The body runs inside an async function. Available (do not import, do not launch browser):
  page, context            Playwright page/context, already open
  login()                  signs in with the QA account (call it first)
  open(route)              navigate to CFG.url + route and wait for render
  step(name, async fn)     named, timed, screenshotted step — throws on failure
  expect.visible(selector), expect.text(words), expect.ok(condition, message)
  api(method, path, body?) authenticated K1-NG API call after login(), path under /api/v1 (e.g. api('GET', '/users'))
                           → {{status, ok, headers, body}}; never use page.request directly (no token → 401)
  log(...)                 console line
  CFG.url                  environment base URL (no trailing slash); main routes: {', '.join(DEFAULT_ROUTES)}

{await self.api_block()}
Rules: Angular SPA — NEVER use 'networkidle'; use open(route) then wait for the specific element.
Group steps by ticket (comment the ticket key above each group). Prioritise tickets whose code is
merged but not yet validated (code_state != 'none', validation missing).
Keep it under 200 lines. Read-only checks unless a ticket is about creating data."""
        schema = {"type": "object", "properties": {
            "script": {"type": "string"},
            "explanation": {"type": "string"},
            "tickets_covered": {"type": "array", "items": {"type": "string"}},
            "manual_checks": {"type": "array", "items": {"type": "string"}}},
            "required": ["script", "explanation", "tickets_covered", "manual_checks"],
            "additionalProperties": False}
        data = await _claude(prompt, schema, max_tokens=12000)
        data["issue_key"] = epic_key
        data["name"] = f"Epic {epic_key} — {epic['summary'][:70]}"
        data["tickets_count"] = len(children_with_tests)
        return data

    # ------------------------------------------------------------------
    async def api_catalog(self) -> str:
        """The real K1-NG API routes (METHOD /path, under /api/v1) from the repo's generated openapi.json on the deployed
        branch, so generated tests call routes that exist instead of guessing. Cached 30 min; '' when unavailable."""
        from app.services.nextgen_hub_service import _git
        hit = getattr(self, "_api_cat", None)
        if hit and (datetime.now(timezone.utc) - hit[0]).total_seconds() < 1800:
            return hit[1]
        text = ""
        try:
            cfg = await self.hub.get_config(reveal=True)
            repo = self.hub._repo_dir(cfg)
            ref = f"origin/{cfg['repo'].get('deploy_branch') or 'develop'}"
            raw = await asyncio.to_thread(_git, repo, "show", f"{ref}:platform/apps/api/openapi.json", timeout=60)
            paths = json.loads(raw).get("paths") or {}
            text = "\n".join(f"{m.upper()} {pth}" for pth, ops in paths.items() for m in ops
                             if m in ("get", "post", "put", "patch", "delete"))
        except Exception as exc:
            logger.warning("API catalog unavailable: %s", exc)
        self._api_cat = (datetime.now(timezone.utc), text)
        return text

    async def api_block(self) -> str:
        cat = await self.api_catalog()
        return (f"\nREAL API ROUTES of this build (from the repo's openapi.json; api() paths are relative to /api/v1). "
                f"Call ONLY these — never guess a path:\n{cat}\n") if cat else ""

    async def lab_script(self, issue_key: str, provider: str = "claude") -> dict:
        d = await self.hub.issue_detail(issue_key)
        ux = self.hub.ux_context(d["key"])
        ux_block = (f"\nUX REFERENCE — the agreed acceptance criteria and surface states (one step per AC you can check "
                    f"in the UI, named with its AC id):\n{ux[:10000]}\n") if ux else ""
        prompt = f"""Write the BODY of a Playwright script that validates this ticket on the K1-NG dev environment.

TICKET {d['key']} ({d['type']}): {d['summary']}
{d['description'][:6000]}
{ux_block}{await self.api_block()}
The body runs inside an async function. Available (do not import anything, do not launch a browser):
  page, context            Playwright page/context, already open
  login()                  signs in with the QA account (call it first)
  open(route)              navigate to CFG.url + route and wait until the page has rendered
  step(name, async fn)     a named, timed, screenshotted step — throws on failure, so wrap optional checks in try/catch
  expect.visible(selector), expect.text(words), expect.ok(condition, message)
  api(method, path, body?) authenticated K1-NG API call after login(), path under /api/v1 (e.g. api('GET', '/users'))
                           → {{status, ok, headers, body}}; never use page.request directly (no token → 401)
  log(...)                 console line
  CFG.url                  environment base URL (no trailing slash); main routes: {', '.join(DEFAULT_ROUTES)}

Rules: Angular SPA that keeps server-sent-event streams open, so NEVER wait for 'networkidle' (it never
happens) — navigate with open(route), then wait for the specific element you need; prefer getByRole/getByText/getByLabel over CSS;
one step per acceptance criterion; read-only checks unless the ticket is about creating something — then create
data named 'QA-HUB <timestamp>' and clean it up in a final step. Keep it under 120 lines."""
        schema = {"type": "object", "properties": {"script": {"type": "string"}, "explanation": {"type": "string"},
                                                   "manual_checks": {"type": "array", "items": {"type": "string"}}},
                  "required": ["script", "explanation", "manual_checks"], "additionalProperties": False}
        if provider == "grok":
            cfg = await self.hub.get_config(reveal=True)
            data = await _grok(cfg, prompt, schema, temperature=0.2,
                               system="You are a senior QA automation engineer who writes Playwright scripts for the K1-NG web app.")
            if not isinstance(data.get("script"), str) or not data["script"].strip():
                raise RuntimeError("Grok returned no script")
            data.setdefault("explanation", "")
            data.setdefault("manual_checks", [])
            data["model"] = cfg["grok"].get("model") or "grok-4"
        else:
            data = await _claude(prompt, schema, max_tokens=8000)
            data["model"] = "claude"
        data["provider"] = provider
        data["issue_key"] = d["key"]
        data["name"] = f"{d['key']} — {d['summary'][:80]}"
        return data

    # ------------------------------------------------------------------
    async def explain_failure(self, run_id: int, refresh: bool = False) -> dict:
        """Why a lab run failed: product bug, script problem, environment or test data — with the evidence,
        a corrected script when the script is at fault, and a bug draft when the product is."""
        from app.services.nextgen_lab_service import get_nextgen_lab_service
        lab = get_nextgen_lab_service()
        run = await lab.get_run(run_id)
        if not run:
            raise ValueError(f"No lab run #{run_id}")
        if run["status"] in ("pending", "running"):
            raise ValueError("The run is still in progress")
        res = run.get("result") or {}
        if res.get("explanation") and not refresh:
            return res["explanation"]
        if run["status"] == "passed":
            raise ValueError("This run passed — nothing to explain")

        steps = res.get("steps") or []
        failed = next((s for s in steps if not s.get("ok")), None)
        step_lines = "\n".join(f"  {'OK  ' if s.get('ok') else 'FAIL'} {s.get('name')} ({s.get('ms')} ms) {s.get('url', '')}"
                               for s in steps) or "  (no step completed)"
        ticket = ""
        if run.get("issue_key"):
            try:
                d = await self.hub.issue_detail(run["issue_key"])
                ticket = (f"\nTICKET {d['key']} ({d['type']}, {d.get('status', '')}): {d['summary']}\n"
                          f"{(d.get('description') or '')[:4000]}\n")
                ux = self.hub.ux_context(d["key"])
                if ux:
                    ticket += f"\nUX REFERENCE (agreed acceptance criteria):\n{ux[:5000]}\n"
                code = d.get("code_state") or (d.get("row") or {}).get("code_state")
                if code:
                    ticket += f"Code state of the ticket: {code} (is the change deployed on the environment?)\n"
                if (d.get("type") or "").lower() == "bug":
                    from app.services.nextgen_epic_qa_service import get_nextgen_epic_qa_service
                    rc = await get_nextgen_epic_qa_service().repro_context(d["key"])
                    fx = rc["fix"]
                    ticket += (f"\nFIX OF THIS BUG — state: {fx['state']} (build on the environment {(fx['deployed_sha'] or '?')[:9]}):\n"
                               + "\n".join(f"- {c['short']} {c['subject']} | merged: {c['on_deploy_branch']} | deployed: {c['deployed']}"
                                           for c in fx["commits"]) + "\n"
                               + "".join(f"[comment {c['n']}] {c['text'][:800]}\n" for c in rc["ticket"]["comments"][-5:])
                               + f"FIX DIFF (excerpt):\n{fx['diff'][:6000]}\n")
            except Exception as exc:  # the explanation is still useful without the ticket
                ticket = f"\n(ticket {run['issue_key']} could not be read: {exc})\n"

        log_tail = (run.get("log") or "")[-6000:]
        prompt_text = f"""A Playwright run against the K1-NG dev environment ({run.get('env_url')}) failed. Explain why to a QA engineer.

RUN #{run['id']} "{run['name']}" — status {run['status']}
{ticket}
STEPS:
{step_lines}

FAILED STEP: {(failed or {}).get('name', '(none — the script failed outside a step)')}
ERROR: {(failed or {}).get('detail') or (failed or {}).get('error') or res.get('error') or '(none)'}
PAGE AT FAILURE: {(failed or {}).get('url', '')}  title: {(failed or {}).get('title', '')}

ACCESSIBILITY OUTLINE OF THE PAGE AT FAILURE (what the user could actually see/click):
{((failed or {}).get('outline') or '(not captured)')[:10000]}

FAILED API CALLS (status method path):
{chr(10).join(sorted(set(res.get('failedRequests') or []))[:60]) or '(none)'}

API CALLS THE SCRIPT MADE VIA api() (step · method path → status · request · response), last 25:
{chr(10).join(f"[{c.get('step') or '-'}] {c.get('m')} {c.get('p')} -> {c.get('s')}{' (BLOCKED, never sent)' if c.get('blocked') else ''} · req {c.get('req') or '-'} · res {(c.get('res') or '')[:600]}" for c in (res.get('apiCalls') or [])[-25:]) or '(none recorded)'}

BROWSER CONSOLE ERRORS:
{chr(10).join(sorted(set(res.get('console') or []))[:40]) or '(none)'}

SCRIPT:
{run.get('script', '')[:12000]}

LOG (tail):
{log_tail}

Harness facts: login(), open(route) (waits for the rendered shell, never networkidle — the app keeps SSE streams
open), step(), expect.visible/text/ok with 15 s default timeouts; locator.waitFor timing out usually means the
element the script looked for is not on the page — compare the selector with the outline and screenshot.

Decide the most likely verdict:
- product_bug: the app misbehaves vs the ticket/UX spec (wrong data, 4xx/5xx from the API on a valid action, broken page)
- not_deployed: the feature the script checks is not on the environment yet (ticket code not deployed)
- script_issue: the app looks fine but the script used a wrong selector/route/text/timing or a wrong assumption
- environment: environment down/slow, auth/session, certificate, infrastructure
- test_data: missing or unexpected data or permissions for the QA account
- unclear: the evidence is not enough — say what to look at
Base every claim on the evidence above (quote the selector, the outline line, the API call). If the script is at fault,
return a corrected FULL script body in fixed_script (same harness API, keep the passing steps); otherwise fixed_script is "".
If it is a product bug, fill bug with a ready-to-file draft; otherwise leave its fields empty."""
        content: list = [{"type": "text", "text": prompt_text}]
        if failed and failed.get("shot"):
            p = lab.screenshot_path(run_id, failed["shot"])
            if p.exists():
                import base64
                content.insert(0, {"type": "image", "source": {"type": "base64", "media_type": "image/png",
                                                               "data": base64.b64encode(p.read_bytes()).decode()}})
                content.insert(1, {"type": "text", "text": "Screenshot of the page when the step failed."})

        schema = {
            "type": "object",
            "properties": {
                "verdict": {"type": "string", "enum": ["product_bug", "not_deployed", "script_issue", "environment",
                                                       "test_data", "unclear"]},
                "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
                "summary": {"type": "string"},
                "what_happened": {"type": "string"},
                "evidence": {"type": "array", "items": {"type": "string"}},
                "root_cause": {"type": "string"},
                "next_steps": {"type": "array", "items": {"type": "string"}},
                "fixed_script": {"type": "string"},
                "fix_explanation": {"type": "string"},
                "bug": {"type": "object", "properties": {
                    "title": {"type": "string"}, "steps": {"type": "array", "items": {"type": "string"}},
                    "expected": {"type": "string"}, "actual": {"type": "string"}, "severity": {"type": "string"}},
                    "required": ["title", "steps", "expected", "actual", "severity"], "additionalProperties": False},
            },
            "required": ["verdict", "confidence", "summary", "what_happened", "evidence", "root_cause", "next_steps",
                         "fixed_script", "fix_explanation", "bug"],
            "additionalProperties": False,
        }
        data = await _claude(content, schema, max_tokens=12000)
        data["failed_step"] = (failed or {}).get("name")
        data["generated_at"] = datetime.now(timezone.utc).isoformat()
        data["model"] = AI_MODEL
        await lab.save_explanation(run_id, data)
        return data

    # ------------------------------------------------------------------
    async def slack_feed(self, days: Optional[int] = None, threads: bool = False) -> dict:
        """Messages of every channel matching the configured names/patterns ("next-gen*").
        A private channel is visible only after the bot is invited, so channels that match but
        cannot be read, and missing scopes, are reported as setup hints rather than errors."""
        cfg = await self.hub.get_config(reveal=True)
        sl = cfg["slack"]
        # A user token (xoxp-) reads with that person's own access: every private channel they are in.
        # A bot token (xoxb-) sees private channels only after /invite.
        token = sl.get("user_token") or sl.get("token")
        as_user = bool(sl.get("user_token"))
        if not token:
            return {"configured": False, "channels": []}
        days = days or int(sl.get("days") or 3)
        patterns = [c.strip().lstrip("#").lower() for c in (sl.get("channels") or "").split(",") if c.strip()]
        headers = {"Authorization": f"Bearer {token}"}
        oldest = str((datetime.now(timezone.utc) - timedelta(days=days)).timestamp())
        hints = []
        async with httpx.AsyncClient(base_url="https://slack.com/api", headers=headers, timeout=30) as c:
            auth = (await c.post("/auth.test")).json()
            if not auth.get("ok"):
                raise RuntimeError(f"Slack {'user' if as_user else 'bot'} token rejected: {auth.get('error')}")
            workspace = (auth.get("url") or "").rstrip("/")
            channels, cursor, scopes = [], None, ""
            while True:
                resp = await c.get("/conversations.list", params={"types": "public_channel,private_channel",
                                                                  "limit": 1000, "exclude_archived": "true",
                                                                  **({"cursor": cursor} if cursor else {})})
                scopes = resp.headers.get("x-oauth-scopes", scopes)
                r = resp.json()
                if not r.get("ok"):
                    raise RuntimeError(f"Slack: {r.get('error')} (scopes needed: channels:read, groups:read, "
                                       "channels:history, groups:history, users:read)")
                channels += r.get("channels", [])
                cursor = (r.get("response_metadata") or {}).get("next_cursor")
                if not cursor:
                    break
            who = "your user token" if as_user else "the bot token"
            if "users:read" not in scopes:
                hints.append(f"{who[0].upper() + who[1:]} has no users:read scope, so authors show as Slack user IDs — add it and reinstall the app.")

            def matches(ch):
                name = ch["name"].lower()
                return any(fnmatch.fnmatch(name, p) or ch["id"].lower() == p for p in patterns)
            selected = [ch for ch in channels if matches(ch)]
            bot = auth.get("user") or "bot"
            for p in patterns:
                if "*" not in p and not any(ch["name"].lower() == p or ch["id"].lower() == p for ch in channels):
                    hints.append(f"#{p} is not visible to {who}" + ("" if as_user else f" — if it is private, run /invite @{bot} in it."))

            # public channels: the bot can join on its own when it has channels:join
            for ch in selected:
                if not ch.get("is_member") and not ch.get("is_private") and not as_user and "channels:join" in scopes:
                    j = (await c.post("/conversations.join", data={"channel": ch["id"]})).json()
                    ch["is_member"] = bool(j.get("ok"))
            not_member = [ch["name"] for ch in selected if not ch.get("is_member")]
            if not as_user:
                hints.append(f"The bot sees private channels only after /invite @{bot} (visible now: "
                             f"{', '.join('#' + ch['name'] for ch in selected) or 'none'}). To read every next-gen "
                             "channel you are in without inviting it, add a Slack user token in Settings.")
                if any(not ch.get("is_private") for ch in selected if ch["name"] in not_member) and "channels:join" not in scopes:
                    hints.append("Add the channels:join scope so the bot joins the public next-gen channels by itself "
                                 f"({', '.join('#' + n for n in not_member)}), or /invite @{bot} there.")
            out = []
            for ch in sorted(selected, key=lambda x: x["name"]):
                if not ch.get("is_member"):
                    out.append({"name": ch["name"], "id": ch["id"], "messages": [], "private": ch.get("is_private"),
                                "error": ("you are not a member of this channel" if as_user else
                                          f"the bot is not a member — /invite @{bot} in #{ch['name']}")})
                    continue
                h = (await c.get("/conversations.history", params={"channel": ch["id"], "oldest": oldest, "limit": 300})).json()
                if not h.get("ok"):
                    out.append({"name": ch["name"], "id": ch["id"], "error": h.get("error"), "messages": []})
                    continue
                msgs = []
                for m in h.get("messages", []):
                    if m.get("subtype") in ("channel_join", "channel_leave", "channel_purpose", "channel_topic"):
                        continue
                    msg = await self._slack_msg(c, m, workspace, ch["id"])
                    if threads and m.get("reply_count") and len([x for x in msgs if x["thread"]]) < 40:
                        rr = (await c.get("/conversations.replies", params={"channel": ch["id"], "ts": m["ts"], "limit": 100})).json()
                        msg["thread"] = [await self._slack_msg(c, x, workspace, ch["id"]) for x in rr.get("messages", [])[1:]]
                    msgs.append(msg)
                out.append({"name": ch["name"], "id": ch["id"], "messages": msgs, "private": ch.get("is_private")})
        return {"configured": True, "days": days, "workspace": workspace, "bot": auth.get("user"), "as_user": as_user,
                "patterns": patterns, "channels": out, "hints": hints, "not_member": not_member}

    async def _slack_msg(self, c: httpx.AsyncClient, m: dict, workspace: str, channel_id: str) -> dict:
        text = m.get("text") or ""
        for f in m.get("files") or []:
            text += f"\n[file: {f.get('name') or f.get('title')}]"
        return {"ts": m["ts"], "at": datetime.fromtimestamp(float(m["ts"]), timezone.utc).isoformat(),
                "user": await self._slack_user(c, m.get("user") or m.get("bot_id") or ""),
                "text": text[:3000], "replies": m.get("reply_count", 0), "thread": [],
                "link": f"{workspace}/archives/{channel_id}/p{m['ts'].replace('.', '')}" if workspace else None,
                "keys": sorted({f"{a}-{b}" for a, b in KEY_RE.findall(text)}),
                "alerts": sorted({w.lower() for w in ALERT_RE.findall(text)})}

    async def _slack_user(self, c: httpx.AsyncClient, uid: str) -> str:
        if not uid:
            return "?"
        if uid not in self._slack_users:
            try:
                r = (await c.get("/users.info", params={"user": uid})).json()
                u = r.get("user") or {}
                self._slack_users[uid] = (u.get("profile") or {}).get("display_name") or u.get("real_name") or uid
            except Exception:
                self._slack_users[uid] = uid
        return self._slack_users[uid]

    async def slack_summary(self, days: int = 7, notify: bool = True) -> dict:
        """Compile every matched channel (threads included) into one QA-oriented digest."""
        feed = await self.slack_feed(days=days, threads=True)
        if not feed.get("configured"):
            raise ValueError("Slack is not connected — add a bot token in Settings")
        refs: dict[str, dict] = {}
        lines = []
        for ch in feed["channels"]:
            if not ch["messages"]:
                continue
            lines.append(f"\n## #{ch['name']}")
            for m in sorted(ch["messages"], key=lambda x: x["ts"]):
                rid = f"M{len(refs) + 1}"
                refs[rid] = {"channel": ch["name"], "link": m["link"], "at": m["at"], "user": m["user"]}
                lines.append(f"[{rid}] {m['at'][:16]} {m['user']}: {m['text']}")
                for t in m["thread"]:
                    tid = f"M{len(refs) + 1}"
                    refs[tid] = {"channel": ch["name"], "link": t["link"], "at": t["at"], "user": t["user"]}
                    lines.append(f"    [{tid}] ↳ {t['at'][:16]} {t['user']}: {t['text']}")
        if not refs:
            raise ValueError("No messages to summarize — the bot sees no messages in the matched channels "
                             "(invite it to the private next-gen channels).")
        snap = await self.hub.snapshot() or {}
        open_bugs = [f"{r['key']} {r['summary']}" for r in snap.get("issues", [])
                     if r["type"] == "Bug" and r["category"] != "done"][:60]
        prompt = f"""You are the QA manager's assistant for K1-NG (public-safety command platform rebuilt mostly by AI agents).
Below are the last {days} days of the NextGen Slack channels ({', '.join('#' + c['name'] for c in feed['channels'] if c['messages'])}),
threads included. Each message has an id like [M12].

{chr(10).join(lines)[:150000]}

Open K1NG bugs for cross-reference:
{chr(10).join(open_bugs)}

Compile it into one digest so the QA manager does not have to read the channels:
- headline + overview (what happened, what the team is working on, the mood/blockers)
- a short summary per channel
- decisions taken
- action items: who has to do what (owner = the person named or responsible, '' if unclear), due date if stated,
  and mark qa_related=true for anything QA should do, verify, test, or be aware of (deployments to test,
  bugs reported, environment changes, release readiness, test data, regressions, test-plan requests)
- qa_insights: bugs mentioned, risks, environment/deployment changes, release news, test needs — with ticket keys
- open questions nobody answered
Every item cites the message ids it comes from in `refs` (e.g. ["M12","M14"]). Use only what the messages say."""
        ref_list = {"type": "array", "items": {"type": "string"}}
        schema = {
            "type": "object",
            "properties": {
                "headline": {"type": "string"}, "overview": {"type": "string"},
                "channels": {"type": "array", "items": {"type": "object", "properties": {
                    "channel": {"type": "string"}, "summary": {"type": "string"}},
                    "required": ["channel", "summary"], "additionalProperties": False}},
                "decisions": {"type": "array", "items": {"type": "object", "properties": {
                    "text": {"type": "string"}, "refs": ref_list}, "required": ["text", "refs"], "additionalProperties": False}},
                "action_items": {"type": "array", "items": {"type": "object", "properties": {
                    "task": {"type": "string"}, "owner": {"type": "string"}, "due": {"type": "string"},
                    "priority": {"type": "string", "enum": ["high", "medium", "low"]},
                    "qa_related": {"type": "boolean"}, "refs": ref_list},
                    "required": ["task", "owner", "due", "priority", "qa_related", "refs"], "additionalProperties": False}},
                "qa_insights": {"type": "array", "items": {"type": "object", "properties": {
                    "title": {"type": "string"}, "detail": {"type": "string"},
                    "kind": {"type": "string", "enum": ["bug", "risk", "environment", "release", "test", "other"]},
                    "tickets": {"type": "array", "items": {"type": "string"}}, "refs": ref_list},
                    "required": ["title", "detail", "kind", "tickets", "refs"], "additionalProperties": False}},
                "open_questions": {"type": "array", "items": {"type": "object", "properties": {
                    "question": {"type": "string"}, "refs": ref_list}, "required": ["question", "refs"], "additionalProperties": False}},
            },
            "required": ["headline", "overview", "channels", "decisions", "action_items", "qa_insights", "open_questions"],
            "additionalProperties": False,
        }
        data = await _claude(prompt, schema, max_tokens=16000)

        def resolve(items):
            for it in items:
                it["sources"] = [{"ref": r, **refs[r]} for r in it.get("refs", []) if r in refs]
        for k in ("decisions", "action_items", "qa_insights", "open_questions"):
            resolve(data.get(k, []))
        data.update(generated_at=datetime.now(timezone.utc).isoformat(), days=days,
                    messages=len(refs), channels_read=[c["name"] for c in feed["channels"] if c["messages"]])
        previous = await self.hub._get_setting(SLACK_SUMMARY_KEY) or {}
        done = set(previous.get("done", []))
        data["done"] = sorted(done)
        await self.hub._put_setting(SLACK_SUMMARY_KEY, data)
        if notify:
            seen = set(await self.hub._get_setting("nextgen_slack_actions_seen") or [])
            for it in data["action_items"]:
                ident = re.sub(r"\W+", " ", it["task"].lower()).strip()[:120]
                if it["qa_related"] and ident not in seen:
                    src = (it["sources"] or [{}])[0]
                    await self.hub.notify("warning" if it["priority"] == "high" else "info", "slack",
                                          f"QA action from #{src.get('channel', 'slack')}: {it['task'][:160]}",
                                          f"owner {it['owner'] or '—'} · due {it['due'] or '—'} · {it['priority']}",
                                          src.get("link") or "")
                    seen.add(ident)
            await self.hub._put_setting("nextgen_slack_actions_seen", sorted(seen)[-2000:])
        return data

    async def last_slack_summary(self) -> Optional[dict]:
        return await self.hub._get_setting(SLACK_SUMMARY_KEY)

    async def translate_slack_summary(self, lang: str = "he") -> dict:
        """Translate the last saved digest into the requested language (default: Hebrew)."""
        data = await self.last_slack_summary()
        if not data:
            raise ValueError("No digest to translate — run Summarize first")
        schema = {
            "type": "object",
            "properties": {
                "headline":        {"type": "string"},
                "overview":        {"type": "string"},
                "channels":        {"type": "array", "items": {"type": "object",
                    "properties": {"channel": {"type": "string"}, "summary": {"type": "string"}},
                    "required": ["channel", "summary"], "additionalProperties": False}},
                "decisions":       {"type": "array", "items": {"type": "object",
                    "properties": {"text": {"type": "string"}},
                    "required": ["text"], "additionalProperties": False}},
                "action_items":    {"type": "array", "items": {"type": "object",
                    "properties": {"task": {"type": "string"}},
                    "required": ["task"], "additionalProperties": False}},
                "qa_insights":     {"type": "array", "items": {"type": "object",
                    "properties": {"title": {"type": "string"}, "detail": {"type": "string"}},
                    "required": ["title", "detail"], "additionalProperties": False}},
                "open_questions":  {"type": "array", "items": {"type": "object",
                    "properties": {"question": {"type": "string"}},
                    "required": ["question"], "additionalProperties": False}},
            },
            "required": ["headline", "overview", "channels", "decisions", "action_items", "qa_insights", "open_questions"],
            "additionalProperties": False,
        }
        import json as _json
        text_payload = _json.dumps({
            "headline": data.get("headline", ""),
            "overview": data.get("overview", ""),
            "channels": [{"channel": c["channel"], "summary": c["summary"]} for c in data.get("channels", [])],
            "decisions": [{"text": d["text"]} for d in data.get("decisions", [])],
            "action_items": [{"task": a["task"]} for a in data.get("action_items", [])],
            "qa_insights": [{"title": i["title"], "detail": i["detail"]} for i in data.get("qa_insights", [])],
            "open_questions": [{"question": q["question"]} for q in data.get("open_questions", [])],
        }, ensure_ascii=False)
        lang_name = {"he": "Hebrew", "ar": "Arabic", "fr": "French", "es": "Spanish"}.get(lang, lang)
        prompt = (f"Translate every text value in the JSON below into {lang_name}. "
                  f"Keep all keys, ticket numbers (e.g. K1NG-123), channel names, and proper nouns as-is. "
                  f"Return only valid JSON matching the same schema.\n\n{text_payload}")
        translated = await _claude(prompt, schema, max_tokens=8000)
        # Merge translated text back onto original data (keep refs/sources/links intact)
        import copy
        result = copy.deepcopy(data)
        result["headline"] = translated.get("headline", data.get("headline", ""))
        result["overview"] = translated.get("overview", data.get("overview", ""))
        for i, c in enumerate(result.get("channels", [])):
            if i < len(translated.get("channels", [])):
                c["summary"] = translated["channels"][i].get("summary", c["summary"])
        for i, d in enumerate(result.get("decisions", [])):
            if i < len(translated.get("decisions", [])):
                d["text"] = translated["decisions"][i].get("text", d["text"])
        for i, a in enumerate(result.get("action_items", [])):
            if i < len(translated.get("action_items", [])):
                a["task"] = translated["action_items"][i].get("task", a["task"])
        for i, ins in enumerate(result.get("qa_insights", [])):
            if i < len(translated.get("qa_insights", [])):
                ins["title"] = translated["qa_insights"][i].get("title", ins["title"])
                ins["detail"] = translated["qa_insights"][i].get("detail", ins["detail"])
        for i, q in enumerate(result.get("open_questions", [])):
            if i < len(translated.get("open_questions", [])):
                q["question"] = translated["open_questions"][i].get("question", q["question"])
        result["translated_to"] = lang
        return result

    async def mark_action(self, task: str, done: bool) -> dict:
        data = await self.last_slack_summary() or {}
        marks = set(data.get("done", []))
        (marks.add if done else marks.discard)(task)
        data["done"] = sorted(marks)
        await self.hub._put_setting(SLACK_SUMMARY_KEY, data)
        return data

    async def _slack_http(self):
        """Return (client, token) for one-off Slack API calls. Caller owns the client lifetime."""
        cfg = await self.hub.get_config(reveal=True)
        sl = cfg.get("slack") or {}
        token = sl.get("token") or sl.get("user_token")
        if not token:
            raise ValueError("Slack bot token not configured — add it in Settings")
        return httpx.AsyncClient(base_url="https://slack.com/api",
                                 headers={"Authorization": f"Bearer {token}"}, timeout=20)

    async def get_slack_channels(self) -> list[dict]:
        """Return all public/private channels the bot can see."""
        async with await self._slack_http() as c:
            channels, cursor = [], None
            while True:
                r = (await c.get("/conversations.list", params={
                    "types": "public_channel,private_channel",
                    "limit": 1000, "exclude_archived": "true",
                    **({"cursor": cursor} if cursor else {})})).json()
                if not r.get("ok"):
                    break
                for ch in r.get("channels", []):
                    channels.append({"id": ch["id"], "name": ch["name"], "private": ch.get("is_private", False)})
                cursor = (r.get("response_metadata") or {}).get("next_cursor") or None
                if not cursor:
                    break
        return sorted(channels, key=lambda x: x["name"])

    async def get_slack_members(self) -> list[dict]:
        """Return workspace members for the mention picker."""
        async with await self._slack_http() as c:
            members, cursor = [], None
            while True:
                r = (await c.get("/users.list", params={"limit": 500, **({"cursor": cursor} if cursor else {})})).json()
                if not r.get("ok"):
                    break
                for u in r.get("members", []):
                    if u.get("deleted") or u.get("is_bot") or u.get("id") == "USLACKBOT":
                        continue
                    p = u.get("profile") or {}
                    name = p.get("display_name") or p.get("real_name") or u.get("name") or u["id"]
                    members.append({"id": u["id"], "name": name})
                cursor = (r.get("response_metadata") or {}).get("next_cursor") or None
                if not cursor:
                    break
        return sorted(members, key=lambda x: x["name"].lower())

    async def ai_compose_message(self, context: str, channel: str = "", mention: str = "") -> str:
        """Ask Claude to draft a Slack message based on the provided data context."""
        to_part = f" directed to {mention}" if mention else ""
        ch_part = f" for channel #{channel}" if channel else ""
        prompt = (
            f"You are a QA manager writing a concise Slack message{ch_part}{to_part}.\n"
            f"Base the message on this data:\n\n{context}\n\n"
            f"Write a clear, professional Slack message (2–5 sentences max). "
            f"Use Slack markdown (*bold*, _italic_, bullet points with •). "
            f"If a person is mentioned, address them naturally at the start. "
            f"Do NOT add greetings like 'Hello' or sign-offs. Return only the message text."
        )
        schema = {"type": "object", "properties": {"message": {"type": "string"}},
                  "required": ["message"], "additionalProperties": False}
        result = await _claude(prompt, schema, max_tokens=800)
        return result.get("message", "")

    async def send_slack_message(self, channel_id: str, text: str) -> dict:
        """Post a message to a Slack channel."""
        async with await self._slack_http() as c:
            r = (await c.post("/chat.postMessage", json={"channel": channel_id, "text": text, "mrkdwn": True})).json()
            if not r.get("ok"):
                raise RuntimeError(f"Slack send failed: {r.get('error')}")
            return {"ts": r.get("ts"), "channel": r.get("channel")}

    async def reply_slack_message(self, channel_id: str, thread_ts: str, text: str) -> dict:
        """Reply to a Slack thread."""
        async with await self._slack_http() as c:
            r = (await c.post("/chat.postMessage",
                              json={"channel": channel_id, "thread_ts": thread_ts, "text": text, "mrkdwn": True})).json()
            if not r.get("ok"):
                raise RuntimeError(f"Slack reply failed: {r.get('error')}")
            return {"ts": r.get("ts"), "channel": r.get("channel")}

    # ------------------------------------------------------------------
    # Jira comments
    # ------------------------------------------------------------------

    @staticmethod
    def _text_to_adf(text: str) -> dict:
        paragraphs = []
        for para in text.strip().split("\n\n"):
            content = []
            for i, line in enumerate(para.strip().split("\n")):
                if i > 0:
                    content.append({"type": "hardBreak"})
                content.append({"type": "text", "text": line})
            if content:
                paragraphs.append({"type": "paragraph", "content": content})
        return {"version": 1, "type": "doc",
                "content": paragraphs or [{"type": "paragraph", "content": [{"type": "text", "text": text}]}]}

    async def add_jira_comment(self, key: str, text: str) -> dict:
        jira = get_jira_client()
        result = await jira.post(f"/issue/{key.upper()}/comment", {"body": self._text_to_adf(text)})
        return {"id": result.get("id"), "key": key.upper(), "ok": True}

    async def ai_compose_jira_comment(self, key: str, context: str) -> str:
        prompt = (
            f"You are a QA manager writing a Jira comment on issue {key}.\n"
            f"Base the comment on this data:\n\n{context}\n\n"
            f"Write a clear, professional comment (3–6 sentences). "
            f"Use plain text with line breaks for readability. No markdown symbols. "
            f"No greetings or sign-offs. Return only the comment text."
        )
        schema = {"type": "object", "properties": {"comment": {"type": "string"}},
                  "required": ["comment"], "additionalProperties": False}
        result = await _claude(prompt, schema, max_tokens=600)
        return result.get("comment", "")

    async def auto_slack_summary(self, every_hours: int = 6) -> None:
        last = await self.last_slack_summary()
        if last and last.get("generated_at"):
            age = datetime.now(timezone.utc) - datetime.fromisoformat(last["generated_at"])
            if age < timedelta(hours=every_hours):
                return
        try:
            await self.slack_summary(days=int(((await self.hub.get_config())["slack"].get("days") or 3)))
        except ValueError:
            pass  # nothing to read yet

    async def slack_scan(self) -> None:
        """Background: notify on new alert messages since the last scan."""
        feed = await self.slack_feed(days=1)
        if not feed.get("configured"):
            return
        seen = set(await self.hub._get_setting("nextgen_slack_seen") or [])
        fresh = set()
        for ch in feed["channels"]:
            for m in ch.get("messages", []):
                ident = f"{ch.get('id')}:{m['ts']}"
                fresh.add(ident)
                if ident not in seen and seen and (m["alerts"] or m["keys"]):
                    await self.hub.notify("warning" if m["alerts"] else "info", "slack",
                                          f"#{ch['name']} — {m['user']}: {m['text'][:140]}",
                                          f"alerts: {', '.join(m['alerts']) or '-'} · tickets: {', '.join(m['keys']) or '-'}")
        await self.hub._put_setting("nextgen_slack_seen", sorted(seen | fresh)[-3000:])

    # ------------------------------------------------------------------
    async def test_connectors(self) -> dict:
        cfg = await self.hub.get_config(reveal=True)
        out = {}
        t0 = time.perf_counter()
        env = await self.hub.check_env(cfg, persist=False)
        out["environment"] = {"ok": env_up(env),
                              "detail": f"version {(env.get('version') or {}).get('version')} sha "
                                        f"{((env.get('version') or {}).get('gitSha') or '')[:8]}" if env.get("version") else env.get("error")}
        out["qa_account"] = ({"ok": None, "detail": "no QA account configured"} if env.get("login") is None else
                             {"ok": env["login"].get("ok"), "detail": json.dumps(env["login"])[:300]})
        try:
            repo = self.hub._repo_dir(cfg)
            from app.services.nextgen_hub_service import _git
            head = await asyncio.to_thread(_git, repo, "log", "-1", "--format=%h %aI %s", "origin/main")
            out["repository"] = {"ok": True, "detail": f"{repo}: {head.strip()[:120]}"}
        except Exception as exc:
            out["repository"] = {"ok": False, "detail": str(exc)[:300]}
        try:
            from app.jira.client import get_jira_client
            p = await get_jira_client().get(f"/project/{cfg['jira']['project']}")
            out["jira"] = {"ok": True, "detail": f"{p.get('key')} — {p.get('name')}"}
        except Exception as exc:
            out["jira"] = {"ok": False, "detail": str(exc)[:300]}
        slack_token = cfg["slack"].get("user_token") or cfg["slack"].get("token")
        if slack_token:
            kind = "user token" if cfg["slack"].get("user_token") else "bot"
            try:
                async with httpx.AsyncClient(timeout=20) as c:
                    r = (await c.post("https://slack.com/api/auth.test", headers={"Authorization": f"Bearer {slack_token}"})).json()
                out["slack"] = {"ok": r.get("ok"), "detail": f"{r.get('team')} as {r.get('user')} ({kind})" if r.get("ok") else r.get("error")}
            except Exception as exc:
                out["slack"] = {"ok": False, "detail": str(exc)[:200]}
        else:
            out["slack"] = {"ok": None, "detail": "no Slack token"}
        if cfg["grok"].get("api_key"):
            try:
                async with httpx.AsyncClient(timeout=30) as c:
                    r = await c.get(f"{cfg['grok']['base_url'].rstrip('/')}/models", headers={"Authorization": f"Bearer {cfg['grok']['api_key']}"})
                ids = [m.get("id") for m in (r.json().get("data") or [])] if r.status_code == 200 else []
                out["grok"] = {"ok": r.status_code == 200, "detail": ", ".join(ids[:8]) if ids else r.text[:200]}
            except Exception as exc:
                out["grok"] = {"ok": False, "detail": str(exc)[:200]}
        else:
            out["grok"] = {"ok": None, "detail": "no xAI API key — Claude is used for alternative tests"}
        s = get_settings()
        out["claude"] = {"ok": bool(s.anthropic_api_key), "detail": AI_MODEL if s.anthropic_api_key else "ANTHROPIC_API_KEY missing"}
        out["figma"] = {"ok": bool(s.figma_api_token), "detail": "token set" if s.figma_api_token else "FIGMA_API_TOKEN missing"}
        out["took_ms"] = round((time.perf_counter() - t0) * 1000)
        return out


    # ------------------------------------------------------------------
    async def management_brief(self, days: int = 7) -> dict:
        """Generate a structured management-level brief from the Slack feed."""
        feed = await self.slack_feed(days=days, threads=True)
        if not feed.get("configured"):
            raise ValueError("Slack is not connected — add a bot token in Settings")
        refs: dict[str, dict] = {}
        lines = []
        for ch in feed["channels"]:
            if not ch["messages"]:
                continue
            lines.append(f"\n## #{ch['name']}")
            for m in sorted(ch["messages"], key=lambda x: x["ts"]):
                rid = f"M{len(refs) + 1}"
                refs[rid] = {"channel": ch["name"], "link": m["link"], "at": m["at"], "user": m["user"]}
                lines.append(f"[{rid}] {m['at'][:16]} {m['user']}: {m['text']}")
                for t in m["thread"]:
                    tid = f"M{len(refs) + 1}"
                    refs[tid] = {"channel": ch["name"], "link": t["link"], "at": t["at"], "user": t["user"]}
                    lines.append(f"    [{tid}] ↳ {t['at'][:16]} {t['user']}: {t['text']}")
        if not refs:
            raise ValueError("No messages to summarize in the matched channels.")
        snap = await self.hub.snapshot() or {}
        cfg = await self.hub.get_config()
        env_url = cfg.get("env_url", "k1-ng-dev")
        prompt = f"""You are preparing a management-level weekly brief for {env_url} (K1-NextGen, a public-safety command platform).
Below are the last {days} days of Slack messages (threads included) from the NextGen team channels.
Period: last {days} days. Today: {datetime.now(timezone.utc).strftime('%d %b %Y')}.

{chr(10).join(lines)[:140000]}

Produce a concise management brief with these exact sections.
Be specific: name ticket numbers (K1NG-XXXX), owners, and concrete facts. Do not invent or guess.

1. headline: one sentence summary of the week.
2. lead: 2-3 sentences covering the most important delivery, blocker, and governance move.
3. period_label: human-readable date range (e.g. "25 Nov – 1 Dec 2026").
4. status_indicators: overall health signals (develop branch, environment, CI, DBA sign-off, governance) — each with label, status (ok/warn/crit/info) and a short detail string.
5. kpis: 4 headline numbers (tickets merged, high-priority actions open, migrations pending DBA, governance decisions recorded) — each with value (string), label, tone (good/warn/crit/info).
6. delivery: groups of tickets that merged/shipped during this period — group by epic/theme, include K1NG ticket keys, and a short note per group about what is partial or still waiting.
7. environment: list each service/component (branch, CI, specific integrations) with its current status (ok/warn/crit/info) and a one-line detail.
8. actions: open action items for management visibility — priority (high/medium/low), what to do, owner, and K1NG ticket refs if mentioned.
9. risks: QA findings and risks — tag (bug/risk/test/gov), title, 1-2 sentence description, affected ticket keys.
10. decisions: formal decisions or governance rulings — a short reference label and the decision text."""
        schema = {
            "type": "object",
            "properties": {
                "headline":          {"type": "string"},
                "lead":              {"type": "string"},
                "period_label":      {"type": "string"},
                "status_indicators": {"type": "array", "items": {"type": "object", "properties": {
                    "label": {"type": "string"}, "status": {"type": "string", "enum": ["ok", "warn", "crit", "info"]},
                    "detail": {"type": "string"}}, "required": ["label", "status", "detail"], "additionalProperties": False}},
                "kpis": {"type": "array", "items": {"type": "object", "properties": {
                    "value": {"type": "string"}, "label": {"type": "string"},
                    "tone": {"type": "string", "enum": ["good", "warn", "crit", "info"]}},
                    "required": ["value", "label", "tone"], "additionalProperties": False}},
                "delivery": {"type": "array", "items": {"type": "object", "properties": {
                    "group": {"type": "string"}, "tickets": {"type": "array", "items": {"type": "string"}},
                    "note": {"type": "string"}}, "required": ["group", "tickets", "note"], "additionalProperties": False}},
                "environment": {"type": "array", "items": {"type": "object", "properties": {
                    "name": {"type": "string"}, "status": {"type": "string", "enum": ["ok", "warn", "crit", "info"]},
                    "detail": {"type": "string"}}, "required": ["name", "status", "detail"], "additionalProperties": False}},
                "actions": {"type": "array", "items": {"type": "object", "properties": {
                    "priority": {"type": "string", "enum": ["high", "medium", "low"]},
                    "text": {"type": "string"}, "owner": {"type": "string"},
                    "tickets": {"type": "array", "items": {"type": "string"}}},
                    "required": ["priority", "text", "owner", "tickets"], "additionalProperties": False}},
                "risks": {"type": "array", "items": {"type": "object", "properties": {
                    "tag": {"type": "string", "enum": ["bug", "risk", "test", "gov"]},
                    "title": {"type": "string"}, "desc": {"type": "string"},
                    "tickets": {"type": "array", "items": {"type": "string"}}},
                    "required": ["tag", "title", "desc", "tickets"], "additionalProperties": False}},
                "decisions": {"type": "array", "items": {"type": "object", "properties": {
                    "ref": {"type": "string"}, "text": {"type": "string"}},
                    "required": ["ref", "text"], "additionalProperties": False}},
            },
            "required": ["headline", "lead", "period_label", "status_indicators", "kpis",
                         "delivery", "environment", "actions", "risks", "decisions"],
            "additionalProperties": False,
        }
        data = await _claude(prompt, schema, max_tokens=16000)
        data["generated_at"] = datetime.now(timezone.utc).isoformat()
        data["days"] = days
        data["messages"] = len(refs)
        await self.hub._put_setting("nextgen_mgmt_brief", data)
        return data

    async def last_management_brief(self) -> Optional[dict]:
        return await self.hub._get_setting("nextgen_mgmt_brief")

    # ------------------------------------------------------------------
    async def domain_analysis(self, domain: str) -> dict:
        """Deep AI analysis of one domain: bugs, e2e coverage, gaps, recommendations."""
        snap = await self.hub.snapshot() or {}
        all_issues = snap.get("issues", [])
        dom_row = next((x for x in snap.get("domains", []) if x["domain"] == domain), {})
        test_titles = (snap.get("test_titles") or {}).get(domain, [])

        bugs = [{"key": r["key"], "summary": r["summary"], "status": r["status"], "priority": r["priority"]}
                for r in all_issues if r["domain"] == domain and r["type"] == "Bug" and r["category"] != "done"]
        stories = [{"key": r["key"], "summary": r["summary"], "code_state": r["code_state"]}
                   for r in all_issues if r["domain"] == domain and r["type"] in ("Story", "Task")
                   and r["code_state"] not in ("none",)][:60]
        all_bugs_closed = [{"key": r["key"], "summary": r["summary"]}
                           for r in all_issues if r["domain"] == domain and r["type"] == "Bug"
                           and r["category"] == "done"][:30]

        context = {
            "domain": domain,
            "risk_score": dom_row.get("risk"),
            "risk_level": dom_row.get("risk_level"),
            "merges_30d": dom_row.get("changes_30d"),
            "merges_14d": dom_row.get("changes_14d"),
            "test_share": dom_row.get("test_share"),
            "ui_e2e_count": dom_row.get("ui_tests"),
            "api_e2e_count": dom_row.get("api_cases"),
            "unit_count": dom_row.get("unit_cases"),
            "open_bugs": bugs,
            "closed_bugs": all_bugs_closed,
            "delivered_stories": stories,
            "e2e_test_titles": test_titles[:200],
            "risk_reasons": dom_row.get("reasons", []),
        }

        prompt = f"""You are a senior QA engineer reviewing the "{domain}" domain of K1-NG,
a public-safety command platform (video management, cameras, PTZ, bookmarks, identity, multi-tenant).
Built by AI agents (Claude/Codex) with human review gates — tests tend to cover happy paths the agent designed.

Domain data:
{json.dumps(context, default=str)[:60000]}

Write a structured domain QA analysis with FOUR sections:

1. BUG ANALYSIS — categorise the open bugs by theme/severity, note patterns, flag the most critical ones.
   Also mention if closed bugs hint at recurring issues.

2. E2E COVERAGE — based on the test titles, describe what scenarios ARE covered. Be specific about what user
   journeys and flows are tested. Grade coverage quality: strong / adequate / thin / missing.

3. COVERAGE GAPS — what important scenarios are NOT covered? Focus on: negative paths, permissions/multi-tenant
   isolation, concurrency (two operators), external system failure (VMS offline), data edge cases, RTL/locale,
   accessibility, performance, security. Be specific to this domain.

4. RECOMMENDATIONS — 4-6 concrete actions ranked by impact. Each recommendation must have a type:
   manual_test (a tester can run this on the dev env today),
   automation (a new test to write, with which level: ui-e2e / api-e2e / unit),
   or jira (a Jira issue to file or investigate).
"""
        schema = {
            "type": "object",
            "properties": {
                "bug_analysis": {
                    "type": "object",
                    "properties": {
                        "summary": {"type": "string"},
                        "themes": {"type": "array", "items": {"type": "string"}},
                        "critical_bugs": {"type": "array", "items": {
                            "type": "object",
                            "properties": {"key": {"type": "string"}, "reason": {"type": "string"}},
                            "required": ["key", "reason"], "additionalProperties": False
                        }},
                        "patterns": {"type": "string"},
                    },
                    "required": ["summary", "themes", "critical_bugs", "patterns"], "additionalProperties": False
                },
                "e2e_coverage": {
                    "type": "object",
                    "properties": {
                        "grade": {"type": "string", "enum": ["strong", "adequate", "thin", "missing"]},
                        "what_is_covered": {"type": "string"},
                        "covered_flows": {"type": "array", "items": {"type": "string"}},
                    },
                    "required": ["grade", "what_is_covered", "covered_flows"], "additionalProperties": False
                },
                "coverage_gaps": {"type": "array", "items": {"type": "string"}},
                "recommendations": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "action": {"type": "string"},
                            "type": {"type": "string", "enum": ["manual_test", "automation", "jira"]},
                            "priority": {"type": "string", "enum": ["high", "medium", "low"]},
                            "detail": {"type": "string"},
                        },
                        "required": ["action", "type", "priority", "detail"], "additionalProperties": False
                    }
                },
            },
            "required": ["bug_analysis", "e2e_coverage", "coverage_gaps", "recommendations"],
            "additionalProperties": False,
        }
        data = await _claude(prompt, schema, max_tokens=8000)
        data["domain"] = domain
        data["generated_at"] = datetime.now(timezone.utc).isoformat()
        data["open_bugs_count"] = len(bugs)
        data["e2e_test_count"] = len(test_titles)
        return data


_service: Optional[NextGenAIService] = None


def get_nextgen_ai_service() -> NextGenAIService:
    global _service
    if _service is None:
        _service = NextGenAIService()
    return _service
