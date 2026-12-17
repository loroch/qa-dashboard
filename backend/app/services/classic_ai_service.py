"""
Classic K1 QA Hub — AI and Slack connectors.

Same capabilities as the NextGen AI service but wired to ClassicHubService and K1 Classic context.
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
from app.services.classic_hub_service import KEY_RE, SNAPSHOT_KEY, _env_up, get_classic_hub_service
from app.services.classic_lab_service import DEFAULT_ROUTES
from app.services.classic_k1_knowledge import FEATURES_BY_ID, HARNESS_API, K1_UI_GUIDE
from app.jira.client import get_jira_client

logger = logging.getLogger(__name__)

SLACK_SUMMARY_KEY = "classic_slack_summary"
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
                           "level": {"type": "string", "enum": ["unit", "integration", "e2e", "ui-e2e", "api-e2e", "load"]},
                           "where": {"type": "string"}, "sketch": {"type": "string"}},
            "required": ["title", "priority", "level", "where", "sketch"], "additionalProperties": False}},
    },
    "required": ["analysis", "gaps", "manual_tests", "automation_tests"],
    "additionalProperties": False,
}


async def _claude(prompt, schema: dict, max_tokens: int = 12000) -> dict:
    s = get_settings()
    if not s.anthropic_api_key:
        raise ValueError("ANTHROPIC_API_KEY is not set")
    client = anthropic.AsyncAnthropic(api_key=s.anthropic_api_key)
    # Streamed so large outputs (whole repaired scripts) are allowed — the SDK refuses big non-streaming requests.
    async with client.messages.stream(model=AI_MODEL, max_tokens=max_tokens,
                                      output_config={"format": {"type": "json_schema", "schema": schema}},
                                      messages=[{"role": "user", "content": prompt}]) as stream:
        msg = await stream.get_final_message()
    if msg.stop_reason == "refusal":
        raise RuntimeError("The model declined this request")
    if msg.stop_reason == "max_tokens":
        raise RuntimeError(f"The answer was cut off — it needed more than {max_tokens} output tokens")
    return json.loads(next((b.text for b in msg.content if getattr(b, "type", "") == "text"), "{}"))


def _json_from_text(text: str) -> dict:
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    start, end = t.find("{"), t.rfind("}")
    return json.loads(t[start:end + 1] if start >= 0 else t)


async def _grok(cfg: dict, prompt: str, schema: dict) -> dict:
    g = cfg["grok"]
    if not g.get("api_key"):
        raise ValueError("No xAI (Grok) API key in the hub settings")
    body = {
        "model": g.get("model") or "grok-4",
        "temperature": 0.4,
        "messages": [
            {"role": "system", "content": "You are a senior QA engineer giving an independent second opinion. "
                                          "Answer with one JSON object only, matching this JSON schema: "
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


class ClassicAIService:
    def __init__(self):
        self.hub = get_classic_hub_service()
        self._slack_users: dict[str, str] = {}

    async def briefing(self) -> dict:
        snap = await self.hub.snapshot()
        if not snap:
            raise ValueError("No snapshot yet — refresh the hub first")
        compact = {
            "summary": snap["summary"], "env": {k: snap["env"].get(k) for k in ("url", "healthy", "login")},
            "domains": snap["domains"], "releases": snap["releases"][:25],
            "top_epics": snap["epics"][:25],
            "tests": {k: snap["tests"].get(k) for k in ("unit",)},
            "rule_based_recommendations": snap["recommendations"],
            "open_bugs": [{k: r[k] for k in ("key", "summary", "status", "domain", "priority")}
                          for r in snap["issues"] if r["type"] == "Bug" and r["category"] != "done"][:80],
            "recent_merges": [{k: c[k] for k in ("date", "subject", "keys", "deployed", "repo")}
                              for c in snap["recent_changes"][:60]],
        }
        prompt = f"""You are the QA lead for K1 Classic — a public-safety command platform (webclient + BFF).
The system manages cameras, live/recorded video, events, alarms, map/tracking, users/roles.

Hub data (JSON): Jira project {snap['project']}, classic K1 webclient + BFF repos, dev environment {snap['env']['url']}:
{json.dumps(compact, default=str)[:90000]}

Write a QA status briefing for the QA manager: a one-line headline, a short status paragraph, the state of each
important domain, the top risks with evidence from the data, and concrete next steps for manual testers and automation."""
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
        prompt = f"""Product: K1 Classic — a public-safety command platform (Angular webclient + Node BFF).
Operators watch live/recorded video from cameras and VMS systems (Milestone, Genetec, etc.), manage events/alarms,
track assets on a map, manage users/roles/permissions.

{subject}
{('Extra context from the QA manager: ' + extra) if extra else ''}

As an independent tester, find what is NOT covered: negative paths, permissions, concurrent users, VMS offline,
slow network, data edge cases, accessibility, performance, upgrade migration.
Give an analysis, the coverage gaps, 6-12 manual tests (exploratory/acceptance) and 6-12 automation tests with the
level (unit, integration, e2e, ui-e2e, api-e2e, load), where they belong in the repo (src/app/<module>/,
bff/src/controllers/, etc.) and a short sketch."""
        used = provider
        if provider == "grok" and cfg["grok"].get("api_key"):
            data = await _grok(cfg, prompt, TEST_SCHEMA)
        else:
            used = "claude"
            data = await _claude(prompt, TEST_SCHEMA)
        data["provider"] = used
        data["subject"] = issue_key or domain
        data["existing_tests_considered"] = 0
        return data

    async def lab_script(self, issue_key: str, instructions: str = "") -> dict:
        d = await self.hub.issue_detail(issue_key)
        prompt = f"""Write the BODY of a Playwright script that validates this K1 Classic ticket on the dev environment.

TICKET {d['key']} ({d['type']}): {d['summary']}
{d['description'][:6000]}
{(chr(10) + 'TESTER INSTRUCTIONS:' + chr(10) + instructions) if instructions.strip() else ''}

{K1_UI_GUIDE}

{HARNESS_API}

Start with `await login();`, then one `await test('AC-n', '<criterion>', async () => {{ ... }})` per acceptance criterion,
each beginning with `await k1.home();`. Keep it under 150 lines."""
        schema = {"type": "object", "properties": {"script": {"type": "string"}, "explanation": {"type": "string"},
                                                   "manual_checks": {"type": "array", "items": {"type": "string"}}},
                  "required": ["script", "explanation", "manual_checks"], "additionalProperties": False}
        data = await _claude(prompt, schema, max_tokens=10000)
        data["issue_key"] = d["key"]
        data["name"] = f"{d['key']} — {d['summary'][:80]}"
        return data

    async def gen_test_code(self, title: str, level: str, where: str, sketch: str, issue_key: str = "") -> dict:
        """Generate full test code (TypeScript/Jest/k6) from an AI-suggested test."""
        lang = {
            "unit": "TypeScript + Angular TestBed / Jest (plain unit test)",
            "integration": "TypeScript + Jest + Supertest (BFF integration test)",
            "e2e": "TypeScript + Playwright (K1 Classic Angular e2e)",
            "ui-e2e": "TypeScript + Playwright (K1 Classic Angular UI e2e)",
            "api-e2e": "TypeScript + Jest + Supertest (BFF API test)",
            "load": "k6 JavaScript (load test script)",
        }.get(level, "TypeScript")
        prompt = f"""Generate a complete {lang} test for K1 Classic.

TEST: {title}
LEVEL: {level}
FILE: {where}
SKETCH: {sketch}
{('TICKET: ' + issue_key) if issue_key else ''}

K1 Classic product: Angular 15+ webclient + Node/Express BFF + VMS adapters (Milestone, Genetec).
Core domains: cameras/live-video/PTZ/recording, events/alarms, map/tracking, users/roles/permissions, audit.

Write complete, importable test code with:
  - Proper imports for the test framework
  - Realistic describe/it/test blocks matching the sketch
  - Edge cases: permission denied, invalid input, concurrent users, offline VMS
  - For Playwright: use process.env.APP_URL and process.env.QA_USER / QA_PASSWORD
  - No TODO placeholders — write real assertions"""
        schema = {
            "type": "object",
            "properties": {
                "code": {"type": "string"},
                "language": {"type": "string"},
                "run_command": {"type": "string"},
                "setup_notes": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["code", "language", "run_command", "setup_notes"],
            "additionalProperties": False,
        }
        data = await _claude(prompt, schema, max_tokens=10000)
        data["title"] = title
        data["level"] = level
        data["where"] = where
        return data

    async def gen_lab_script(self, title: str, sketch: str, issue_key: str = "", level: str = "ui-e2e") -> dict:
        """Generate a Playwright Lab script from a test sketch (not requiring a Jira ticket)."""
        prompt = f"""Write the BODY of a Playwright script that validates this K1 Classic test scenario.

TEST: {title}
SKETCH: {sketch}
{('TICKET: ' + issue_key) if issue_key else ''}

{K1_UI_GUIDE}

{HARNESS_API}

Start with `await login();` and wrap the scenario in `await test('T1', '<title>', async () => {{ ... }})`. Keep under 120 lines."""
        schema = {"type": "object", "properties": {"script": {"type": "string"}, "explanation": {"type": "string"},
                                                   "manual_checks": {"type": "array", "items": {"type": "string"}}},
                  "required": ["script", "explanation", "manual_checks"], "additionalProperties": False}
        data = await _claude(prompt, schema, max_tokens=10000)
        data["issue_key"] = issue_key or None
        data["name"] = title[:100]
        return data

    async def explain_failure(self, run_id: int, refresh: bool = False) -> dict:
        from app.services.classic_lab_service import get_classic_lab_service
        lab = get_classic_lab_service()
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
            except Exception as exc:
                ticket = f"\n(ticket {run['issue_key']} could not be read: {exc})\n"
        log_tail = (run.get("log") or "")[-6000:]
        prompt_text = f"""A Playwright run against the Classic K1 dev environment ({run.get('env_url')}) failed.

RUN #{run['id']} "{run['name']}" — status {run['status']}
{ticket}
STEPS:
{step_lines}

FAILED STEP: {(failed or {}).get('name', '(none — the script failed outside a step)')}
ERROR: {(failed or {}).get('detail') or (failed or {}).get('error') or res.get('error') or '(none)'}
PAGE AT FAILURE: {(failed or {}).get('url', '')}

ACCESSIBILITY OUTLINE:
{((failed or {}).get('outline') or '(not captured)')[:10000]}

FAILED API CALLS:
{chr(10).join(sorted(set(res.get('failedRequests') or []))[:60]) or '(none)'}

BROWSER CONSOLE ERRORS:
{chr(10).join(sorted(set(res.get('console') or []))[:40]) or '(none)'}

SCRIPT:
{run.get('script', '')[:12000]}

LOG (tail):
{log_tail}

Decide: product_bug, not_deployed, script_issue, environment, test_data, or unclear.
Base every claim on the evidence above."""
        content: list = [{"type": "text", "text": prompt_text}]
        if failed and failed.get("shot"):
            p = lab.screenshot_path(run_id, failed["shot"])
            if p.exists():
                import base64 as b64
                content.insert(0, {"type": "image", "source": {"type": "base64", "media_type": "image/png",
                                                               "data": b64.b64encode(p.read_bytes()).decode()}})
                content.insert(1, {"type": "text", "text": "Screenshot of the page when the step failed."})
        schema = {
            "type": "object",
            "properties": {
                "verdict": {"type": "string", "enum": ["product_bug", "not_deployed", "script_issue",
                                                       "environment", "test_data", "unclear"]},
                "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
                "summary": {"type": "string"}, "what_happened": {"type": "string"},
                "evidence": {"type": "array", "items": {"type": "string"}},
                "root_cause": {"type": "string"},
                "next_steps": {"type": "array", "items": {"type": "string"}},
                "fixed_script": {"type": "string"}, "fix_explanation": {"type": "string"},
                "bug": {"type": "object", "properties": {
                    "title": {"type": "string"}, "steps": {"type": "array", "items": {"type": "string"}},
                    "expected": {"type": "string"}, "actual": {"type": "string"}, "severity": {"type": "string"}},
                    "required": ["title", "steps", "expected", "actual", "severity"], "additionalProperties": False},
            },
            "required": ["verdict", "confidence", "summary", "what_happened", "evidence", "root_cause",
                         "next_steps", "fixed_script", "fix_explanation", "bug"],
            "additionalProperties": False,
        }
        data = await _claude(content, schema, max_tokens=12000)
        data["failed_step"] = (failed or {}).get("name")
        data["generated_at"] = datetime.now(timezone.utc).isoformat()
        data["model"] = AI_MODEL
        await lab.save_explanation(run_id, data)
        return data

    # ------------------------------------------------------------------
    # Test Studio — choose features / write instructions / give an epic → AI plan → Playwright run → AI report
    # ------------------------------------------------------------------

    async def studio_requirements(self, key: str) -> dict:
        """The issue plus its child issues (stories of an epic, sub-tasks of a story) with descriptions."""
        from app.services.env_validation_service import _adf_text
        key = key.strip().upper()
        jira = get_jira_client()
        root = await jira.get(f"/issue/{key}", {"fields": "summary,description,status,issuetype,fixVersions,parent,labels"})
        f = root.get("fields") or {}
        fields = ["summary", "description", "status", "issuetype", "fixVersions"]
        children = []
        for jql in (f'parent = {key} ORDER BY rank', f'"Epic Link" = {key} ORDER BY rank'):
            try:
                children = await jira.search_issues(jql, fields=fields, max_total=80)
            except Exception:
                children = []
            if children:
                break

        def row(i):
            ff = i.get("fields") or {}
            return {"key": i["key"], "summary": ff.get("summary") or "",
                    "type": (ff.get("issuetype") or {}).get("name"), "status": (ff.get("status") or {}).get("name"),
                    "versions": [v["name"] for v in ff.get("fixVersions") or []],
                    "description": _adf_text(ff.get("description"))[:4000]}
        return {"root": row(root), "children": [row(c) for c in children],
                "url": f"{get_settings().jira_base_url}/browse/{key}"}

    async def studio_plan(self, features: list[str], instructions: str = "", issue_key: str = "",
                          allow_writes: bool = False, max_tests: int = 15) -> dict:
        features = [x for x in (features or []) if x in FEATURES_BY_ID]
        if not features and not instructions.strip() and not issue_key.strip():
            raise ValueError("Choose features, write instructions, or give a Jira key")
        max_tests = max(1, min(int(max_tests or 15), 40))
        req_text, reqs = "", None
        if issue_key.strip():
            reqs = await self.studio_requirements(issue_key)
            r = reqs["root"]
            parts = [f"{r['key']} ({r['type']}, {r['status']}): {r['summary']}\n{r['description'][:6000]}"]
            for ch in reqs["children"][:40]:
                parts.append(f"--- {ch['key']} ({ch['type']}, {ch['status']}): {ch['summary']}\n{ch['description'][:1800]}")
            req_text = "JIRA REQUIREMENTS (test these; each acceptance criterion is a requirement):\n" + "\n\n".join(parts)
        feat_text = ""
        if features:
            feat_text = "FEATURES TO TEST (from the product catalog):\n" + "\n".join(
                f"- [{fid}] {FEATURES_BY_ID[fid]['area']} / {FEATURES_BY_ID[fid]['title']}: {FEATURES_BY_ID[fid]['check']}"
                + ("  (needs writes)" if FEATURES_BY_ID[fid].get("writes") else "") for fid in features)
        writes = ("WRITES ARE ALLOWED in this run: tests may create / edit / handle events. Use clearly marked test data "
                  "(e.g. description 'QA-AUTO <timestamp>') and clean up (unhandle) where possible."
                  if allow_writes else
                  "WRITES ARE BLOCKED in this run: every POST/PUT/DELETE except reads returns 418. Do NOT plan automated tests "
                  "that depend on saving; turn them into manual_checks, or test only up to the point of saving "
                  "(e.g. that the button is enabled / validation fires).")
        prompt = f"""You are a senior QA automation engineer for the K1 Classic web client. Build a test plan and an
executable Playwright script for the request below, run against the dev environment.

{req_text}

{feat_text}

{('TESTER INSTRUCTIONS:' + chr(10) + instructions.strip()) if instructions.strip() else ''}

{writes}
At most {max_tests} automated tests. Prioritise P0 (core flows, acceptance criteria) first.

{K1_UI_GUIDE}

{HARNESS_API}

OUTPUT
- requirements: the requirements / acceptance criteria you derived (id like R1, R2 or the Jira AC id; source = Jira key,
  feature id or 'instructions').
- tests: every test case (automated or manual) with requirement_ids, steps, expected. automated=true only when it is in the script.
- script: the BODY of the Playwright script: `await login();` then one `await test('<id>', '<title>', async () => {{ ... }})`
  per automated test (same ids as in tests), each starting with `await k1.home();` so tests are independent.
  Use step() for each meaningful action/check. Assert what the requirement says; use log() to record observed values.
- not_testable: requirements you cannot check in the UI, with the reason.
- manual_checks: anything a person must verify by hand."""
        schema = {
            "type": "object",
            "properties": {
                "summary": {"type": "string"},
                "requirements": {"type": "array", "items": {"type": "object", "properties": {
                    "id": {"type": "string"}, "text": {"type": "string"}, "source": {"type": "string"}},
                    "required": ["id", "text", "source"], "additionalProperties": False}},
                "tests": {"type": "array", "items": {"type": "object", "properties": {
                    "id": {"type": "string"}, "title": {"type": "string"},
                    "requirement_ids": {"type": "array", "items": {"type": "string"}},
                    "priority": {"type": "string", "enum": ["P0", "P1", "P2"]},
                    "automated": {"type": "boolean"}, "needs_writes": {"type": "boolean"},
                    "steps": {"type": "array", "items": {"type": "string"}}, "expected": {"type": "string"}},
                    "required": ["id", "title", "requirement_ids", "priority", "automated", "needs_writes", "steps", "expected"],
                    "additionalProperties": False}},
                "not_testable": {"type": "array", "items": {"type": "object", "properties": {
                    "requirement_id": {"type": "string"}, "reason": {"type": "string"}},
                    "required": ["requirement_id", "reason"], "additionalProperties": False}},
                "manual_checks": {"type": "array", "items": {"type": "string"}},
                "script": {"type": "string"},
            },
            "required": ["summary", "requirements", "tests", "not_testable", "manual_checks", "script"],
            "additionalProperties": False,
        }
        data = await _claude(prompt, schema, max_tokens=64000)
        data["request"] ={"features": features, "instructions": instructions, "issue_key": issue_key.strip().upper() or None,
                           "allow_writes": bool(allow_writes), "max_tests": max_tests}
        if reqs:
            data["jira"] = {"root": {k: v for k, v in reqs["root"].items() if k != "description"},
                            "children": [{k: v for k, v in c.items() if k != "description"} for c in reqs["children"]],
                            "url": reqs["url"]}
        data["generated_at"] = datetime.now(timezone.utc).isoformat()
        data["model"] = AI_MODEL
        name_bits = [data["request"]["issue_key"] or "", (instructions.strip()[:40] if instructions.strip() else ""),
                     (f"{len(features)} features" if features else "")]
        data["name"] = "Studio: " + " · ".join(b for b in name_bits if b)
        return data

    async def studio_report(self, run_id: int) -> dict:
        from app.services.classic_lab_service import get_classic_lab_service
        lab = get_classic_lab_service()
        run = await lab.get_run(run_id)
        if not run:
            raise ValueError(f"No lab run #{run_id}")
        if run["status"] in ("pending", "running"):
            raise ValueError("The run is still in progress")
        res = run.get("result") or {}
        plan = run.get("plan") or {}
        steps = res.get("steps") or []
        lines = []
        for t in res.get("tests") or []:
            lines.append(f"TEST {t['id']} {'PASSED' if t.get('ok') else 'FAILED'} — {t.get('title')} ({t.get('ms')} ms)")
            if t.get("error"):
                lines.append(f"  error: {t['error']}")
            for i in t.get("steps") or []:
                if i < len(steps):
                    s = steps[i]
                    lines.append(f"  {'ok  ' if s.get('ok') else 'FAIL'} {s.get('name')} {('— ' + s['error']) if s.get('error') else ''}")
            for r in (t.get("failedRequests") or [])[:8]:
                lines.append(f"  failed API: {r}")
            for r in (t.get("blockedWrites") or [])[:5]:
                lines.append(f"  write blocked by guard: {r}")
        observed = [l for l in (run.get("log") or "").splitlines() if l.startswith("[lab]") and "step:" not in l][-120:]
        scope = plan.get("scope") or []
        scope_note = (f"\nThis run RE-RAN ONLY tests {', '.join(scope)} (a repair of run #{plan.get('repair_of')}). Report only on "
                      f"those tests and the requirements they cover; mark other requirements not_tested with note 'see run "
                      f"#{plan.get('repair_of')}'.\n") if scope else ""
        prompt_text = f"""A Test Studio run against the K1 Classic dev environment ({run.get('env_url')}) finished with status {run['status']}.{scope_note}
Writes were {'ALLOWED' if res.get('allowWrites') else 'BLOCKED (418) by the QA guard'}.

TEST PLAN:
{json.dumps({k: plan.get(k) for k in ('summary', 'requirements', 'tests', 'not_testable', 'manual_checks')}, ensure_ascii=False)[:30000]}

RESULTS:
{chr(10).join(lines) or '(no tests ran)'}
{('RUN ERROR: ' + res['error']) if res.get('error') else ''}

OBSERVED (log lines from the script):
{chr(10).join(observed)[:8000]}

CONSOLE ERRORS:
{chr(10).join(sorted(set(res.get('console') or []))[:30]) or '(none)'}

Write the QA result report. For every requirement give a status (passed / failed / blocked / not_tested / manual).
Classify every failed test: product_bug (the app is wrong), script_issue (the test was wrong — selector, timing),
environment (dev down, video, data missing), test_data, or blocked_by_guard (needed a write).
Only report bugs you can support with the evidence above. Be concrete and short."""
        content: list = [{"type": "text", "text": prompt_text}]
        imgs = 0
        for t in res.get("tests") or []:
            if t.get("ok") or imgs >= 4:
                continue
            idx = next((i for i in (t.get("steps") or []) if i < len(steps) and not steps[i].get("ok")), None)
            if idx is not None and steps[idx].get("shot"):
                p = lab.screenshot_path(run_id, steps[idx]["shot"])
                if p.exists():
                    import base64 as b64
                    content.append({"type": "text", "text": f"Screenshot when test {t['id']} failed:"})
                    content.append({"type": "image", "source": {"type": "base64", "media_type": "image/png",
                                                                "data": b64.b64encode(p.read_bytes()).decode()}})
                    imgs += 1
        schema = {
            "type": "object",
            "properties": {
                "verdict": {"type": "string", "enum": ["pass", "partial", "fail", "blocked"]},
                "headline": {"type": "string"}, "summary": {"type": "string"},
                "requirements": {"type": "array", "items": {"type": "object", "properties": {
                    "id": {"type": "string"}, "text": {"type": "string"},
                    "status": {"type": "string", "enum": ["passed", "failed", "blocked", "not_tested", "manual"]},
                    "tests": {"type": "array", "items": {"type": "string"}}, "note": {"type": "string"}},
                    "required": ["id", "text", "status", "tests", "note"], "additionalProperties": False}},
                "tests": {"type": "array", "items": {"type": "object", "properties": {
                    "id": {"type": "string"}, "status": {"type": "string", "enum": ["passed", "failed"]},
                    "classification": {"type": "string", "enum": ["ok", "product_bug", "script_issue", "environment",
                                                                  "test_data", "blocked_by_guard"]},
                    "note": {"type": "string"}},
                    "required": ["id", "status", "classification", "note"], "additionalProperties": False}},
                "bugs": {"type": "array", "items": {"type": "object", "properties": {
                    "title": {"type": "string"}, "severity": {"type": "string", "enum": ["critical", "high", "medium", "low"]},
                    "test_id": {"type": "string"}, "steps": {"type": "array", "items": {"type": "string"}},
                    "expected": {"type": "string"}, "actual": {"type": "string"},
                    "evidence": {"type": "array", "items": {"type": "string"}}},
                    "required": ["title", "severity", "test_id", "steps", "expected", "actual", "evidence"],
                    "additionalProperties": False}},
                "next_steps": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["verdict", "headline", "summary", "requirements", "tests", "bugs", "next_steps"],
            "additionalProperties": False,
        }
        data = await _claude(content, schema, max_tokens=12000)
        data["generated_at"] = datetime.now(timezone.utc).isoformat()
        data["model"] = AI_MODEL
        await lab.save_report(run_id, data)
        return data

    async def studio_repair(self, run_id: int, include_all_failed: bool = False) -> dict:
        """Rewrite the failed tests of a run (script issues by default) using what the page really looked like."""
        from app.services.classic_lab_service import get_classic_lab_service
        lab = get_classic_lab_service()
        run = await lab.get_run(run_id)
        if not run:
            raise ValueError(f"No lab run #{run_id}")
        res = run.get("result") or {}
        steps = res.get("steps") or []
        report = res.get("report") or {}
        cls = {t["id"]: t.get("classification") for t in report.get("tests") or []}
        failed = [t for t in res.get("tests") or [] if not t.get("ok")
                  and (include_all_failed or cls.get(t["id"]) in (None, "script_issue"))]
        if not failed:
            raise ValueError("No failed tests to repair (only script issues are repaired unless 'all failed' is chosen)")
        parts, content = [], []
        for t in failed[:8]:
            bad = next((steps[i] for i in t.get("steps") or [] if i < len(steps) and not steps[i].get("ok")), {})
            parts.append(f"TEST {t['id']} — {t['title']}\n  failed step: {bad.get('name')}\n  error: {bad.get('detail') or bad.get('error') or t.get('error')}\n"
                         f"  page url: {bad.get('url')}\n  report note: {next((x['note'] for x in report.get('tests') or [] if x['id'] == t['id']), '')}\n"
                         f"  ACCESSIBILITY OUTLINE AT FAILURE:\n{(bad.get('outline') or '(none)')[:7000]}")
            if bad.get("shot") and len(content) < 8:
                p = lab.screenshot_path(run_id, bad["shot"])
                if p.exists():
                    import base64 as b64
                    content.append({"type": "text", "text": f"Screenshot when {t['id']} failed:"})
                    content.append({"type": "image", "source": {"type": "base64", "media_type": "image/png",
                                                                "data": b64.b64encode(p.read_bytes()).decode()}})
        prompt = f"""These automated tests of the K1 Classic web client failed because of the TEST SCRIPT (wrong selector,
timing, wrong assumption about the UI), not the product. Rewrite ONLY these tests so they test the same thing correctly.

ORIGINAL SCRIPT:
{run.get('script', '')[:20000]}

FAILED TESTS:
{chr(10).join(parts)}

{K1_UI_GUIDE}

{HARNESS_API}

Return a complete script BODY: `await login();` followed by the repaired `await test(...)` blocks only (same ids and titles).
Use the accessibility outline to pick real roles/names/selectors. Do not weaken an assertion just to make it pass —
if the UI really behaves differently from the requirement, keep the assertion and say so in the notes."""
        content.insert(0, {"type": "text", "text": prompt})
        schema = {"type": "object", "properties": {
            "script": {"type": "string"},
            "changes": {"type": "array", "items": {"type": "object", "properties": {
                "test_id": {"type": "string"}, "fix": {"type": "string"}},
                "required": ["test_id", "fix"], "additionalProperties": False}}},
            "required": ["script", "changes"], "additionalProperties": False}
        data = await _claude(content, schema, max_tokens=64000)
        data["repair_of"] = run_id
        data["test_ids"] = [t["id"] for t in failed]
        return data

    # ------------------------------------------------------------------
    # Slack — same as NextGen but with classic channel patterns and KEY_RE
    # ------------------------------------------------------------------

    async def slack_feed(self, days: Optional[int] = None, threads: bool = False) -> dict:
        cfg = await self.hub.get_config(reveal=True)
        sl = cfg["slack"]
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
                raise RuntimeError(f"Slack token rejected: {auth.get('error')}")
            workspace = (auth.get("url") or "").rstrip("/")
            channels, cursor = [], None
            while True:
                resp = await c.get("/conversations.list", params={"types": "public_channel,private_channel",
                                                                  "limit": 1000, "exclude_archived": "true",
                                                                  **({"cursor": cursor} if cursor else {})})
                r = resp.json()
                if not r.get("ok"):
                    raise RuntimeError(f"Slack: {r.get('error')}")
                channels += r.get("channels", [])
                cursor = (r.get("response_metadata") or {}).get("next_cursor")
                if not cursor:
                    break
            bot = auth.get("user") or "bot"

            def matches(ch):
                name = ch["name"].lower()
                return any(fnmatch.fnmatch(name, p) or ch["id"].lower() == p for p in patterns)
            selected = [ch for ch in channels if matches(ch)]
            out = []
            for ch in sorted(selected, key=lambda x: x["name"]):
                if not ch.get("is_member"):
                    out.append({"name": ch["name"], "id": ch["id"], "messages": [], "private": ch.get("is_private"),
                                "error": f"the bot is not a member — /invite @{bot} in #{ch['name']}"})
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
                    msgs.append(msg)
                out.append({"name": ch["name"], "id": ch["id"], "messages": msgs, "private": ch.get("is_private")})
        return {"configured": True, "days": days, "workspace": workspace, "bot": auth.get("user"), "as_user": as_user,
                "patterns": patterns, "channels": out, "hints": hints, "not_member": []}

    async def _slack_msg(self, c, m: dict, workspace: str, channel_id: str) -> dict:
        text = m.get("text") or ""
        return {"ts": m["ts"], "at": datetime.fromtimestamp(float(m["ts"]), timezone.utc).isoformat(),
                "user": await self._slack_user(c, m.get("user") or m.get("bot_id") or ""),
                "text": text[:3000], "replies": m.get("reply_count", 0), "thread": [],
                "link": f"{workspace}/archives/{channel_id}/p{m['ts'].replace('.', '')}" if workspace else None,
                "keys": sorted({f"{a}-{b}" for a, b in KEY_RE.findall(text)}),
                "alerts": sorted({w.lower() for w in ALERT_RE.findall(text)})}

    async def _slack_user(self, c, uid: str) -> str:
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
        if not refs:
            raise ValueError("No messages to summarize")
        snap = await self.hub.snapshot() or {}
        open_bugs = [f"{r['key']} {r['summary']}" for r in snap.get("issues", [])
                     if r["type"] == "Bug" and r["category"] != "done"][:60]
        prompt = f"""You are the QA manager's assistant for K1 Classic (webclient + BFF public-safety platform).
Below are the last {days} days of the K1 Classic Slack channels, threads included.

{chr(10).join(lines)[:150000]}

Open TMT0 bugs: {chr(10).join(open_bugs)}

Compile into one digest: headline + overview, channel summaries, decisions, action items (mark qa_related=true for
QA-relevant items), qa_insights (bugs, risks, deployments, test needs), open questions.
Every item cites the message ids in refs."""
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
        data["done"] = sorted(set(previous.get("done", [])))
        await self.hub._put_setting(SLACK_SUMMARY_KEY, data)
        if notify:
            seen = set(await self.hub._get_setting("classic_slack_actions_seen") or [])
            for it in data["action_items"]:
                ident = re.sub(r"\W+", " ", it["task"].lower()).strip()[:120]
                if it["qa_related"] and ident not in seen:
                    src = (it["sources"] or [{}])[0]
                    await self.hub.notify("warning" if it["priority"] == "high" else "info", "slack",
                                          f"QA action from #{src.get('channel', 'slack')}: {it['task'][:160]}",
                                          f"owner {it['owner'] or '—'} · due {it['due'] or '—'} · {it['priority']}",
                                          src.get("link") or "")
                    seen.add(ident)
            await self.hub._put_setting("classic_slack_actions_seen", sorted(seen)[-2000:])
        return data

    async def last_slack_summary(self) -> Optional[dict]:
        return await self.hub._get_setting(SLACK_SUMMARY_KEY)

    async def mark_action(self, task: str, done: bool) -> dict:
        data = await self.last_slack_summary() or {}
        marks = set(data.get("done", []))
        (marks.add if done else marks.discard)(task)
        data["done"] = sorted(marks)
        await self.hub._put_setting(SLACK_SUMMARY_KEY, data)
        return data

    async def auto_slack_summary(self, every_hours: int = 6) -> None:
        last = await self.last_slack_summary()
        if last and last.get("generated_at"):
            age = datetime.now(timezone.utc) - datetime.fromisoformat(last["generated_at"])
            if age < timedelta(hours=every_hours):
                return
        try:
            await self.slack_summary(days=int(((await self.hub.get_config())["slack"].get("days") or 3)))
        except ValueError:
            pass

    async def slack_scan(self) -> None:
        feed = await self.slack_feed(days=1)
        if not feed.get("configured"):
            return
        seen = set(await self.hub._get_setting("classic_slack_seen") or [])
        fresh = set()
        for ch in feed["channels"]:
            for m in ch.get("messages", []):
                ident = f"{ch.get('id')}:{m['ts']}"
                fresh.add(ident)
                if ident not in seen and seen and (m["alerts"] or m["keys"]):
                    await self.hub.notify("warning" if m["alerts"] else "info", "slack",
                                          f"#{ch['name']} — {m['user']}: {m['text'][:140]}",
                                          f"alerts: {', '.join(m['alerts']) or '-'} · tickets: {', '.join(m['keys']) or '-'}")
        await self.hub._put_setting("classic_slack_seen", sorted(seen | fresh)[-3000:])

    async def test_connectors(self) -> dict:
        cfg = await self.hub.get_config(reveal=True)
        out = {}
        t0 = time.perf_counter()
        env = await self.hub.check_env(cfg, persist=False)
        out["environment"] = {"ok": _env_up(env), "detail": env.get("error") or env.get("url")}
        out["qa_account"] = ({"ok": None, "detail": "no QA account configured"} if env.get("login") is None else
                             {"ok": env["login"].get("ok"), "detail": json.dumps(env["login"])[:300]})
        for which in ("webclient", "bff", "backend"):
            if not (cfg[which].get("path") or cfg[which].get("url")):
                out[f"repo_{which}"] = {"ok": None, "detail": "not configured"}
                continue
            try:
                repo = self.hub._repo_dir(cfg, which)
                from app.services.classic_hub_service import _git
                head = await asyncio.to_thread(_git, repo, "log", "-1", "--format=%h %aI %s",
                                               f"origin/{cfg[which].get('main_branch') or 'main'}")
                out[f"repo_{which}"] = {"ok": True, "detail": f"{repo}: {head.strip()[:120]}"}
            except Exception as exc:
                out[f"repo_{which}"] = {"ok": False, "detail": str(exc)[:300]}
        try:
            from app.jira.client import get_jira_client
            p = await get_jira_client().get(f"/project/{cfg['jira']['project']}")
            out["jira"] = {"ok": True, "detail": f"{p.get('key')} — {p.get('name')}"}
        except Exception as exc:
            out["jira"] = {"ok": False, "detail": str(exc)[:300]}
        slack_token = cfg["slack"].get("user_token") or cfg["slack"].get("token")
        if slack_token:
            try:
                async with httpx.AsyncClient(timeout=20) as c:
                    r = (await c.post("https://slack.com/api/auth.test", headers={"Authorization": f"Bearer {slack_token}"})).json()
                out["slack"] = {"ok": r.get("ok"), "detail": f"{r.get('team')} as {r.get('user')}" if r.get("ok") else r.get("error")}
            except Exception as exc:
                out["slack"] = {"ok": False, "detail": str(exc)[:200]}
        else:
            out["slack"] = {"ok": None, "detail": "no Slack token"}
        s = get_settings()
        out["claude"] = {"ok": bool(s.anthropic_api_key), "detail": AI_MODEL if s.anthropic_api_key else "ANTHROPIC_API_KEY missing"}
        out["took_ms"] = round((time.perf_counter() - t0) * 1000)
        return out


_service: Optional[ClassicAIService] = None


def get_classic_ai_service() -> ClassicAIService:
    global _service
    if _service is None:
        _service = ClassicAIService()
    return _service
