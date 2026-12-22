"""NextGen Epic QA: one epic from ready-for-test to Done.

  scope(epic)   live from Jira: the epic, its children, and every bug that belongs to it (child bugs and bugs
                linked to the epic or to a child). Each item is ready (Inspection), still with dev, or closed. Plus the
                repo tests that belong to the work ("from code"): test files in the commits that name the ticket
                and e2e specs that name it.
  plans         generate with Claude or Grok, then run on k1-ng-dev in the Playwright Lab, one at a time:
                  generated   a Lab script written for a ready ticket
                  from_code   a repo UI/API e2e test, ported to the Lab harness so it runs on k1-ng-dev
                  repo_only   unit / contract tests from the repo: listed with their run command, they run in CI
                Plans are kept (last 20). Bugs and Slack posts are made from the UI, only after a confirm.
"""
import asyncio

import httpx
import logging
import re
from datetime import datetime, timezone
from typing import Optional

from app.config import get_settings
from app.jira.client import get_jira_client
from app.services.nextgen_debugger_skill import prompt_block as debugger_skill_block

logger = logging.getLogger(__name__)

PLANS_KEY = "nextgen_epic_qa_plans"
UI_DIR = "platform/tools/e2e/ui/specs/"
API_DIR = "platform/tools/e2e/api/suites/"
TEST_RE = re.compile(r"(\.spec\.(ts|mjs|js)$|\.test\.(ts|mjs|js)$|\.contract\.ts$|\.verify\.ts$|/tests?/test_[^/]*\.py$|/tools/e2e/.+\.mjs$)")
API_TEST_DIR = "platform/apps/api/src/"
DEV_TESTS_BUDGET = 36000     # characters of developer test code given to the generator
MAX_CODE_PORTS = 12          # repo e2e files ported per plan (the rest are listed)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _stage(status: str, cat: str) -> str:
    if cat == "done":
        return "closed"
    st = (status or "").strip().lower()
    if st == "inspection":
        return "ready"
    return "qa_passed" if st in ("customs", "cleared") else "dev"     # past QA: Customs → Cleared → Done


def _level(path: str) -> str:
    if path.startswith(UI_DIR):
        return "ui-e2e"
    if path.startswith(API_DIR):
        return "api-e2e"
    if path.endswith(".contract.ts"):
        return "contract"
    if path.endswith(".verify.ts"):
        return "api-verify"
    if path.endswith(".py"):
        return "python"
    return "unit"


def _run_cmd(path: str, level: str) -> str:
    if level == "ui-e2e":
        return f"cd platform && pnpm e2e:ui -- {path[len('platform/tools/e2e/ui/'):]}"
    if level == "api-e2e":
        return f"cd platform && pnpm e2e:api -- {path.rsplit('/', 1)[-1]}"
    if level == "python":
        return f"pytest {path}"
    return f"cd platform && pnpm exec jest {path[len('platform/'):] if path.startswith('platform/') else path}"


class NextGenEpicQaService:
    def __init__(self):
        self._plans: Optional[list] = None
        self._bg: set = set()
        self._run_lock = asyncio.Lock()
        self._code_cache: dict = {}      # (ref, keys) → (when, by_key); the git scan takes ~30 s for a big epic

    @property
    def hub(self):
        from app.services.nextgen_hub_service import get_nextgen_hub_service
        return get_nextgen_hub_service()

    @property
    def ai(self):
        from app.services.nextgen_ai_service import get_nextgen_ai_service
        return get_nextgen_ai_service()

    # ------------------------------------------------------------------ which code the tests are built from
    async def code_ref(self, fetch: bool = False) -> dict:
        """The code the tests must match: the exact build running on k1-ng-dev (its git SHA from /api/v1/version) when the
        clone has it, else the deploy branch. fetch=True first updates the clone from GitLab."""
        from app.services.nextgen_hub_service import _git
        cfg = await self.hub.get_config(reveal=True)
        repo = self.hub._repo_dir(cfg)
        dev = f"origin/{cfg['repo'].get('deploy_branch') or 'develop'}"
        fetched, fetch_error = None, None
        if fetch and (repo / ".git").exists():
            try:
                await asyncio.to_thread(_git, repo, "fetch", "--quiet", "--prune", "origin",
                                        token=cfg["repo"].get("token") or "", timeout=240)
                fetched = _now()
            except Exception as exc:
                fetch_error = str(exc)[:200]
                logger.warning("Epic QA: repo fetch failed: %s", exc)
        sha = None
        try:     # live: the build can change between hub refreshes
            async with httpx.AsyncClient(timeout=15, verify=False) as c:
                r = await c.get((cfg["env"].get("url") or "").rstrip("/") + "/api/v1/version")
                if r.status_code == 200:
                    sha = (r.json() or {}).get("gitSha")
        except Exception:
            pass
        if not sha:
            snap = await self.hub.snapshot() or {}
            sha = ((snap.get("env") or {}).get("version") or {}).get("gitSha")

        def resolve():
            info = {"ref": dev, "label": dev, "deployed_sha": sha, "on_build": False, "dev_head": "",
                    "fetched_at": fetched, "fetch_error": fetch_error}
            try:
                info["dev_head"] = _git(repo, "log", "-1", "--format=%h %ad", "--date=short", dev, timeout=20).strip()
            except Exception:
                pass
            if sha:
                try:
                    _git(repo, "cat-file", "-e", f"{sha}^{{commit}}", timeout=20)
                    when = _git(repo, "log", "-1", "--format=%ad", "--date=short", sha, timeout=20).strip()
                    info.update(ref=sha, label=f"build {sha[:9]} on k1-ng-dev ({when})", on_build=True)
                except Exception:
                    info["label"] = f"{dev} (build {sha[:9]} on k1-ng-dev is not in the clone; fetch failed?)"
            return info
        return await asyncio.to_thread(resolve)

    # ------------------------------------------------------------------ scope
    async def scope(self, epic_key: str) -> dict:
        epic_key = epic_key.strip().upper()
        jira = get_jira_client()
        base = get_settings().jira_base_url
        fields = ["summary", "status", "issuetype", "assignee", "priority", "issuelinks", "fixVersions", "updated"]
        epic, children = await asyncio.gather(
            jira.get(f"/issue/{epic_key}", {"fields": ",".join(fields)}),
            jira.search_issues(f'parent = "{epic_key}" ORDER BY key', fields=fields, max_total=500))
        ef = epic.get("fields") or {}
        if ((ef.get("issuetype") or {}).get("name") or "").lower() != "epic":
            raise ValueError(f"{epic_key} is not an Epic")

        def row(i, relation):
            f = i.get("fields") or {}
            st = f.get("status") or {}
            cat = (st.get("statusCategory") or {}).get("key") or ""
            return {"key": i["key"], "summary": f.get("summary") or "", "type": (f.get("issuetype") or {}).get("name") or "",
                    "status": st.get("name") or "", "category": cat, "stage": _stage(st.get("name"), cat),
                    "assignee": (f.get("assignee") or {}).get("displayName") or "",
                    "priority": (f.get("priority") or {}).get("name") or "", "relation": relation}

        items: dict[str, dict] = {}
        for c in children:
            items[c["key"]] = row(c, "child")
        # bugs linked to the epic or to one of its children (not already a child)
        linked: dict[str, str] = {}
        for owner in [epic] + children:
            for l in (owner.get("fields") or {}).get("issuelinks") or []:
                o = l.get("outwardIssue") or l.get("inwardIssue") or {}
                if ((o.get("fields") or {}).get("issuetype") or {}).get("name", "").lower() == "bug" \
                        and o.get("key") and o["key"] not in items and o["key"] != epic_key:
                    linked.setdefault(o["key"], owner["key"])
        if linked:
            got = await jira.search_issues(f"key in ({','.join(linked)})", fields=fields, max_total=300)
            for g in got:
                items[g["key"]] = row(g, f"linked to {linked[g['key']]}")
        rows = sorted(items.values(), key=lambda r: ({"ready": 0, "dev": 1, "qa_passed": 2, "closed": 3}[r["stage"]], r["key"]))
        work = [r for r in rows if r["type"].lower() != "bug"]
        bugs = [r for r in rows if r["type"].lower() == "bug"]

        code = await self._code_tests([r["key"] for r in rows])
        for r in rows:
            r["code_tests"] = code["by_key"].get(r["key"], [])
        st = ef.get("status") or {}
        return {
            "epic": {"key": epic["key"], "summary": ef.get("summary") or "", "status": st.get("name") or "",
                     "category": (st.get("statusCategory") or {}).get("key") or "",
                     "versions": [v["name"] for v in ef.get("fixVersions") or []], "url": f"{base}/browse/{epic['key']}"},
            "work": work, "bugs": bugs,
            "counts": {"work": len(work), "work_ready": sum(1 for r in work if r["stage"] == "ready"),
                       "work_dev": sum(1 for r in work if r["stage"] == "dev"),
                       "work_closed": sum(1 for r in work if r["stage"] in ("closed", "qa_passed")),
                       "bugs": len(bugs), "bugs_ready": sum(1 for r in bugs if r["stage"] == "ready"),
                       "bugs_dev": sum(1 for r in bugs if r["stage"] == "dev"),
                       "bugs_closed": sum(1 for r in bugs if r["stage"] in ("closed", "qa_passed"))},
            "code_tests": code["files"], "repo_available": code["available"], "repo_ref": code["label"],
            "jira_base": base,
        }

    async def dev_tests_block(self, key: str, text: str = "", ref: Optional[str] = None) -> str:
        """The developer's own tests, which pass in CI on this build: the generator copies their routes, selectors,
        payload shapes and steps instead of guessing (L-023…L-026).
          1. tests tied to the ticket: test files of the commits that name it, and e2e files that name it;
          2. API verify / HTTP tests of the resources the ticket talks about (saved views, organisations, tours…)."""
        from app.services.nextgen_hub_service import _git
        try:
            cfg = await self.hub.get_config(reveal=True)
            repo = self.hub._repo_dir(cfg)
            ref = ref or (await self.code_ref())["ref"]
            tied = [f["path"] for f in (await self._code_tests([key]))["files"]]
        except Exception as exc:
            logger.warning("dev tests for %s unavailable: %s", key, exc)
            return ""

        def pick():
            words = {w.rstrip("s") for w in re.findall(r"[a-z]{4,}", re.sub(r"[_\-]", " ", (text or "").lower()))}
            try:
                api_tests = [p for p in _git(repo, "ls-tree", "-r", "--name-only", ref, "--", API_TEST_DIR, timeout=60).splitlines()
                             if p.endswith((".verify.ts", ".http.spec.ts"))]
            except Exception:
                api_tests = []
            scored = []
            for p in api_tests:
                toks = {t.rstrip("s") for t in re.split(r"[-./]", p.rsplit("/", 1)[-1].lower()) if len(t) >= 4}
                toks -= {"http", "verify", "spec"}
                hit = len(toks & words)
                if hit:
                    scored.append((-hit, p))
            resource = [p for _, p in sorted(scored)[:4]]
            order = lambda p: (0 if "/tools/e2e/" in p else 1 if p.endswith((".verify.ts", ".http.spec.ts")) else 2, p)
            files = sorted(dict.fromkeys(tied), key=order) + [p for p in resource if p not in tied]
            out, size = [], 0
            for p in files:
                if size >= DEV_TESTS_BUDGET:
                    out.append(f"(more developer tests not shown: {p} …)")
                    break
                try:
                    body = _git(repo, "show", f"{ref}:{p}", timeout=30)
                except Exception:
                    continue
                room = min(12000, DEV_TESTS_BUDGET - size)
                why = "tied to the ticket" if p in tied else "API tests of a resource the ticket uses"
                out.append(f"--- {p} ({why}){' — first ' + str(room) + ' chars' if len(body) > room else ''}\n{body[:room]}")
                size += min(len(body), room)
            return out

        parts = await asyncio.to_thread(pick)
        if not parts:
            return ""
        return ("\nDEVELOPER TESTS (they pass in CI on this build — COPY from them: the page URLs, the selectors and accessible "
                "names (e.g. getByRole('alert'), button names, combobox labels), the request payload shapes (e.g. "
                "layout.scaling is an array with one entry per cell) and the setup they use (e.g. create organisations UNDER "
                "the existing root: a root organisation cannot be created). Reproduce what they assert, on the real "
                "environment, through the harness API):\n" + "\n\n".join(parts) + "\n")

    async def _code_tests(self, keys: list[str]) -> dict:
        """Repo tests that belong to these tickets: test files in commits naming the ticket (also by its old KNG key)
        on the deployed branch, plus e2e files that name the ticket in their text."""
        from app.services.nextgen_hub_service import KEYMAP_KEY, _git
        cfg = await self.hub.get_config(reveal=True)
        repo = self.hub._repo_dir(cfg)
        cr = await self.code_ref()
        ref = cr["ref"]
        if not (repo / ".git").exists() or not keys:
            return {"available": False, "ref": ref, "label": cr["label"], "by_key": {}, "files": []}
        keymap = await self.hub._get_setting(KEYMAP_KEY) or {}
        old_of: dict[str, list[str]] = {}
        for old, new in keymap.items():
            if new:
                old_of.setdefault(new, []).append(old)

        def scan():
            by_key: dict[str, set] = {}
            try:
                existing = set(_git(repo, "ls-tree", "-r", "--name-only", ref, timeout=60).splitlines())
            except Exception:
                existing = set()
            for k in keys:
                args = ["log", ref, "--name-only", "--format=", "-i", "-E"]
                for name in [k] + old_of.get(k, []):
                    args += ["--grep", f"{name}([^0-9]|$)"]       # K1NG-12 must not match K1NG-123
                try:
                    out = _git(repo, *args, timeout=60)
                except Exception:
                    out = ""
                files = {f.strip() for f in out.splitlines() if f.strip() and TEST_RE.search("/" + f.strip())}
                try:
                    hits = _git(repo, "grep", "-l", "-w", "-e", k, ref, "--", "platform/tools/e2e", timeout=60)
                    files |= {h.split(":", 1)[1] for h in hits.splitlines() if ":" in h}
                except Exception:
                    pass
                files = {f for f in files if not existing or f in existing}
                if files:
                    by_key[k] = files
            return by_key

        ck = (ref, tuple(sorted(keys)))
        hit = self._code_cache.get(ck)
        if hit and (datetime.now(timezone.utc) - hit[0]).total_seconds() < 900:
            by_key = hit[1]
        else:
            by_key = await asyncio.to_thread(scan)
            self._code_cache[ck] = (datetime.now(timezone.utc), by_key)
        files: dict[str, dict] = {}
        for k, fs in by_key.items():
            for f in fs:
                lv = _level(f)
                e = files.setdefault(f, {"path": f, "level": lv, "keys": [], "runnable": lv in ("ui-e2e", "api-e2e"),
                                         "run": _run_cmd(f, lv)})
                e["keys"].append(k)
        order = {"ui-e2e": 0, "api-e2e": 1, "contract": 2, "unit": 3, "python": 4}
        flist = sorted(files.values(), key=lambda e: (order.get(e["level"], 9), e["path"]))
        return {"available": True, "ref": ref, "label": cr["label"], "files": flist,
                "by_key": {k: sorted(v) for k, v in by_key.items()}}

    # ------------------------------------------------------------------ porting a repo test to the Lab
    async def port_code_test(self, path: str, keys: list[str], provider: str, allow_writes: bool = False,
                             ref: Optional[str] = None) -> dict:
        from app.services.nextgen_hub_service import _git
        from app.services.nextgen_ai_service import DEEP_EFFORT, _LAB_BODY_HELP, _claude, _grok
        cfg = await self.hub.get_config(reveal=True)
        repo = self.hub._repo_dir(cfg)
        ref = ref or (await self.code_ref())["ref"]
        text = await asyncio.to_thread(_git, repo, "show", f"{ref}:{path}", timeout=60)
        prompt = f"""This is an automated test from the K1-NG monorepo ({path}, branch {ref}). It was written for a private
local test stack (seeded database, fixtures, page objects). Port it so it runs against the shared K1-NG dev environment
as {_LAB_BODY_HELP}

Rules for the port — ADAPT, do not give up:
- One step() per repo test, with the SAME title as the repo test (prefix 'from code: '), in the same order.
- Keep each test's intent and assertions. Replace fixtures / page objects with plain Playwright on the real UI and api().
- Seeding helpers (createX, createManyX, seeded cameras…): {"create the data through api() with real routes from the list below, named 'QA-HUB <timestamp>', and delete it at the end of the same step (try/finally)" if allow_writes else "this run is READ-ONLY (writes are blocked): check the same behaviour on the data that already exists (read the list through api() first, then assert the UI shows it the same way); if nothing exists, log it and pass the step with a note rather than fail"}.
- Other users / permissions (asUser): check what the QA account itself is allowed to see and do; note the rest in 'skipped'.
- Mocked responses (page.route) are allowed in the Lab — page.route works there — keep them when they make the test independent of data.
- Only skip a test that really needs what a shared environment cannot give: fault injection on the server, a fake clock,
  a mock VMS, a 10k-camera estate, flags it pins itself. List each skipped test with the reason.
- Tickets this test belongs to: {', '.join(keys)}.
- Keep the script compact (shared helpers at the top, no repeated boilerplate); stay under ~350 lines.
{await self.ai.api_block(ref)}
{debugger_skill_block()}
REPO TEST
{text[:80000]}{chr(10) + "(FILE TRUNCATED at 80000 chars: list the tests you did not see in skipped)" if len(text) > 80000 else ""}"""
        schema = {"type": "object", "properties": {
            "script": {"type": "string"}, "explanation": {"type": "string"},
            "ported": {"type": "array", "items": {"type": "string"}},
            "skipped": {"type": "array", "items": {"type": "object", "properties": {
                "test": {"type": "string"}, "reason": {"type": "string"}}, "required": ["test", "reason"],
                "additionalProperties": False}}},
            "required": ["script", "explanation", "ported", "skipped"], "additionalProperties": False}
        if provider == "grok" and cfg["grok"].get("api_key"):
            data = await _grok(cfg, prompt, schema, temperature=0.2,
                               system="You are a senior QA automation engineer porting repo tests to a Playwright harness.")
            for k, d in (("script", ""), ("explanation", ""), ("ported", []), ("skipped", [])):
                data.setdefault(k, d)
            if not str(data["script"]).strip() and not data["skipped"]:
                raise RuntimeError("Grok returned no script")
        else:
            try:
                data = await _claude(prompt, schema, max_tokens=64000, effort=DEEP_EFFORT)
            except RuntimeError as exc:
                if "max_tokens" not in str(exc):
                    raise
                # a very big file: port the most important tests compactly, list the rest as skipped
                data = await _claude(prompt + "\n\nYOUR PREVIOUS ANSWER WAS TOO LONG AND CUT OFF. Port at most the 8 most important "
                                     "tests, as compactly as possible (under 250 lines); list every other test in 'skipped' with "
                                     "the reason 'not ported: file too large for one run, split it'.", schema, max_tokens=64000, effort=DEEP_EFFORT)
        return data

    # ------------------------------------------------------------------ bug reproduction (the k1-core debugger method)
    async def repro_context(self, key: str, with_images: bool = False) -> dict:
        """Everything needed to reproduce a bug before testing it: the ticket (description, comments, attachments,
        status history), the fix commits in the repo (and whether each is on the deploy branch and in the build that
        runs on k1-ng-dev), the fix diff, and the developer's own tests. Cached 10 min per key."""
        from app.services.env_validation_service import _adf_text
        from app.services.nextgen_hub_service import KEYMAP_KEY, _git
        key = key.strip().upper()
        cache = getattr(self, "_repro_cache", None)
        if cache is None:
            cache = self._repro_cache = {}
        hit = cache.get(key)
        if hit and (datetime.now(timezone.utc) - hit[0]).total_seconds() < 600 and (hit[1].get("_images") is not None or not with_images):
            return hit[1]
        jira = get_jira_client()
        base = get_settings().jira_base_url
        data = await jira.get(f"/issue/{key}", {"fields": "summary,description,status,issuetype,priority,comment,attachment,"
                                                          "issuelinks,created,updated", "expand": "changelog"})
        f = data.get("fields") or {}
        comments = [{"n": i + 1, "date": (c.get("created") or "")[:10], "text": _adf_text(c.get("body"))[:2500]}
                    for i, c in enumerate(((f.get("comment") or {}).get("comments") or [])[-15:])]
        atts = [{"name": a.get("filename"), "mime": a.get("mimeType"), "size": a.get("size"), "url": a.get("content"),
                 "date": (a.get("created") or "")[:10]} for a in f.get("attachment") or []]
        history = []
        for h in (data.get("changelog") or {}).get("histories") or []:
            for it in h.get("items") or []:
                if it.get("field") == "status":
                    history.append({"date": (h.get("created") or "")[:16].replace("T", " "),
                                    "from": it.get("fromString"), "to": it.get("toString")})
        history.sort(key=lambda x: x["date"])
        ticket = {"key": data["key"], "summary": f.get("summary") or "", "type": (f.get("issuetype") or {}).get("name"),
                  "status": (f.get("status") or {}).get("name"), "priority": (f.get("priority") or {}).get("name"),
                  "description": _adf_text(f.get("description"))[:8000], "comments": comments, "attachments": atts,
                  "history": history, "created": (f.get("created") or "")[:10], "url": f"{base}/browse/{data['key']}"}

        cfg = await self.hub.get_config(reveal=True)
        repo = self.hub._repo_dir(cfg)
        ref = f"origin/{cfg['repo'].get('deploy_branch') or 'develop'}"
        deployed_sha = (await self.code_ref())["deployed_sha"]
        web = re.sub(r"(https?://)[^@/]+@", r"\1", (cfg["repo"].get("url") or "")).removesuffix(".git")
        keymap = await self.hub._get_setting(KEYMAP_KEY) or {}
        names = [key] + [old for old, new in keymap.items() if new == key]

        def scan():
            fix = {"commits": [], "diff": "", "deployed_sha": deployed_sha, "ref": ref, "state": "unknown", "dev_tests": []}
            if not (repo / ".git").exists():
                fix["state"] = "repo unavailable"
                return fix
            args = ["log", "--remotes", "--no-merges", "--format=%H|%ad|%s", "--date=short", "-i", "-E", "-n", "15"]
            for n in names:
                args += ["--grep", f"{n}([^0-9]|$)"]
            try:
                lines = [l for l in _git(repo, *args, timeout=90).splitlines() if "|" in l]
            except Exception:
                lines = []
            try:
                fix["clone_head"] = _git(repo, "log", "-1", "--format=%h %ad", "--date=short", ref, timeout=20).strip()
            except Exception:
                fix["clone_head"] = ""
            dep_known = False
            if deployed_sha:
                try:
                    _git(repo, "cat-file", "-e", f"{deployed_sha}^{{commit}}", timeout=20); dep_known = True
                except Exception:
                    pass

            def anc(a, b):
                try:
                    _git(repo, "merge-base", "--is-ancestor", a, b, timeout=30); return True
                except Exception:
                    return False
            total = 0
            for l in lines:
                sha, date, subject = l.split("|", 2)
                try:
                    files = [x for x in _git(repo, "show", "--format=", "--name-only", sha, timeout=30).splitlines() if x.strip()]
                except Exception:
                    files = []
                c = {"sha": sha, "short": sha[:9], "date": date, "subject": subject[:200], "files": files[:40],
                     "on_deploy_branch": anc(sha, ref), "deployed": anc(sha, deployed_sha) if dep_known else None,
                     "url": f"{web}/-/commit/{sha}" if web else ""}
                if not c["on_deploy_branch"]:
                    try:
                        c["branches"] = [b.strip() for b in _git(repo, "branch", "-r", "--contains", sha, timeout=30).splitlines()][:5]
                    except Exception:
                        c["branches"] = []
                fix["commits"].append(c)
                fix["dev_tests"] += [x for x in files if TEST_RE.search("/" + x)]
                if total < 20000:
                    try:
                        patch = _git(repo, "show", "--format=", "-U3", sha, "--", ".", ":(exclude)*lock*", ":(exclude)*.snap",
                                     ":(exclude)*openapi.json", timeout=60)
                    except Exception:
                        patch = ""
                    chunk = f"\n=== commit {sha[:9]} {date} {subject[:120]}\n{patch[:9000]}"
                    fix["diff"] += chunk; total += len(chunk)
            fix["dev_tests"] = sorted(set(fix["dev_tests"]))
            cs = fix["commits"]
            if not cs:
                fix["state"] = "no fix commit"
            elif not any(c["on_deploy_branch"] for c in cs):
                fix["state"] = "not merged to " + ref.split("/", 1)[1]
            elif not dep_known:
                fix["state"] = "merged (deployed build unknown)"
                fix["stale_clone"] = bool(deployed_sha)
            elif all(c["deployed"] for c in cs if c["on_deploy_branch"]):
                fix["state"] = "deployed"
            elif any(c["deployed"] for c in cs):
                fix["state"] = "partly deployed"
            else:
                fix["state"] = "merged, not deployed"
            return fix

        fix = await asyncio.to_thread(scan)
        out = {"ticket": ticket, "fix": fix, "_images": None}
        if with_images:     # the reporter's screenshots, for Claude (max 3 images, ≤ 3 MB)
            imgs = []
            client = await jira._get_client()
            for a in atts:
                if len(imgs) >= 3 or not (a["mime"] or "").startswith("image/") or (a["size"] or 0) > 3_000_000 \
                        or a["mime"] not in ("image/png", "image/jpeg", "image/gif", "image/webp"):
                    continue
                try:
                    r = await client.get(a["url"], follow_redirects=True, headers={"Accept": "*/*"})
                    if r.status_code == 200:
                        imgs.append({"name": a["name"], "mime": a["mime"], "data": r.content})
                except Exception as exc:
                    logger.warning("Attachment %s of %s unavailable: %s", a["name"], key, exc)
            out["_images"] = imgs
        cache[key] = (datetime.now(timezone.utc), out)
        return out

    @staticmethod
    def repro_public(ctx: dict) -> dict:
        """The context without the diff and image bytes, for the UI and the plan item."""
        fix = {k: v for k, v in ctx["fix"].items() if k != "diff"}
        return {"ticket": ctx["ticket"], "fix": fix}

    async def repro_script(self, key: str, provider: str) -> dict:
        """Debugger method on a bug: reproduce the reported steps first, find the root cause from the fix, then a test
        that replays the ORIGINAL reproduction and fails, with the observed values, if the bug is still there."""
        import base64
        from app.services.nextgen_ai_service import _claude_script, _grok
        ctx = await self.repro_context(key, with_images=(provider != "grok"))
        t, fix = ctx["ticket"], ctx["fix"]
        ux = self.hub.ux_context(t["key"])
        commits = "\n".join(f"- {c['short']} {c['date']} {c['subject']} | on {fix['ref']}: {c['on_deploy_branch']} | in the build "
                            f"on k1-ng-dev: {c['deployed']} | files: {', '.join(c['files'][:12])}" for c in fix["commits"]) or "(none found)"
        comments = "\n".join(f"[comment {c['n']}, {c['date']}] {c['text']}" for c in t["comments"]) or "(none)"
        history = " → ".join(f"{h['to']} ({h['date']})" for h in t["history"]) or "(none)"
        prompt = f"""You are reproducing a reported BUG of the K1-NG web app the way a debugger does: reproduce first, follow the
evidence to the root cause, then capture it in a test that FAILS for the right reason while the bug is present.
R&D moved this bug to "{t['status']}", saying it is fixed. Your test must prove or disprove that on k1-ng-dev.

BUG {t['key']} ({t['priority']}): {t['summary']}
DESCRIPTION (the reporter's reproduction steps, expected and actual):
{t['description'] or '(empty)'}

COMMENTS (R&D often writes here what they changed, or how the bug really reproduces):
{comments}

STATUS HISTORY: {history}
ATTACHMENTS: {', '.join(a['name'] for a in t['attachments']) or '(none)'}{' — the image attachments are included above.' if ctx.get('_images') else ''}
{f"UX REFERENCE (agreed acceptance criteria):{chr(10)}{ux[:4000]}{chr(10)}" if ux else ''}
FIX COMMITS IN THE REPO (state: {fix['state']}; build on k1-ng-dev = {(fix['deployed_sha'] or 'unknown')[:9]}):
{commits}

DEVELOPER TESTS ADDED WITH THE FIX: {', '.join(fix['dev_tests']) or '(none)'}

FIX DIFF (defines the intended behaviour after the fix — use its real routes, field names, messages and limits):
{fix['diff'][:18000] or '(no diff available)'}
{await self.ai.api_block()}
{await self.dev_tests_block(t['key'], f"{t['summary']} {t['description'] or ''} {' '.join(fix['dev_tests'])}")}
{debugger_skill_block()}
METHOD — do all of these (the skill above in short; its lessons apply):
1. repro_steps: the exact steps, inputs and preconditions that triggered the bug, each citing its source
   (description / comment N / attachment / fix diff). Prefer the reporter's steps; complete them from the diff.
2. Root cause: from the diff, what was wrong and where (file), and at which layer the fix lives (ui / api / both).
3. Script (Lab harness BODY, no imports, no browser launch): page, context, login(), open(route), step(name, fn),
   expect.visible/text/ok, api(method, path, body?) → {{status, ok, headers, body}}, whoami() → {{userId, tenantId, email}}, log(), CFG.url.
   - The FIRST line must be: await step('Sign in', () => login());
   - Replay the ORIGINAL reproduction steps, at the layer the fix changed (api() for a server fix, the real UI
     for a web fix, both when the user-visible behaviour matters). Name steps 'Repro 1: …', 'Repro 2: …'.
   - The last step is 'Verify fix: <expected behaviour>'. Every expect.ok message MUST start with
     'BUG STILL REPRODUCES:' and include the ACTUAL value observed (status code, body field, text on screen),
     e.g. expect.ok(r.status >= 400, `BUG STILL REPRODUCES: 1-step tour saved, got ${{r.status}} ${{JSON.stringify(r.body).slice(0,200)}}`).
   - Only the bug itself may say 'BUG STILL REPRODUCES'. When the environment lacks data the repro needs (no PTZ camera,
     no preset…) throw 'SETUP: <what is missing>'. When api() returns blocked:true / status 418 (read-only run) throw
     'BLOCKED: <the write that was needed>'. Never report those as the bug.
   - log() the key observed values so the run log is evidence.
   - Angular SPA with open SSE streams: never wait for 'networkidle'; prefer getByRole/getByText/getByLabel.
   - Data you create is named 'QA-HUB <timestamp>' and deleted in a final 'Cleanup' step (try/finally).
   - Do NOT weaken the check to make it pass, and do NOT test something else than the reported bug.
4. confidence (0-1) that the script reproduces the reported bug; below 0.6 list hypotheses (what is unclear and
   what would confirm it) and put what you could not automate in manual_checks."""
        schema = {"type": "object", "properties": {
            "script": {"type": "string"}, "explanation": {"type": "string"},
            "repro_steps": {"type": "array", "items": {"type": "object", "properties": {
                "step": {"type": "string"}, "source": {"type": "string"}}, "required": ["step", "source"], "additionalProperties": False}},
            "bug_behaviour": {"type": "string"}, "expected_after_fix": {"type": "string"},
            "root_cause": {"type": "string"}, "fix_layer": {"type": "string", "enum": ["ui", "api", "both", "unknown"]},
            "confidence": {"type": "number"}, "hypotheses": {"type": "array", "items": {"type": "string"}},
            "manual_checks": {"type": "array", "items": {"type": "string"}}},
            "required": ["script", "explanation", "repro_steps", "bug_behaviour", "expected_after_fix", "root_cause",
                         "fix_layer", "confidence", "hypotheses", "manual_checks"], "additionalProperties": False}
        cfg = await self.hub.get_config(reveal=True)
        if provider == "grok" and cfg["grok"].get("api_key"):
            data = await _grok(cfg, prompt, schema, temperature=0.2,
                               system="You are a senior QA engineer reproducing reported bugs with Playwright, evidence first.")
            for k, d in (("explanation", ""), ("repro_steps", []), ("bug_behaviour", ""), ("expected_after_fix", ""),
                         ("root_cause", ""), ("fix_layer", "unknown"), ("confidence", 0), ("hypotheses", []), ("manual_checks", [])):
                data.setdefault(k, d)
            if not str(data.get("script") or "").strip():
                raise RuntimeError("Grok returned no script")
        else:
            content = []
            for im in ctx.get("_images") or []:
                content.append({"type": "text", "text": f"Attachment {im['name']} (from the bug report):"})
                content.append({"type": "image", "source": {"type": "base64", "media_type": im["mime"],
                                                            "data": base64.b64encode(im["data"]).decode()}})
            content.append({"type": "text", "text": prompt})
            data = await _claude_script(content if len(content) > 1 else prompt, schema)
        data["context"] = self.repro_public(ctx)
        return data

    # ------------------------------------------------------------------ plans
    async def _all(self) -> list:
        if self._plans is None:
            self._plans = await self.hub._get_setting(PLANS_KEY) or []
            self._lock = asyncio.Lock()
            for p in self._plans:          # a restart interrupted these
                for it in p["items"]:
                    if it.get("state") in ("queued", "generating"):
                        it["state"] = "error"; it["error"] = "Interrupted by a server restart"
                    elif it.get("state") == "reviewing":      # the script exists: keep it, unreviewed
                        it["state"] = "ready"
                        it["review"] = {"changed": False, "findings": [], "error": "interrupted by a server restart"}
                    if it.get("run_state") in ("queued", "running"):
                        it["run_state"] = it["run_state"] if it.get("run_id") else None
                    af = it.get("autofix")
                    if af and af.get("state") in ("queued", "running"):
                        af.update({"state": "error", "phase": "error", "error": "Interrupted by a server restart: start Auto-fix again"})
        return self._plans

    async def _save(self):
        await self.hub._put_setting(PLANS_KEY, (self._plans or [])[:20])

    async def _plan(self, pid: int) -> dict:
        p = next((x for x in await self._all() if x["id"] == pid), None)
        if not p:
            raise ValueError(f"No epic QA plan #{pid}")
        return p

    def _spawn(self, coro):
        t = asyncio.create_task(coro)
        self._bg.add(t)
        t.add_done_callback(self._bg.discard)

    async def create_plan(self, epic_key: str, provider: str, keys: list[str], code_files: list[str],
                          run: bool, allow_writes: bool, deep: bool = True) -> dict:
        provider = "grok" if provider == "grok" else "claude"
        cr = await self.code_ref(fetch=True)          # tests are built from the code that actually runs on k1-ng-dev
        sc = await self.scope(epic_key)
        rows = {r["key"]: r for r in sc["work"] + sc["bugs"]}
        keys = [k.upper() for k in keys if k.upper() in rows]
        files = {f["path"]: f for f in sc["code_tests"]}
        code_files = [f for f in code_files if f in files]
        if not keys and not code_files:
            raise ValueError("Choose at least one ticket or repo test")
        items = []
        for k in keys:
            r = rows[k]
            items.append({"kind": "generated", "keys": [k], "title": f"{k} — {r['summary'][:120]}", "type": r["type"],
                          "status": r["status"], "state": "queued"})
        ported = 0
        for f in code_files:
            e = files[f]
            runnable = e["runnable"] and ported < MAX_CODE_PORTS
            ported += 1 if runnable else 0
            items.append({"kind": "from_code" if runnable else "repo_only", "keys": e["keys"], "path": f,
                          "level": e["level"], "run_cmd": e["run"], "title": f.rsplit("/", 1)[-1],
                          "state": "queued" if runnable else "listed"})
        for i, it in enumerate(items):
            it.update({"i": i, "script": None, "explanation": "", "manual_checks": [], "skipped": [], "error": None,
                       "run_id": None, "run_state": "queued" if run and it["state"] == "queued" else None})
        plans = await self._all()
        pid = max([p["id"] for p in plans], default=0) + 1
        p = {"id": pid, "epic": sc["epic"], "provider": provider, "allow_writes": bool(allow_writes), "code_ref": cr,
             "deep": bool(deep),
             "created_at": _now(), "finished_at": None, "items": items,
             "scope_counts": sc["counts"],
             "bugs_not_ready": [{k: b[k] for k in ("key", "summary", "status", "relation")} for b in sc["bugs"] if b["stage"] == "dev"],
             "work_not_ready": [{k: w[k] for k in ("key", "summary", "status")} for w in sc["work"] if w["stage"] == "dev"]}
        plans.insert(0, p)
        await self._save()
        self._spawn(self._go(pid, generate=True, run=run))
        return p

    async def run_plan(self, pid: int, only: Optional[list] = None, allow_writes: Optional[bool] = None) -> dict:
        p = await self._plan(pid)
        if allow_writes is not None and only is None:
            p["allow_writes"] = bool(allow_writes)
        n = 0
        for it in p["items"]:
            if (only is None or it["i"] in only) and it.get("script") and it.get("run_state") not in ("queued", "running"):
                it["run_state"] = "queued"; it["run_id"] = None; n += 1
                if only is not None and allow_writes is not None:     # a per-test choice, e.g. re-run one blocked test with writes
                    it["allow_writes"] = bool(allow_writes)
        if not n:
            raise ValueError("Nothing to run: no test has a script yet")
        p["finished_at"] = None
        await self._save()
        self._spawn(self._go(pid, generate=False, run=True))
        return p

    async def set_item_writes(self, pid: int, i: int, allow_writes: Optional[bool]) -> dict:
        """Mark one test to always run with writes allowed (True), always read-only (False), or follow the plan (None).
        Every later run of it (Run all, Re-run failed, Run again) uses this."""
        p = await self._plan(pid)
        it = next((x for x in p["items"] if x["i"] == i), None)
        if not it or it["kind"] == "repo_only":
            raise ValueError("This item does not run on the environment")
        if allow_writes is None:
            it.pop("allow_writes", None)
        else:
            it["allow_writes"] = bool(allow_writes)
        await self._save()
        return p

    async def regenerate(self, pid: int, i: int) -> dict:
        p = await self._plan(pid)
        it = next((x for x in p["items"] if x["i"] == i), None)
        if not it or it["kind"] == "repo_only":
            raise ValueError("This item cannot be generated")
        if it.get("run_state") in ("queued", "running") or it.get("state") == "generating":
            raise ValueError("This item is busy")
        it.update({"state": "queued", "script": None, "error": None, "run_state": None, "run_id": None, "repro": None})
        await self._save()
        self._spawn(self._go(pid, generate=True, run=False))
        return p

    async def _go(self, pid: int, generate: bool, run: bool):
        from app.services.nextgen_lab_service import get_nextgen_lab_service
        p = await self._plan(pid)
        lab = get_nextgen_lab_service()
        sem_gen, sem_run = asyncio.Semaphore(3), self._run_lock   # one Lab run at a time across plans: one QA account

        async def one(it):
            if generate and it["state"] == "queued":
                async with sem_gen:
                    it["state"] = "generating"; await self._save()
                    try:
                        if it["kind"] == "generated" and (it.get("type") or "").lower() == "bug":
                            d = await self.repro_script(it["keys"][0], p["provider"])
                            it["script"] = d.get("script") or ""
                            it["explanation"] = d.get("explanation") or ""
                            it["manual_checks"] = d.get("manual_checks") or []
                            it["repro"] = {k: d.get(k) for k in ("repro_steps", "bug_behaviour", "expected_after_fix",
                                                                  "root_cause", "fix_layer", "confidence", "hypotheses", "context")}
                        elif it["kind"] == "generated":
                            d = await self.ai.lab_script(it["keys"][0], p["provider"])
                            it["script"] = d.get("script") or ""
                            it["explanation"] = d.get("explanation") or ""
                            it["manual_checks"] = d.get("manual_checks") or []
                        else:
                            d = await self.port_code_test(it["path"], it["keys"], p["provider"], bool(it.get("allow_writes", p.get("allow_writes"))),
                                                          ref=(p.get("code_ref") or {}).get("ref"))
                            it["script"] = d.get("script") or ""
                            it["explanation"] = d.get("explanation") or ""
                            it["skipped"] = d.get("skipped") or []
                            it["ported"] = d.get("ported") or []
                        if not (it["script"] or "").strip():
                            raise RuntimeError("Nothing in this test can run on the shared environment" if it.get("skipped") else "No script returned")
                        if p.get("deep", True):          # deep mode: review the script against the evidence first
                            it["state"] = "reviewing"; await self._save()
                            try:
                                rv = await self._review_script(p, it)
                                if rv.get("changed") and (rv.get("script") or "").strip():
                                    it["script"] = rv["script"]
                                it["review"] = {"changed": bool(rv.get("changed")), "findings": (rv.get("findings") or [])[:15], "at": _now()}
                            except Exception as exc:     # the unreviewed script still runs
                                it["review"] = {"changed": False, "findings": [], "error": str(exc)[:300], "at": _now()}
                        it["state"] = "ready"
                    except Exception as exc:
                        it["state"] = "error"; it["error"] = str(exc)[:500]
                        if it.get("run_state") == "queued":
                            it["run_state"] = None
                    await self._save()
            if run and it.get("run_state") == "queued":
                if not it.get("script"):
                    it["run_state"] = None; await self._save(); return
                await self._run_item(pid, p, it)
                # deep mode: a failure goes straight into the debugger loop, so the plan ends with verdicts
                if p.get("deep", True) and it.get("run_state") in ("failed", "error") and it.get("script"):
                    it["autofix"] = {"state": "queued", "max": 3, "attempts": [], "conclusion": None, "phase": "waiting",
                                     "started_at": _now(), "start_run_id": it.get("run_id"), "original_script": it.get("script"),
                                     "auto": True}
                    await self._save()
                    await self._autofix_one(pid, p, it)
                elif p.get("deep", True) and it.get("run_state") == "passed":
                    is_bug = it["kind"] == "generated" and (it.get("type") or "").lower() == "bug"
                    it["autofix"] = {"state": "done", "max": 3, "attempts": [], "phase": "done", "started_at": _now(), "auto": True,
                                     "conclusion": {"result": "NOT_REPRODUCED" if is_bug else "PASS",
                                                    "reason": "The reproduction no longer reproduces on the build: the bug looks fixed."
                                                    if is_bug else "Every check passed on the environment.",
                                                    "evidence": [], "next_step": f"Move {it['keys'][0]} on in Jira." if it.get("keys") else "",
                                                    "run_id": it.get("run_id"), "attempts": 0, "at": _now()}}
                    await self._save()

        # generation in parallel; runs strictly in item order
        await asyncio.gather(*(one(it) for it in p["items"]))
        p["finished_at"] = _now()
        await self._save()

    async def _run_item(self, pid: int, p: dict, it: dict, note: str = ""):
        """Run one item's script on the environment (one Lab run at a time: one QA account) and wait for the result."""
        from app.services.nextgen_lab_service import get_nextgen_lab_service
        lab = get_nextgen_lab_service()
        async with self._run_lock:
            try:
                cfg = await self.hub.get_config(reveal=True)
                label = "Generated" if it["kind"] == "generated" else "From code"
                r = await lab.create_run(f"Epic QA #{pid} · {label}{note} · {it['title'][:120]}", it["script"], cfg,
                                         issue_key=it["keys"][0] if it["keys"] else p["epic"]["key"], kind="epicqa",
                                         allow_writes=None if it.get("allow_writes", p.get("allow_writes")) else False)
                it["run_id"] = r["id"]; it["run_state"] = "running"; await self._save()
                for _ in range(400):           # up to ~20 min per test
                    await asyncio.sleep(3)
                    rr = await lab.get_run(r["id"])
                    if rr and rr["status"] not in ("pending", "running"):
                        it["run_state"] = rr["status"]
                        res = rr.get("result") or {}
                        steps = res.get("steps") or []
                        it["steps"] = len(steps); it["steps_ok"] = sum(1 for s in steps if s.get("ok"))
                        it["failed_steps"] = [{"name": s.get("name"), "error": (s.get("error") or "")[:300]}
                                              for s in steps if not s.get("ok")][:5]
                        if res.get("error") and not it["failed_steps"]:
                            it["failed_steps"] = [{"name": "(run)", "error": str(res["error"])[:300]}]
                        break
                else:
                    it["run_state"] = "error"
            except Exception as exc:
                it["run_state"] = "error"; it["error"] = f"Run: {str(exc)[:300]}"
            await self._save()

    # ------------------------------------------------------------------ auto-fix & conclude (the debugger loop, in the hub)
    async def autofix(self, pid: int, i: Optional[int] = None, max_attempts: int = 3) -> dict:
        """Start the loop for one test (i) or for every failed test of the plan (i=None), one after the other."""
        p = await self._plan(pid)
        targets = [x for x in p["items"] if x["kind"] != "repo_only" and x.get("script")
                   and (x["i"] == i if i is not None else x.get("run_state") in ("failed", "error"))]
        if not targets:
            raise ValueError("Nothing to fix: no failed test with a script" if i is None else "This test has no script yet")
        busy = [x for x in targets if (x.get("autofix") or {}).get("state") == "running"
                or x.get("run_state") in ("queued", "running") or x.get("state") == "generating"]
        if busy:
            raise ValueError(f"Busy: {busy[0]['title'][:60]}")
        n = max(1, min(int(max_attempts or 3), 5))
        for x in targets:
            x["autofix"] = {"state": "queued", "max": n, "attempts": [], "conclusion": None, "phase": "waiting",
                            "started_at": _now(), "start_run_id": x.get("run_id"), "original_script": x.get("script")}
        await self._save()

        async def loop_all():
            for x in targets:
                await self._autofix_one(pid, p, x)
        self._spawn(loop_all())
        return p

    async def _autofix_one(self, pid: int, p: dict, it: dict):
        from app.services.nextgen_lab_service import get_nextgen_lab_service
        from app.services.nextgen_debugger_skill import propose
        lab = get_nextgen_lab_service()
        af = it["autofix"]
        af["state"] = "running"
        is_bug = it["kind"] == "generated" and (it.get("type") or "").lower() == "bug"

        def conclude(result: str, reason: str, evidence=None, next_step: str = ""):
            af["conclusion"] = {"result": result, "reason": reason, "evidence": evidence or [], "next_step": next_step,
                                "run_id": it.get("run_id"), "attempts": len([a for a in af["attempts"] if a.get("change")]),
                                "at": _now()}
            af["state"] = "done"; af["phase"] = "done"

        try:
            if not it.get("run_id") or it.get("run_state") not in ("passed", "failed", "error"):
                af["phase"] = "running the current script"; await self._save()
                await self._run_item(pid, p, it, " · auto-fix")
            fixes = 0
            while True:
                if it.get("run_state") == "passed":
                    conclude("NOT_REPRODUCED" if is_bug else "PASS",
                             (f"The reproduction no longer reproduces on the build: the bug looks fixed."
                              if is_bug else "Every check passed on the environment.")
                             + (f" It passed after {fixes} script fix(es) by the debugger." if fixes else ""),
                             next_step=f"Move {it['keys'][0]} on in Jira." if it.get("keys") else "")
                    break
                rr = await lab.get_run(it["run_id"])
                res = (rr or {}).get("result") or {}
                blocked = res.get("blockedWrites") or []
                if blocked and not it.get("allow_writes", p.get("allow_writes")):
                    conclude("CANNOT_TEST", "The test needs to write data (create, change, delete) and this test runs read-only.",
                             [f"blocked: {b}" for b in blocked[:5]], "Pin '✎ writes' on this test, then run Auto-fix again.")
                    break
                af["phase"] = f"analysing run #{it['run_id']} (attempt {fixes + 1} of {af['max']})"; await self._save()
                d = await self._diagnose(p, it, rr, af["attempts"], is_bug, last_try=fixes >= af["max"])
                att = {"n": len(af["attempts"]) + 1, "run_id": it["run_id"], "decision": d["decision"], "summary": d["summary"],
                       "evidence": d["evidence"][:8], "root_cause": d["root_cause"], "confidence": d["confidence"],
                       "change": "", "at": _now()}
                les = d.get("lesson") or {}
                if les.get("worth_learning"):
                    rec = propose({**les, "source": f"{it['keys'][0] if it['keys'] else ''} auto-fix run #{it['run_id']}"},
                                  run_id=it["run_id"], issue_key=it["keys"][0] if it["keys"] else None)
                    att["lesson_id"] = rec and rec["id"]
                af["attempts"].append(att)
                if d["decision"] == "fix_script" and fixes < af["max"] and (d.get("fixed_script") or "").strip():
                    fixes += 1
                    att["change"] = d.get("change_summary") or "script corrected"
                    it["script"] = d["fixed_script"]
                    af["phase"] = f"running fix {fixes} of {af['max']}"; await self._save()
                    await self._run_item(pid, p, it, f" · auto-fix {fixes}")
                    continue
                if d["decision"] == "product_failure":
                    conclude("BUG_REPRODUCES" if is_bug else "FAIL", d["summary"], d["evidence"],
                             "Open a bug / reopen the ticket with this evidence." if is_bug else "File a bug with this evidence.")
                elif d["decision"] == "cannot_test":
                    conclude("CANNOT_TEST", d.get("blocker") or d["summary"], d["evidence"],
                             d.get("next_step") or "Check it by hand.")
                else:
                    conclude("INCONCLUSIVE", (d["summary"] + (f" Stopped after {fixes} fix attempt(s)." if fixes else "")),
                             d["evidence"], d.get("next_step") or "Look at the evidence, or check it by hand.")
                break
        except Exception as exc:
            logger.exception("auto-fix failed")
            af["state"] = "error"; af["phase"] = "error"; af["error"] = str(exc)[:400]
        await self._save()

    async def _ticket_ctx(self, it: dict, is_bug: bool) -> tuple:
        """(key, ticket text, fix text, words for finding developer tests) for the deep prompts."""
        key = it["keys"][0] if it.get("keys") else ""
        ticket, fix_txt, text = "", "", it.get("title", "")
        if not key:
            return key, ticket, fix_txt, text
        try:
            dd = await self.hub.issue_detail(key)
            ticket = f"TICKET {dd['key']} ({dd['type']}, {dd.get('status', '')}): {dd['summary']}\n{(dd.get('description') or '')[:5000]}\n"
            text = f"{dd['summary']} {(dd.get('description') or '')[:3000]}"
            ux = self.hub.ux_context(dd["key"])
            if ux:
                ticket += f"\nUX REFERENCE (acceptance criteria):\n{ux[:5000]}\n"
        except Exception as exc:
            ticket = f"(ticket {key} could not be read: {exc})\n"
        if is_bug:
            try:
                rc = await self.repro_context(key)
                fx = rc["fix"]
                fix_txt = (f"FIX STATE: {fx['state']} (build on the environment {(fx['deployed_sha'] or '?')[:9]})\n"
                           + "\n".join(f"- {c['short']} {c['subject']} | merged {c['on_deploy_branch']} | deployed {c['deployed']}"
                                       for c in fx["commits"]) + f"\nFIX DIFF (excerpt):\n{fx['diff'][:8000]}\n")
                text += " " + " ".join(fx.get("dev_tests") or [])
            except Exception as exc:
                fix_txt = f"(fix context unavailable: {exc})\n"
        return key, ticket, fix_txt, text

    async def _review_script(self, p: dict, it: dict) -> dict:
        """Deep mode, before the first run: check the new script against the evidence (contract, web routes,
        developer tests, the skill's lessons) and correct every guess, so the first run already tests the right way."""
        from app.services.nextgen_ai_service import _claude_script
        is_bug = it["kind"] == "generated" and (it.get("type") or "").lower() == "bug"
        key, ticket, fix_txt, text = await self._ticket_ctx(it, is_bug)
        prompt = f"""You are the NextGen debugger reviewing a freshly written Playwright Lab script BEFORE its first run on k1-ng-dev.
Most first-run failures are guesses: a page URL derived from an API path, a CSS class instead of the role/name the
developer tests use, a payload shape, a field name (`id` vs `cameraId`), a setup rule (root organisation, membership
before sharing), a missing whoami(), a cleanup order. Check EVERY route, selector, request body, response field and
setup step of the script against the evidence below, and correct each one that the evidence contradicts or does not
support. Keep the test's intent, its steps, the 'Verify fix' / acceptance checks and their strictness; never weaken
or remove a check. If the script is already right, return it unchanged with changed=false.

{ticket}
{fix_txt}
TEST: {it.get('title')} ({'bug reproduction' if is_bug else it['kind']} test) · this run {'MAY write' if it.get('allow_writes', p.get('allow_writes')) else 'is READ-ONLY (writes are blocked; a needed write must throw BLOCKED:)'}

SCRIPT TO REVIEW:
{(it.get('script') or '')[:30000]}
{await self.ai.api_block()}
{await self.dev_tests_block(key, text) if key else ''}
{debugger_skill_block()}
findings: one entry per problem found: what was wrong, what you changed, and the evidence (file / contract line / lesson id)."""
        schema = {"type": "object", "properties": {
            "script": {"type": "string"}, "changed": {"type": "boolean"},
            "findings": {"type": "array", "items": {"type": "object", "properties": {
                "issue": {"type": "string"}, "fix": {"type": "string"}, "source": {"type": "string"}},
                "required": ["issue", "fix", "source"], "additionalProperties": False}}},
            "required": ["script", "changed", "findings"], "additionalProperties": False}
        return await _claude_script(prompt, schema)

    async def _diagnose(self, p: dict, it: dict, run: dict, attempts: list, is_bug: bool, last_try: bool) -> dict:
        """One debugger pass over a failed run: what failed and why, with the developer tests, the API contract, the
        web routes, the skill and every earlier attempt. Returns a decision and, for a script fault, the corrected script."""
        from app.services.nextgen_ai_service import LESSON_SCHEMA, _claude_script
        res = (run or {}).get("result") or {}
        steps = res.get("steps") or []
        failed = next((s for s in steps if not s.get("ok")), {}) or {}
        key, ticket, fix_txt, text = await self._ticket_ctx(it, is_bug)
        calls ="\n".join(f"[{c.get('step') or '-'}] {c.get('m')} {c.get('p')} -> {c.get('s')}{' (BLOCKED)' if c.get('blocked') else ''}"
                          f" · req {(c.get('req') or '-')[:300]} · res {(c.get('res') or '')[:500]}" for c in (res.get('apiCalls') or [])[-25:])
        history = "\n".join(f"Attempt {a['n']} (run #{a['run_id']}): decided {a['decision']}: {a['summary']} | cause: {a['root_cause']}"
                            f"{' | changed: ' + a['change'] if a.get('change') else ''}" for a in attempts) or "(none: this is the first look)"
        prompt = f"""You are the NextGen debugger inside the QA Dashboard, closing the loop on ONE failing test without a human:
diagnose the failed run, and either FIX THE SCRIPT so it checks the right thing correctly, or CONCLUDE.

{ticket}
{fix_txt}
TEST: {it.get('title')} ({'bug reproduction' if is_bug else it['kind']} test)

RUN #{run.get('id')} — status {run.get('status')}
STEPS:
{chr(10).join(f"  {'OK  ' if s.get('ok') else 'FAIL'} {s.get('name')} ({s.get('kind', '')}) {s.get('url', '')}" for s in steps) or '  (none)'}
FAILED STEP: {failed.get('name', '(none — outside a step)')}
ERROR: {(failed.get('detail') or failed.get('error') or res.get('error') or '(none)')[:2500]}
PAGE AT FAILURE: {failed.get('url', '')}
PAGES VISITED: {', '.join(x.get('url', '') for x in (res.get('pages') or [])[:30])}
PAGE OUTLINE AT FAILURE (accessibility tree):
{(failed.get('outline') or '(not captured)')[:6000]}
API CALLS (step · method path -> status · request · response):
{calls or '(none)'}
BLOCKED WRITES: {', '.join((res.get('blockedWrites') or [])[:8]) or '(none)'}
CONSOLE ERRORS: {'; '.join(sorted(set(res.get('console') or []))[:15]) or '(none)'}
LOG (tail):
{(run.get('log') or '')[-4000:]}

CURRENT SCRIPT:
{(it.get('script') or '')[:30000]}

EARLIER ATTEMPTS IN THIS LOOP (never repeat a fix that already failed; change approach):
{history}
{await self.ai.api_block()}
{await self.dev_tests_block(key, text) if key else ''}
{debugger_skill_block()}
DECIDE exactly one:
- fix_script: the failure is the TEST's fault (wrong route, selector, payload, setup rule, field name, assumption,
  timing, missing membership…). Return the FULL corrected script body in fixed_script. Keep: the first line
  `await step('Sign in', () => login());`, the reproduction steps, the 'Verify fix' / acceptance checks and their
  strictness. NEVER weaken, skip or delete a check to make it pass, never assert something else than the ticket.
  Fix every problem you can see, not only the first. change_summary says what changed and why (with the evidence).
- product_failure: the test reached the real check, its preconditions were met, the check is right (it matches the
  developer tests / the fix / the acceptance criteria) and the PRODUCT answered wrong. For a bug this means the bug
  still reproduces. Quote the observed vs expected values.
- cannot_test: a precondition cannot be met on this environment with this account and the harness: a second account
  with fewer rights, data that does not exist and cannot be created, the fix not deployed, an external system.
  blocker says what is missing; next_step what a person should do.
- inconclusive: the evidence is not enough to decide{', and THIS WAS THE LAST TRY: do not choose fix_script' if last_try else ''}.
Choose fix_script only when you have a concrete correction grounded in the evidence (contract, developer tests,
outline, API responses). Choose product_failure only with high confidence. lesson: a reusable rule when the failure
was the test's / environment's fault and the skill's lessons do not already cover it."""
        schema = {"type": "object", "properties": {
            "decision": {"type": "string", "enum": ["fix_script", "product_failure", "cannot_test", "inconclusive"]},
            "summary": {"type": "string"}, "root_cause": {"type": "string"},
            "evidence": {"type": "array", "items": {"type": "string"}},
            "confidence": {"type": "number"},
            "fixed_script": {"type": "string"}, "change_summary": {"type": "string"},
            "blocker": {"type": "string"}, "next_step": {"type": "string"},
            "lesson": LESSON_SCHEMA},
            "required": ["decision", "summary", "root_cause", "evidence", "confidence", "fixed_script", "change_summary",
                         "blocker", "next_step", "lesson"], "additionalProperties": False}
        d = await _claude_script(prompt, schema)
        if last_try and d.get("decision") == "fix_script":
            d["decision"] = "inconclusive"
        return d

    async def _with_bugs(self, p: dict) -> dict:
        from app.services.nextgen_lab_service import get_nextgen_lab_service
        lab = get_nextgen_lab_service()
        for it in p["items"]:
            if it.get("run_id") and it.get("run_state") in ("failed", "error"):
                rr = await lab.get_run(it["run_id"])
                it["bug"] = ((rr or {}).get("result") or {}).get("bug_filed")
        return p

    async def list_plans(self, epic_key: Optional[str] = None) -> list:
        out = []
        for p in await self._all():
            if epic_key and p["epic"]["key"] != epic_key.upper():
                continue
            its = p["items"]
            out.append({"id": p["id"], "epic": p["epic"], "provider": p["provider"], "created_at": p["created_at"],
                        "finished_at": p.get("finished_at"), "total": len(its),
                        "runnable": sum(1 for i in its if i["kind"] != "repo_only"),
                        "busy": any(i["state"] in ("queued", "generating", "reviewing") or i.get("run_state") in ("queued", "running")
                                    or (i.get("autofix") or {}).get("state") in ("queued", "running") for i in its),
                        "passed": sum(1 for i in its if i.get("run_state") == "passed"),
                        "failed": sum(1 for i in its if i.get("run_state") in ("failed", "error"))})
        return out

    async def get_plan(self, pid: int) -> dict:
        return await self._with_bugs(await self._plan(pid))

    async def delete_plan(self, pid: int) -> dict:
        self._plans = [p for p in await self._all() if p["id"] != pid]
        await self._save()
        return {"ok": True}


_service: Optional[NextGenEpicQaService] = None


def get_nextgen_epic_qa_service() -> NextGenEpicQaService:
    global _service
    if _service is None:
        _service = NextGenEpicQaService()
    return _service
