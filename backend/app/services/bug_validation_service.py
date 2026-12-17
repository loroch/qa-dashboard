"""
Bug Validation (classic K1 — web client + BFF).

One "case" = one bug under investigation: a Jira key and/or the logs, screenshots and notes
the user adds. Analysis (background):
  1. read the Jira bug (description, comments, attachments — images and logs are downloaded)
  2. digest the logs (error lines, head/tail) and pull deterministic search terms (API paths,
     exception names, file names) + AI-proposed terms (identifiers, UI labels, i18n keys)
  3. search the code with `git grep` on the release branch of both repos (no checkout — the
     user's working trees are never touched); Hebrew/Spanish UI text is mapped to i18n keys
  4. read the fix history: commits/branches naming the bug key and whether they are contained
     in the release branch; recent commits touching the suspected files
  5. Claude (with the screenshots): root cause with file references, fixed-in-branch verdict,
     proposed solution, validation options and a Playwright script for the environment
Then: chat inside the case (each question triggers a fresh code search), run the script on a
predefined environment (shared Playwright harness, kind="bugval") and let the AI judge the run.
"""
import asyncio
import base64
import json
import logging
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import httpx
from sqlalchemy import select

from app.config import get_settings
from app.database.db import AppSettingORM, BugValidationCaseORM, get_session_factory
from app.jira.client import get_jira_client

logger = logging.getLogger(__name__)

SETTINGS_KEY = "bugval_settings"
MASK = "••••••••"
DATA_DIR = Path(__file__).parent.parent.parent / "data" / "bug_validation"
IMAGE_EXT = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp"}
LOG_EXT = {".log", ".txt", ".json", ".csv", ".xml", ".har", ".out", ".err", ".md", ".yaml", ".yml", ".ini", ".config"}
MAX_IMAGE = 3_500_000
REPO_INFO = {
    "webclient": "Angular web client (TypeScript): src/app/** components, services, stores; translations in src/assets/i18n/*.json; "
                 "talks to the BFF over /api/v1/* and websockets",
    "bff": "Node.js BFF (Express): app/** routes, controllers, models (MongoDB config collections), proxies to the C-Insight "
           ".NET backend (not cloned) and pushes websocket events; logs '[API] [METHOD] /api/v1/... - status (ms)'",
}
ERR_RE = re.compile(r"error|exception|fail|fatal|warn|traceback|timeout|refused|denied|undefined|null reference|"
                    r"\b[45]\d\d\b|cannot|unable", re.I)
API_RE = re.compile(r"/api/v\d+/[A-Za-z0-9_\-/{}:.]+")
EXC_RE = re.compile(r"\b[A-Z][A-Za-z]{3,}(?:Error|Exception)\b")
FILE_RE = re.compile(r"\b[\w\-]+\.(?:component|service|controller|route|routes|model|module|pipe|directive|store|effects|"
                     r"reducer|guard|interceptor|helper|util|utils)\.(?:ts|js)\b")
EXCLUDES = [":(exclude)*.min.js", ":(exclude)package-lock.json", ":(exclude)*.map", ":(exclude)*.svg",
            ":(exclude)dist/*", ":(exclude)*.lock", ":(exclude)*.pdf", ":(exclude)*.png", ":(exclude)*.jpg"]
GENERIC_TERMS = {"error", "the", "and", "data", "list", "value", "item", "name", "type", "page", "true", "false", "null"}


def _now():
    return datetime.now(timezone.utc)


def _iso(d):
    return d.isoformat() if d else None


def _loads(s, default):
    try:
        return json.loads(s) if s else default
    except ValueError:
        return default


def _git(path: str, args: list[str], token: str = "", timeout: int = 60) -> tuple[int, str, str]:
    cmd = ["git", "-C", path, "-c", "core.quotepath=off"]
    if token:
        cmd += ["-c", "http.extraHeader=Authorization: Basic " + base64.b64encode(f"oauth2:{token}".encode()).decode()]
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"}
    try:
        r = subprocess.run(cmd + args, capture_output=True, timeout=timeout, env=env)
    except subprocess.TimeoutExpired:
        return 124, "", f"git {' '.join(args[:2])} timed out after {timeout}s"
    except FileNotFoundError:
        return 127, "", "git is not installed"
    return r.returncode, r.stdout.decode("utf-8", "replace"), r.stderr.decode("utf-8", "replace")


def _safe_name(name: str) -> str:
    name = re.sub(r"[^\w.\-() ]+", "_", os.path.basename(name or "file"))[:120]
    return name or "file"


def _kind(name: str) -> str:
    ext = os.path.splitext(name.lower())[1]
    if ext in IMAGE_EXT:
        return "image"
    if ext in LOG_EXT or not ext:
        return "log"
    return "other"


def _digest_log(text: str, limit: int = 20000) -> str:
    lines = text.splitlines()
    if len(text) <= limit:
        return text
    errs = [f"{i + 1}: {l[:400]}" for i, l in enumerate(lines) if ERR_RE.search(l)][:200]
    head = "\n".join(l[:400] for l in lines[:40])
    tail = "\n".join(l[:400] for l in lines[-120:])
    out = f"[{len(lines)} lines — head, matching error lines, tail]\n--- head\n{head}\n--- error/warn lines\n" + \
          "\n".join(errs) + f"\n--- tail\n{tail}"
    return out[:limit]


async def _claude(content, schema: Optional[dict] = None, max_tokens: int = 12000, system: str = ""):
    import anthropic
    from app.services.env_validation_service import AI_MODEL
    s = get_settings()
    if not s.anthropic_api_key:
        raise ValueError("ANTHROPIC_API_KEY is not set")
    client = anthropic.AsyncAnthropic(api_key=s.anthropic_api_key)
    kw = {"model": AI_MODEL, "max_tokens": max_tokens, "messages": [{"role": "user", "content": content}]}
    if system:
        kw["system"] = system
    if schema:
        kw["output_config"] = {"format": {"type": "json_schema", "schema": schema}}
    # Streamed so large outputs (long Playwright scripts) are allowed — the SDK refuses big non-streaming requests.
    async with client.messages.stream(**kw) as stream:
        msg = await stream.get_final_message()
    if msg.stop_reason == "refusal":
        raise RuntimeError("The model declined this request")
    if msg.stop_reason == "max_tokens":
        raise RuntimeError(f"The answer was cut off — it needed more than {max_tokens} output tokens")
    text = next((b.text for b in msg.content if getattr(b, "type", "") == "text"), "")
    return json.loads(text or "{}") if schema else text


HARNESS_HELP = """The script BODY runs inside an async function (no imports, no browser launch). Available:
  page, context            Playwright page/context, already open (ignoreHTTPSErrors)
  login()                  signs in with the environment's QA account on its login page (call it first)
  open(route)              navigate to CFG.url + route and wait until the page rendered (never use 'networkidle')
  step(name, async fn)     named, timed, screenshotted step — throws on failure; wrap optional checks in try/catch
  expect.visible(selector), expect.text(words), expect.ok(condition, message)
  log(...)                 console line;   CFG.url  environment base URL (no trailing slash)
Classic K1 web client: Angular SPA; the UI language may be Hebrew (RTL) or Spanish — prefer navigating by clicking the
menu labels visible in the screenshots (page.getByText(label, { exact: true })) and getByRole/getByText over CSS.
To call the BFF API with the logged-in session use page.evaluate(async () => (await fetch('/api/v1/...')).status) or
read responses with page.waitForResponse(r => r.url().includes('/api/v1/...')). Read-only checks unless the bug needs data:
then create data named 'QA-BV <timestamp>' and remove it in a final step. Keep it under 120 lines."""


class BugValidationService:
    def __init__(self):
        self._tasks: set = set()
        self.running: set[int] = set()

    # ------------------------------------------------------------------ settings
    def _defaults(self) -> dict:
        s = get_settings()
        return {
            "repos": {
                "webclient": {"name": "Web client (Angular)", "path": s.classic_webclient_path,
                              "url": "https://gitlab.com/promad-cad-all/cityshob.frontend.webclient.git"},
                "bff": {"name": "BFF / backend (Node)", "path": s.classic_bff_path,
                        "url": "https://gitlab.com/promad-cad-all/cityshob.frontend.bff.git"},
            },
            "gitlab_token": s.classic_gitlab_token,
            "branch": s.classic_branch,
            "jira_project": "TMT0",
            "environments": [],
            "default_env": "",
        }

    async def _get(self, key):
        async with get_session_factory()() as session:
            row = await session.get(AppSettingORM, key)
            return _loads(row.value, None) if row and row.value else None

    async def _put(self, key, value):
        async with get_session_factory()() as session:
            row = await session.get(AppSettingORM, key)
            if row:
                row.value = json.dumps(value, default=str)
            else:
                session.add(AppSettingORM(key=key, value=json.dumps(value, default=str)))
            await session.commit()

    async def _seed_envs(self) -> list[dict]:
        """First environment comes from the Validation Portal profile (same staging account)."""
        try:
            from app.services.env_validation_service import get_env_validation_service
            p = await get_env_validation_service().get_profile(reveal=True)
            web = p.get("web") or {}
            if web.get("url"):
                return [{"id": "staging", "name": p.get("name") or "Staging", "url": web["url"].rstrip("/"),
                         "user": web.get("user") or "", "password": web.get("password") or "",
                         "login_path": "/auth/login", "version": "", "notes": "Seeded from the Validation Portal profile"}]
        except Exception as exc:
            logger.warning("Bug validation: could not seed environments: %s", exc)
        return []

    async def get_config(self, reveal: bool = False) -> dict:
        cfg = self._defaults()
        stored = await self._get(SETTINGS_KEY) or {}
        for k, v in stored.items():
            if k == "repos" and isinstance(v, dict):
                for rid, r in v.items():
                    cfg["repos"].setdefault(rid, {}).update({kk: vv for kk, vv in (r or {}).items() if vv is not None})
            elif v is not None:
                cfg[k] = v
        if not cfg["environments"]:
            cfg["environments"] = await self._seed_envs()
        if not cfg.get("default_env") and cfg["environments"]:
            cfg["default_env"] = cfg["environments"][0]["id"]
        if not reveal:
            cfg = json.loads(json.dumps(cfg))
            if cfg.get("gitlab_token"):
                cfg["gitlab_token"] = MASK
            for e in cfg["environments"]:
                if e.get("password"):
                    e["password"] = MASK
        return cfg

    async def save_config(self, incoming: dict) -> dict:
        current = await self.get_config(reveal=True)
        if incoming.get("gitlab_token") == MASK:
            incoming["gitlab_token"] = current.get("gitlab_token", "")
        old = {e["id"]: e for e in current.get("environments", [])}
        envs = []
        for i, e in enumerate(incoming.get("environments") or current.get("environments", [])):
            e = dict(e)
            e["id"] = re.sub(r"[^\w\-]+", "-", (e.get("id") or e.get("name") or f"env{i}").strip().lower())[:40] or f"env{i}"
            if e.get("password") == MASK:
                e["password"] = (old.get(e["id"]) or {}).get("password", "")
            e["url"] = (e.get("url") or "").strip().rstrip("/")
            envs.append(e)
        incoming["environments"] = envs
        merged = {**current, **{k: v for k, v in incoming.items() if v is not None}}
        await self._put(SETTINGS_KEY, merged)
        return await self.get_config()

    async def _env(self, env_id: Optional[str]) -> dict:
        cfg = await self.get_config(reveal=True)
        env = next((e for e in cfg["environments"] if e["id"] == (env_id or cfg.get("default_env"))), None)
        if not env:
            raise ValueError(f"No environment '{env_id}' — add it in the Environments section")
        return env

    # ------------------------------------------------------------------ repositories
    def _repo_path(self, cfg: dict, rid: str) -> Optional[str]:
        s = get_settings()
        default = {"webclient": s.classic_webclient_path, "bff": s.classic_bff_path}.get(rid)
        for p in [(cfg["repos"].get(rid) or {}).get("path"), default]:
            if p and (Path(p) / ".git").exists():
                return p
        return None

    async def repo_status(self) -> dict:
        cfg = await self.get_config(reveal=True)
        branch = cfg["branch"]

        def one(rid):
            path = self._repo_path(cfg, rid)
            info = {"id": rid, "name": cfg["repos"][rid].get("name"), "path": path, "branch": branch}
            if not path:
                info["error"] = f"No git clone found at {cfg['repos'][rid].get('path')}"
                return info
            fh = Path(path) / ".git" / "FETCH_HEAD"
            info["last_fetch"] = datetime.fromtimestamp(fh.stat().st_mtime, timezone.utc).isoformat() if fh.exists() else None
            rc, out, _ = _git(path, ["log", "-1", "--format=%h%x1f%cI%x1f%s", f"origin/{branch}"])
            if rc == 0 and out.strip():
                h, d, subj = out.strip().split("\x1f", 2)
                info["head"] = {"sha": h, "date": d, "subject": subj}
            else:
                info["error"] = f"origin/{branch} not found — fetch, or pick another branch"
            rc, out, _ = _git(path, ["for-each-ref", "--sort=-committerdate", "--count=40",
                                     "--format=%(refname:short)%09%(committerdate:short)", "refs/remotes/origin"])
            info["branches"] = [{"name": l.split("\t")[0].removeprefix("origin/"), "date": l.split("\t")[1]}
                                for l in out.splitlines() if "\t" in l and not l.endswith("/HEAD")]
            return info
        repos = await asyncio.gather(*[asyncio.to_thread(one, rid) for rid in cfg["repos"]])
        return {"branch": branch, "repos": list(repos), "token": bool(cfg.get("gitlab_token"))}

    async def fetch(self) -> dict:
        cfg = await self.get_config(reveal=True)
        out = {}
        for rid in cfg["repos"]:
            path = self._repo_path(cfg, rid)
            if not path:
                out[rid] = {"ok": False, "detail": "no clone"}
                continue
            rc, _, err = await asyncio.to_thread(_git, path, ["fetch", "origin", "--prune", "--quiet"], cfg.get("gitlab_token", ""), 240)
            hint = "" if rc == 0 else (" — the saved GitLab sign-in expired: add a GitLab token in Settings, or run "
                                       "'git fetch' in that folder in your own terminal" if "Username" in err or "prompt" in err else "")
            out[rid] = {"ok": rc == 0, "detail": "fetched" if rc == 0 else (err.strip().splitlines() or ["failed"])[-1][:300] + hint}
        return {"fetch": out, **(await self.repo_status())}

    def _grep(self, path: str, ref: str, term: str, max_hits: int = 25) -> list[dict]:
        rc, out, _ = _git(path, ["grep", "-n", "-I", "-i", "-F", "--max-count=8", "-e", term, ref, "--", ".", *EXCLUDES], timeout=60)
        hits = []
        for line in out.splitlines():
            parts = line.split(":", 3)          # ref:path:line:text  (ref contains '/', not ':')
            if len(parts) == 4 and parts[2].isdigit():
                hits.append({"path": parts[1], "line": int(parts[2]), "text": parts[3].strip()[:300]})
            if len(hits) >= max_hits:
                break
        return hits

    def _code_search(self, cfg: dict, branch: str, terms: list[dict], budget: int = 45000, max_files: int = 14) -> dict:
        """terms: [{term, repo}] → hits, ranked files with numbered snippets."""
        hits: list[dict] = []
        seen_terms = set()
        queue = list(terms)
        derived = 0
        while queue:
            t = queue.pop(0)
            term = (t.get("term") or "").strip()
            if len(term) < 3 or term.lower() in GENERIC_TERMS or term.lower() in seen_terms:
                continue
            seen_terms.add(term.lower())
            for rid in (["webclient", "bff"] if t.get("repo") in (None, "", "both", "unknown") else [t["repo"]]):
                path = self._repo_path(cfg, rid)
                if not path:
                    continue
                for h in self._grep(path, f"origin/{branch}", term):
                    h.update(repo=rid, term=term)
                    hits.append(h)
                    # UI text found in a translation file → search its i18n key too
                    if ("i18n" in h["path"] or h["path"].endswith(".json")) and derived < 8:
                        m = re.match(r'\s*"([\w.\-]{3,80})"\s*:', h["text"])
                        if m and not re.fullmatch(r"[\W\d_]+", term):
                            queue.append({"term": m.group(1), "repo": "webclient", "why": f"i18n key of '{term}'"})
                            derived += 1
        # rank files: distinct terms, then hits; translations/tests/specs lower
        files: dict = {}
        for h in hits:
            f = files.setdefault((h["repo"], h["path"]), {"repo": h["repo"], "path": h["path"], "terms": set(), "lines": set()})
            f["terms"].add(h["term"])
            f["lines"].add(h["line"])

        def score(f):
            p = f["path"].lower()
            penalty = 0.5 if ("i18n" in p or p.endswith(".json")) else 0.6 if (".spec." in p or "/test" in p or "mock" in p) else 1
            return len(f["terms"]) * 3 * penalty + min(len(f["lines"]), 10) * 0.2 * penalty
        ranked = sorted(files.values(), key=score, reverse=True)[:max_files]
        snippets, used = [], 0
        for f in ranked:
            path = self._repo_path(cfg, f["repo"])
            rc, src, _ = _git(path, ["show", f"origin/{branch}:{f['path']}"], timeout=30)
            if rc != 0 or len(src) > 600_000:
                continue
            lines = src.splitlines()
            windows = []
            for ln in sorted(f["lines"])[:8]:
                a, b = max(1, ln - 12), min(len(lines), ln + 12)
                if windows and a <= windows[-1][1] + 2:
                    windows[-1][1] = max(windows[-1][1], b)
                else:
                    windows.append([a, b])
            text = "\n...\n".join("\n".join(f"{i:>5}| {lines[i - 1][:220]}" for i in range(a, b + 1)) for a, b in windows)
            text = text[:5000]
            if used + len(text) > budget:
                break
            used += len(text)
            snippets.append({"repo": f["repo"], "path": f["path"], "terms": sorted(f["terms"]), "snippet": text})
        return {"terms": sorted(seen_terms), "hit_count": len(hits),
                "hits": hits[:300], "files": snippets}

    def _history(self, cfg: dict, branch: str, key: Optional[str], files: list[dict]) -> dict:
        out = {"key_commits": [], "key_branches": [], "recent": [], "diffs": []}
        diff_budget = 26000
        for rid in cfg["repos"]:
            path = self._repo_path(cfg, rid)
            if not path:
                continue
            ref = f"origin/{branch}"
            if key:
                rc, txt, _ = _git(path, ["log", "--remotes", "-i", f"--grep={key}", "-n", "40",
                                         "--format=%H%x1f%h%x1f%cI%x1f%an%x1f%s%x1f%P"])
                for line in txt.splitlines():
                    p = line.split("\x1f")
                    if len(p) < 6:
                        continue
                    sha, short, date, author, subject, parents = p
                    in_branch = _git(path, ["merge-base", "--is-ancestor", sha, ref])[0] == 0
                    c = {"repo": rid, "sha": short, "full": sha, "date": date, "author": author, "subject": subject,
                         "merge": len(parents.split()) > 1, "in_branch": in_branch}
                    if len(out["key_commits"]) < 12:
                        rc2, cont, _ = _git(path, ["branch", "-r", "--contains", sha], timeout=40)
                        c["release_branches"] = [b.strip().removeprefix("origin/") for b in cont.splitlines()
                                                 if re.search(r"release|main|master|develop", b, re.I)][:10]
                    out["key_commits"].append(c)
                rc, txt, _ = _git(path, ["for-each-ref", "--format=%(refname:short)", "refs/remotes"])
                out["key_branches"] += [{"repo": rid, "branch": b.removeprefix("origin/")} for b in txt.splitlines()
                                        if key.lower() in b.lower()]
                for c in [c for c in out["key_commits"] if c["repo"] == rid][:5]:
                    args = (["diff", "--stat", "-p", f"{c['full']}^1", c["full"]] if c["merge"]
                            else ["show", "--stat", "-p", "--format=%h %s", c["full"]])
                    rc, d, _ = _git(path, args, timeout=40)
                    d = d[:6000]
                    if rc == 0 and diff_budget - len(d) > 0:
                        diff_budget -= len(d)
                        out["diffs"].append({"repo": rid, "sha": c["sha"], "subject": c["subject"], "diff": d})
            for f in [f for f in files if f["repo"] == rid][:6]:
                rc, txt, _ = _git(path, ["log", ref, "-n", "4", "--format=%h%x1f%cI%x1f%an%x1f%s", "--", f["path"]])
                for line in txt.splitlines():
                    p = line.split("\x1f")
                    if len(p) == 4:
                        out["recent"].append({"repo": rid, "path": f["path"], "sha": p[0], "date": p[1], "author": p[2], "subject": p[3]})
        return out

    # ------------------------------------------------------------------ cases
    def _case_dir(self, case_id: int) -> Path:
        d = DATA_DIR / str(case_id)
        d.mkdir(parents=True, exist_ok=True)
        return d

    def _to_dict(self, r: BugValidationCaseORM, full: bool = True) -> dict:
        d = {"id": r.id, "title": r.title, "issue_key": r.issue_key, "env_id": r.env_id, "branch": r.branch,
             "status": r.status, "created_at": _iso(r.created_at), "updated_at": _iso(r.updated_at),
             "running": r.id in self.running}
        analysis = _loads(r.analysis_json, None)
        d["verdict"] = ((analysis or {}).get("ai") or {}).get("fix_status", {}).get("verdict")
        if full:
            d.update(notes=r.notes or "", files=_loads(r.files_json, []), progress=_loads(r.progress, []),
                     analysis=analysis, chat=_loads(r.chat_json, []), runs=_loads(r.runs_json, []))
        return d

    async def _update(self, case_id: int, **values):
        async with get_session_factory()() as session:
            r = await session.get(BugValidationCaseORM, case_id)
            if not r:
                raise ValueError(f"No case #{case_id}")
            for k, v in values.items():
                setattr(r, k, v)
            r.updated_at = _now()
            await session.commit()

    async def _row(self, case_id: int) -> BugValidationCaseORM:
        async with get_session_factory()() as session:
            r = await session.get(BugValidationCaseORM, case_id)
        if not r:
            raise ValueError(f"No case #{case_id}")
        return r

    async def create_case(self, body: dict) -> dict:
        cfg = await self.get_config()
        key = (body.get("issue_key") or "").strip().upper() or None
        if key and not re.fullmatch(r"[A-Z][A-Z0-9]+-\d+", key):
            raise ValueError(f"'{key}' is not a Jira key")
        title = (body.get("title") or "").strip() or (key or "Bug validation")
        async with get_session_factory()() as session:
            r = BugValidationCaseORM(title=title[:300], issue_key=key, env_id=body.get("env_id") or cfg.get("default_env"),
                                     branch=(body.get("branch") or cfg["branch"]).strip(), notes=body.get("notes") or "",
                                     status="draft", files_json="[]", chat_json="[]", runs_json="[]", progress="[]")
            session.add(r)
            await session.commit()
            return self._to_dict(r)

    async def update_case(self, case_id: int, body: dict) -> dict:
        vals = {k: body[k] for k in ("title", "env_id", "branch", "notes") if k in body}
        if "issue_key" in body:
            vals["issue_key"] = (body["issue_key"] or "").strip().upper() or None
        await self._update(case_id, **vals)
        return await self.get_case(case_id)

    async def get_case(self, case_id: int) -> dict:
        return self._to_dict(await self._row(case_id))

    async def list_cases(self, limit: int = 100) -> list[dict]:
        async with get_session_factory()() as session:
            rows = (await session.execute(select(BugValidationCaseORM).order_by(BugValidationCaseORM.id.desc()).limit(limit))).scalars().all()
        return [self._to_dict(r, full=False) for r in rows]

    async def delete_case(self, case_id: int) -> None:
        async with get_session_factory()() as session:
            r = await session.get(BugValidationCaseORM, case_id)
            if r:
                await session.delete(r)
                await session.commit()

    async def add_files(self, case_id: int, files: list[tuple[str, bytes]], source: str = "upload") -> list[dict]:
        r = await self._row(case_id)
        meta = _loads(r.files_json, [])
        d = self._case_dir(case_id)
        names = {m["name"] for m in meta}
        added = []
        for name, data in files:
            name = _safe_name(name)
            base, ext = os.path.splitext(name)
            n = 1
            while name in names:
                name = f"{base} ({n}){ext}"
                n += 1
            (d / name).write_bytes(data)
            m = {"name": name, "kind": _kind(name), "size": len(data), "source": source, "added_at": _now().isoformat()}
            meta.append(m)
            names.add(name)
            added.append(m)
        await self._update(case_id, files_json=json.dumps(meta))
        return added

    async def remove_file(self, case_id: int, name: str) -> None:
        r = await self._row(case_id)
        meta = [m for m in _loads(r.files_json, []) if m["name"] != name]
        p = self._case_dir(case_id) / _safe_name(name)
        if p.exists():
            p.unlink()
        await self._update(case_id, files_json=json.dumps(meta))

    def file_path(self, case_id: int, name: str) -> Path:
        return DATA_DIR / str(int(case_id)) / _safe_name(name)

    # ------------------------------------------------------------------ inputs
    async def _jira(self, key: str, case_id: int, known: set) -> tuple[dict, list[tuple[str, bytes]]]:
        from app.services.env_validation_service import _adf_text
        data = await get_jira_client().get(f"/issue/{key}", {
            "fields": "summary,description,status,issuetype,fixVersions,versions,priority,components,labels,attachment,"
                      "comment,issuelinks,created,updated,reporter,assignee,resolution,environment"})
        f = data.get("fields") or {}
        issue = {
            "key": data["key"], "summary": f.get("summary"), "status": (f.get("status") or {}).get("name"),
            "type": (f.get("issuetype") or {}).get("name"), "priority": (f.get("priority") or {}).get("name"),
            "resolution": (f.get("resolution") or {}).get("name"),
            "fix_versions": [v["name"] for v in f.get("fixVersions") or []],
            "affects_versions": [v["name"] for v in f.get("versions") or []],
            "components": [c["name"] for c in f.get("components") or []], "labels": f.get("labels") or [],
            "reporter": (f.get("reporter") or {}).get("displayName"), "assignee": (f.get("assignee") or {}).get("displayName"),
            "created": f.get("created"), "updated": f.get("updated"),
            "description": _adf_text(f.get("description"))[:10000],
            "environment": _adf_text(f.get("environment"))[:2000] if f.get("environment") else "",
            "comments": [{"author": (c.get("author") or {}).get("displayName"), "created": c.get("created"),
                          "body": _adf_text(c.get("body"))[:2500]} for c in ((f.get("comment") or {}).get("comments") or [])[-15:]],
            "links": [{"type": (l.get("type") or {}).get("name"),
                       "key": (l.get("outwardIssue") or l.get("inwardIssue") or {}).get("key"),
                       "summary": ((l.get("outwardIssue") or l.get("inwardIssue") or {}).get("fields") or {}).get("summary")}
                      for l in f.get("issuelinks") or []],
            "url": f"{get_settings().jira_base_url}/browse/{data['key']}",
            "attachments": [],
        }
        downloads = []
        s = get_settings()
        async with httpx.AsyncClient(timeout=60, follow_redirects=True, auth=(s.jira_user_email, s.jira_api_token)) as c:
            imgs = logs = 0
            for a in f.get("attachment") or []:
                name, size = _safe_name(a.get("filename")), a.get("size") or 0
                kind = _kind(name)
                issue["attachments"].append({"name": name, "size": size, "kind": kind})
                if name in known:
                    continue
                if (kind == "image" and size <= MAX_IMAGE and imgs < 8) or (kind == "log" and size <= 5_000_000 and logs < 8):
                    try:
                        resp = await c.get(a["content"])
                        resp.raise_for_status()
                        downloads.append((name, resp.content))
                        imgs += kind == "image"
                        logs += kind == "log"
                    except Exception as exc:
                        logger.warning("Bug validation: attachment %s of %s: %s", name, key, exc)
        return issue, downloads

    def _read_inputs(self, case_id: int, files: list[dict], only: Optional[set] = None) -> tuple[list[dict], list[dict]]:
        """→ (logs [{name, text}], images [{name, media_type, data}])"""
        logs, images, total = [], [], 0
        for m in files:
            if only is not None and m["name"] not in only:
                continue
            p = self.file_path(case_id, m["name"])
            if not p.exists():
                continue
            if m["kind"] == "image" and len(images) < 8 and p.stat().st_size <= MAX_IMAGE:
                images.append({"name": m["name"], "media_type": IMAGE_EXT[os.path.splitext(m["name"].lower())[1]],
                               "data": base64.b64encode(p.read_bytes()).decode()})
            elif m["kind"] == "log" and total < 60000:
                text = _digest_log(p.read_text("utf-8", "replace"), min(20000, 60000 - total))
                total += len(text)
                logs.append({"name": m["name"], "text": text})
        return logs, images

    @staticmethod
    def _image_blocks(images: list[dict]) -> list[dict]:
        blocks = []
        for im in images:
            blocks.append({"type": "text", "text": f"Screenshot: {im['name']}"})
            blocks.append({"type": "image", "source": {"type": "base64", "media_type": im["media_type"], "data": im["data"]}})
        return blocks

    @staticmethod
    def _deterministic_terms(text: str) -> list[dict]:
        terms = []
        for m in API_RE.findall(text):
            segs = [s for s in m.split("?")[0].strip("/.").split("/") if s and not re.fullmatch(r"[\d\-a-f]{6,}|\d+|\{.*\}", s, re.I)]
            if len(segs) >= 3:
                terms.append({"term": "/".join(segs[2:5]), "repo": "both", "why": f"API path {m[:80]}"})
        terms += [{"term": e, "repo": "both", "why": "exception in the logs"} for e in sorted(set(EXC_RE.findall(text)))[:8]
                  if e not in ("TypeError", "Error", "HttpErrorResponse")]
        terms += [{"term": f, "repo": "both", "why": "file named in the logs"} for f in sorted(set(FILE_RE.findall(text)))[:8]]
        uniq, seen = [], set()
        for t in terms:
            if t["term"].lower() not in seen:
                seen.add(t["term"].lower())
                uniq.append(t)
        return uniq[:20]

    # ------------------------------------------------------------------ analysis
    async def _progress(self, case_id: int, text: str):
        r = await self._row(case_id)
        lines = _loads(r.progress, [])
        lines.append({"at": _now().isoformat(), "text": text})
        await self._update(case_id, progress=json.dumps(lines[-60:]))

    async def mark_interrupted(self) -> None:
        """A restart kills running analyses; don't leave them 'analysing' forever."""
        async with get_session_factory()() as session:
            rows = (await session.execute(select(BugValidationCaseORM).where(BugValidationCaseORM.status == "analysing"))).scalars().all()
            for r in rows:
                r.status = "error"
                lines = _loads(r.progress, [])
                lines.append({"at": _now().isoformat(), "text": "❌ Interrupted by a server restart — run the analysis again"})
                r.progress = json.dumps(lines)
            await session.commit()

    async def start_analysis(self, case_id: int) -> dict:
        if case_id in self.running:
            return await self.get_case(case_id)
        await self._update(case_id, status="analysing", progress="[]")
        self.running.add(case_id)
        task = asyncio.create_task(self._analyse(case_id))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        await asyncio.sleep(0.05)
        return await self.get_case(case_id)

    async def _analyse(self, case_id: int):
        try:
            await self._analyse_inner(case_id)
            await self._update(case_id, status="done")
        except Exception as exc:
            logger.error("Bug validation #%s failed: %s", case_id, exc, exc_info=True)
            await self._progress(case_id, f"❌ {exc}")
            await self._update(case_id, status="error")
        finally:
            self.running.discard(case_id)

    async def _analyse_inner(self, case_id: int):
        cfg = await self.get_config(reveal=True)
        r = await self._row(case_id)
        branch = r.branch or cfg["branch"]
        files = _loads(r.files_json, [])
        issue = None
        if r.issue_key:
            await self._progress(case_id, f"Reading {r.issue_key} from Jira (description, comments, attachments)…")
            issue, downloads = await self._jira(r.issue_key, case_id, {m["name"] for m in files})
            if downloads:
                await self.add_files(case_id, downloads, source="jira")
                files = _loads((await self._row(case_id)).files_json, [])
            await self._progress(case_id, f"Jira: {issue['type']} · {issue['status']} · fix version {', '.join(issue['fix_versions']) or '—'} · "
                                          f"{len(issue['comments'])} comments · {len(downloads)} attachments downloaded")
            if r.title in (r.issue_key, "Bug validation"):
                await self._update(case_id, title=f"{issue['key']} — {issue['summary']}"[:300])
        logs, images = self._read_inputs(case_id, files)
        await self._progress(case_id, f"Inputs: {len(logs)} log file(s), {len(images)} screenshot(s), notes {len(r.notes or '')} chars")

        bug_text = ""
        if issue:
            bug_text += (f"JIRA {issue['key']} ({issue['type']}, {issue['status']}, priority {issue['priority']}, fix version "
                         f"{', '.join(issue['fix_versions']) or '—'}, affects {', '.join(issue['affects_versions']) or '—'}, "
                         f"components {', '.join(issue['components']) or '—'}): {issue['summary']}\n{issue['description']}\n")
            if issue["environment"]:
                bug_text += f"Environment field: {issue['environment']}\n"
            for c in issue["comments"]:
                bug_text += f"\nComment by {c['author']} ({(c['created'] or '')[:10]}): {c['body']}"
        if r.notes:
            bug_text += f"\n\nQA NOTES:\n{r.notes}"
        log_text = "\n\n".join(f"=== LOG {l['name']} ===\n{l['text']}" for l in logs)
        if not bug_text.strip() and not log_text and not images:
            raise ValueError("Nothing to analyse — add a Jira key, notes, logs or screenshots")

        # --- search terms
        det = self._deterministic_terms(bug_text + "\n" + log_text)
        await self._progress(case_id, "Asking Claude what to look for in the code…")
        plan_schema = {"type": "object", "properties": {
            "summary": {"type": "string"},
            "symptoms": {"type": "array", "items": {"type": "string"}},
            "area": {"type": "string", "enum": ["webclient", "bff", "both", "backend", "unknown"]},
            "search_terms": {"type": "array", "items": {"type": "object", "properties": {
                "term": {"type": "string"}, "repo": {"type": "string", "enum": ["webclient", "bff", "both"]},
                "why": {"type": "string"}}, "required": ["term", "repo", "why"], "additionalProperties": False}},
            "questions": {"type": "array", "items": {"type": "string"}}},
            "required": ["summary", "symptoms", "area", "search_terms", "questions"], "additionalProperties": False}
        plan_prompt = f"""You are helping a QA engineer validate a bug in the classic K1 platform (release branch {branch}).
Repositories: webclient = {REPO_INFO['webclient']}. bff = {REPO_INFO['bff']}.

{bug_text[:14000]}

{log_text[:20000]}

Terms already extracted automatically: {', '.join(t['term'] for t in det) or 'none'}.
Propose 6-15 exact strings to `git grep` (case-insensitive, fixed string) that locate the code involved: API paths
(e.g. 'events/map'), class/function/component names, Mongo collection names, error message fragments, and the exact UI
label text seen in the screenshots in its original language (Hebrew/Spanish labels are matched to i18n keys automatically).
Avoid generic words. Also list questions for the reporter if information is missing."""
        plan = await _claude(self._image_blocks(images) + [{"type": "text", "text": plan_prompt}], plan_schema, 4000)
        terms = det + [t for t in plan["search_terms"] if t["term"].lower() not in {d["term"].lower() for d in det}]
        await self._progress(case_id, f"Searching {branch} for {len(terms)} terms: {', '.join(t['term'] for t in terms[:12])}"
                                      f"{'…' if len(terms) > 12 else ''}")
        code = await asyncio.to_thread(self._code_search, cfg, branch, terms)
        await self._progress(case_id, f"Code: {code['hit_count']} matches, {len(code['files'])} files read: "
                                      f"{', '.join(f['repo'] + ':' + f['path'].split('/')[-1] for f in code['files'][:6])}")
        await self._progress(case_id, "Reading the fix history" + (f" for {r.issue_key}" if r.issue_key else "") + "…")
        hist = await asyncio.to_thread(self._history, cfg, branch, r.issue_key, code["files"])
        if r.issue_key:
            inb = sum(1 for c in hist["key_commits"] if c["in_branch"])
            await self._progress(case_id, f"History: {len(hist['key_commits'])} commits name {r.issue_key} ({inb} in {branch}), "
                                          f"{len(hist['key_branches'])} branches")

        # --- final analysis
        await self._progress(case_id, "Claude is analysing the bug against the code…")
        env = None
        try:
            env = await self._env(r.env_id)
        except ValueError:
            pass
        code_text = "\n\n".join(f"--- {f['repo']}:{f['path']} (matched: {', '.join(f['terms'])})\n{f['snippet']}" for f in code["files"])
        commits_text = "\n".join(f"{c['repo']} {c['sha']} {c['date'][:10]} {c['author']}: {c['subject']} "
                                 f"[{'IN ' + branch if c['in_branch'] else 'NOT in ' + branch}; branches: {', '.join(c.get('release_branches') or [])}]"
                                 for c in hist["key_commits"]) or "(none)"
        diffs_text = "\n\n".join(f"=== {d['repo']} {d['sha']} {d['subject']}\n{d['diff']}" for d in hist["diffs"])
        recent_text = "\n".join(f"{c['repo']}:{c['path']} {c['sha']} {c['date'][:10]} {c['author']}: {c['subject']}" for c in hist["recent"][:30])
        schema = {"type": "object", "properties": {
            "understanding": {"type": "string"},
            "reproduction": {"type": "array", "items": {"type": "string"}},
            "root_cause": {"type": "object", "properties": {
                "explanation": {"type": "string"}, "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
                "layer": {"type": "string", "enum": ["webclient", "bff", "backend (C-Insight)", "data/config", "environment", "unknown"]},
                "locations": {"type": "array", "items": {"type": "object", "properties": {
                    "repo": {"type": "string"}, "path": {"type": "string"}, "line": {"type": "integer"}, "why": {"type": "string"}},
                    "required": ["repo", "path", "line", "why"], "additionalProperties": False}}},
                "required": ["explanation", "confidence", "layer", "locations"], "additionalProperties": False},
            "fix_status": {"type": "object", "properties": {
                "verdict": {"type": "string", "enum": ["fixed_in_branch", "fixed_not_in_branch", "partially_fixed", "not_fixed", "cannot_tell"]},
                "explanation": {"type": "string"},
                "commits": {"type": "array", "items": {"type": "string"}}},
                "required": ["verdict", "explanation", "commits"], "additionalProperties": False},
            "proposed_solution": {"type": "object", "properties": {
                "summary": {"type": "string"},
                "changes": {"type": "array", "items": {"type": "object", "properties": {
                    "repo": {"type": "string"}, "path": {"type": "string"}, "change": {"type": "string"}},
                    "required": ["repo", "path", "change"], "additionalProperties": False}}},
                "required": ["summary", "changes"], "additionalProperties": False},
            "validation_options": {"type": "array", "items": {"type": "object", "properties": {
                "type": {"type": "string", "enum": ["ui_playwright", "manual", "api", "db", "logs", "code_review", "unit_test"]},
                "title": {"type": "string"}, "priority": {"type": "string", "enum": ["P0", "P1", "P2"]},
                "steps": {"type": "array", "items": {"type": "string"}}, "expected": {"type": "string"}},
                "required": ["type", "title", "priority", "steps", "expected"], "additionalProperties": False}},
            "playwright_script": {"type": "string"},
            "regression_risks": {"type": "array", "items": {"type": "string"}},
            "questions": {"type": "array", "items": {"type": "string"}}},
            "required": ["understanding", "reproduction", "root_cause", "fix_status", "proposed_solution", "validation_options",
                         "playwright_script", "regression_risks", "questions"], "additionalProperties": False}
        prompt = f"""Validate this classic-K1 bug against the source code of release branch {branch} and plan how to verify it.

REPOSITORIES: webclient = {REPO_INFO['webclient']}. bff = {REPO_INFO['bff']}. The .NET backend (C-Insight) is not available —
if the cause is there, say so and name the BFF call that reaches it.

BUG
{bug_text[:16000]}

LOGS
{log_text[:24000] or '(none)'}

FIRST-PASS READING: {plan['summary']} · symptoms: {'; '.join(plan['symptoms'])}

CODE ON {branch} (line-numbered snippets around the search matches)
{code_text or '(no matches)'}

COMMITS NAMING THE BUG KEY
{commits_text}

FIX DIFFS
{diffs_text[:26000] or '(none)'}

RECENT COMMITS ON THE SUSPECTED FILES
{recent_text or '(none)'}

ENVIRONMENT FOR VALIDATION: {(env or {}).get('name', 'not chosen')} {(env or {}).get('url', '')} {(env or {}).get('notes', '')}

Rules: ground every claim in the material above and cite repo:path:line; say plainly when the code shown is not enough.
fix_status: fixed_in_branch only when a fix commit is contained in {branch} or the current code visibly handles the case;
fixed_not_in_branch when the fix exists on another branch only. validation_options: 4-10, the best first, mixing UI,
API, logs (Elastic BFF lines), DB and code-review checks. playwright_script: a script body that reproduces the bug on the
environment and asserts the FIXED behaviour (fails while the bug is present), or "" if a UI check makes no sense.
{HARNESS_HELP}"""
        ai = await _claude(self._image_blocks(images) + [{"type": "text", "text": prompt}], schema, 16000)
        analysis = {"generated_at": _now().isoformat(), "branch": branch, "issue": issue, "plan": plan,
                    "terms": [t["term"] for t in terms], "code": {"hit_count": code["hit_count"], "files": code["files"],
                                                                  "hits": code["hits"][:150]},
                    "history": hist, "inputs": {"logs": [l["name"] for l in logs], "images": [i["name"] for i in images]},
                    "ai": ai}
        await self._update(case_id, analysis_json=json.dumps(analysis, default=str))
        v = ai["fix_status"]["verdict"].replace("_", " ")
        await self._progress(case_id, f"✅ Done — {v}; root cause ({ai['root_cause']['confidence']}): {ai['root_cause']['layer']}")

    # ------------------------------------------------------------------ chat
    async def ask(self, case_id: int, message: str, file_names: Optional[list[str]] = None) -> dict:
        message = (message or "").strip()
        if not message:
            raise ValueError("Empty question")
        cfg = await self.get_config(reveal=True)
        r = await self._row(case_id)
        branch = r.branch or cfg["branch"]
        files = _loads(r.files_json, [])
        analysis = _loads(r.analysis_json, {}) or {}
        chat = _loads(r.chat_json, [])
        logs, images = self._read_inputs(case_id, files, set(file_names or []))
        # fresh code search on what the question names
        cand = re.findall(r"`([^`]{3,80})`", message)
        cand += re.findall(r"\b(?:[a-z]+[A-Z]\w+|[A-Z][a-z]+[A-Z]\w+|\w+(?:[-_]\w+){1,4}|[\w\-]+\.(?:ts|js|html|json))\b", message)
        cand += [m for m in API_RE.findall(message)]
        cand += re.findall(r"[֐-׿][֐-׿ ]{2,40}[֐-׿]", message)   # Hebrew UI text
        terms = [{"term": t.strip("/"), "repo": "both"} for t in dict.fromkeys(cand)][:8]
        extra = await asyncio.to_thread(self._code_search, cfg, branch, terms, 18000, 6) if terms else {"files": [], "terms": []}
        issue = analysis.get("issue") or {}
        ai = analysis.get("ai") or {}
        prev_code = "\n\n".join(f"--- {f['repo']}:{f['path']}\n{f['snippet']}" for f in (analysis.get("code") or {}).get("files", []))
        new_code = "\n\n".join(f"--- {f['repo']}:{f['path']} (matched: {', '.join(f['terms'])})\n{f['snippet']}" for f in extra["files"])
        runs = _loads(r.runs_json, [])
        history = "\n".join(f"{m['role'].upper()}: {m['text'][:3000]}" for m in chat[-10:])
        system = (f"You are a senior QA engineer and code reviewer helping validate a classic-K1 bug on branch {branch}. "
                  f"Repositories: webclient = {REPO_INFO['webclient']}; bff = {REPO_INFO['bff']}. Answer in the language "
                  "of the QUESTION (English unless the question is in another language — not the language of the Jira "
                  "text), concisely, in Markdown. Cite repo:path:line for code claims, say when the code shown is not "
                  "enough, and suggest what to search or check next. Never invent code you were not shown.")
        context = f"""CASE #{r.id}: {r.title}
JIRA: {issue.get('key', r.issue_key or '—')} {issue.get('summary', '')} ({issue.get('status', '')})
{(issue.get('description') or '')[:4000]}
QA NOTES: {(r.notes or '')[:3000]}

ANALYSIS SO FAR: {json.dumps(ai, ensure_ascii=False)[:12000] if ai else '(not analysed yet)'}

CODE READ DURING THE ANALYSIS
{prev_code[:20000] or '(none)'}

FIX COMMITS: {json.dumps([{k: c[k] for k in ('repo', 'sha', 'subject', 'in_branch')} for c in (analysis.get('history') or {}).get('key_commits', [])][:15])}
ENVIRONMENT RUNS: {json.dumps([{k: x.get(k) for k in ('run_id', 'env_name', 'status', 'judgement')} for x in runs][-5:], default=str)[:4000]}

NEW CODE SEARCH FOR THIS QUESTION ({', '.join(extra['terms']) or 'no searchable terms'})
{new_code or '(nothing new)'}

{chr(10).join(f'=== ATTACHED LOG {l["name"]} ===' + chr(10) + l['text'] for l in logs)[:20000]}

CONVERSATION SO FAR
{history or '(first question)'}

QUESTION: {message}"""
        answer = await _claude(self._image_blocks(images) + [{"type": "text", "text": context}], None, 6000, system)
        now = _now().isoformat()
        chat += [{"role": "user", "text": message, "at": now, "files": file_names or []},
                 {"role": "assistant", "text": answer, "at": _now().isoformat(),
                  "searched": extra["terms"], "files_read": [f"{f['repo']}:{f['path']}" for f in extra["files"]]}]
        await self._update(case_id, chat_json=json.dumps(chat[-80:]))
        return {"chat": chat}

    # ------------------------------------------------------------------ environment runs
    async def run_on_env(self, case_id: int, env_id: Optional[str], script: str) -> dict:
        from app.services.nextgen_lab_service import get_nextgen_lab_service
        if not (script or "").strip():
            raise ValueError("The script is empty")
        r = await self._row(case_id)
        env = await self._env(env_id or r.env_id)
        cfg = {"env": {"url": env["url"], "user": env.get("user"), "password": env.get("password"),
                       "login_path": env.get("login_path") or "/auth/login"}}
        run = await get_nextgen_lab_service().create_run(f"BV#{case_id} {r.title}"[:200], script, cfg, r.issue_key, "bugval")
        runs = _loads(r.runs_json, [])
        runs.append({"run_id": run["id"], "env_id": env["id"], "env_name": env["name"], "env_url": env["url"],
                     "started_at": _now().isoformat()})
        await self._update(case_id, runs_json=json.dumps(runs))
        return run

    async def judge_run(self, case_id: int, run_id: int) -> dict:
        from app.services.nextgen_lab_service import get_nextgen_lab_service
        lab = get_nextgen_lab_service()
        r = await self._row(case_id)
        run = await lab.get_run(run_id)
        if not run:
            raise ValueError(f"No run #{run_id}")
        if run["status"] in ("pending", "running"):
            raise ValueError("The run is still in progress")
        analysis = _loads(r.analysis_json, {}) or {}
        res = run.get("result") or {}
        steps = res.get("steps") or []
        failed = next((s for s in steps if not s.get("ok")), None)
        shot_step = failed or (steps[-1] if steps else None)
        content = []
        if shot_step and shot_step.get("shot"):
            p = lab.screenshot_path(run_id, shot_step["shot"])
            if p.exists():
                content += [{"type": "text", "text": f"Screenshot after step '{shot_step['name']}'"},
                            {"type": "image", "source": {"type": "base64", "media_type": "image/png",
                                                         "data": base64.b64encode(p.read_bytes()).decode()}}]
        prompt = f"""A Playwright run was executed on {run.get('env_url')} to validate a classic-K1 bug. Judge the result.

BUG: {r.title}
EXPECTED FIXED BEHAVIOUR / ANALYSIS: {json.dumps({k: (analysis.get('ai') or {}).get(k) for k in ('understanding', 'reproduction', 'fix_status', 'root_cause')}, ensure_ascii=False)[:8000]}

RUN #{run_id} status {run['status']}
STEPS:
{chr(10).join(f"  {'OK  ' if s.get('ok') else 'FAIL'} {s.get('name')} ({s.get('ms')} ms) {s.get('url', '')} {s.get('detail') or s.get('error') or ''}" for s in steps) or '  (none)'}
SCRIPT ERROR: {res.get('error') or '(none)'}
PAGE OUTLINE AT FAILURE: {((failed or {}).get('outline') or '(n/a)')[:8000]}
FAILED API CALLS: {chr(10).join(sorted(set(res.get('failedRequests') or []))[:50]) or '(none)'}
CONSOLE ERRORS: {chr(10).join(sorted(set(res.get('console') or []))[:30]) or '(none)'}
SCRIPT:
{run.get('script', '')[:10000]}
LOG TAIL:
{(run.get('log') or '')[-5000:]}

Verdicts: fixed (the run proves the fixed behaviour), still_reproduces (the run shows the bug), script_problem (the run
failed for reasons unrelated to the bug — selector, login, navigation), environment (env down/slow/wrong version),
inconclusive. Cite the evidence; if script_problem, give a corrected full script body in fixed_script."""
        schema = {"type": "object", "properties": {
            "verdict": {"type": "string", "enum": ["fixed", "still_reproduces", "script_problem", "environment", "inconclusive"]},
            "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
            "explanation": {"type": "string"},
            "evidence": {"type": "array", "items": {"type": "string"}},
            "next_steps": {"type": "array", "items": {"type": "string"}},
            "fixed_script": {"type": "string"}},
            "required": ["verdict", "confidence", "explanation", "evidence", "next_steps", "fixed_script"], "additionalProperties": False}
        j = await _claude(content + [{"type": "text", "text": prompt}], schema, 8000)
        j["at"] = _now().isoformat()
        runs = _loads(r.runs_json, [])
        for x in runs:
            if x["run_id"] == run_id:
                x["judgement"] = j
                x["status"] = run["status"]
        await self._update(case_id, runs_json=json.dumps(runs))
        return j


_service: Optional[BugValidationService] = None


def get_bug_validation_service() -> BugValidationService:
    global _service
    if _service is None:
        _service = BugValidationService()
    return _service
