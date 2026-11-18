"""
Classic K1 QA Hub — correlated view of K1 Classic (webclient + BFF) from four sources:

  repo   two GitLab repos: webclient and BFF — every MR merged to main, ticket keys, files, test inventory
  jira   project TMT0
  env    the classic dev environment: health check + optional sign-in
  lab    embedded Playwright runs (classic_lab_service)

Mirrors the NextGen QA Hub architecture exactly.
"""
import asyncio
import base64
import json
import logging
import os
import re
import subprocess
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import httpx
from sqlalchemy import select

from app.config import get_settings
from app.database.db import (
    AppSettingORM, ClassicEnvSnapshotORM, ClassicLabRunORM, ClassicNotificationORM, get_session_factory,
)
from app.jira.client import get_jira_client

logger = logging.getLogger(__name__)

SETTINGS_KEY = "classic_settings"
SNAPSHOT_KEY = "classic_last_snapshot"
MASK = "••••••••"
SECRET_FIELDS = [("env", "password"), ("webclient", "token"), ("bff", "token"), ("backend", "token"),
                 ("slack", "token"), ("slack", "user_token"), ("grok", "api_key")]
KEY_RE = re.compile(r"\b(TMT0)-(\d+)\b")
MERGE_RE = re.compile(r"Merge branch '([^']+)' into")
DATA_DIR = Path(__file__).parent.parent.parent / "data"

CLASSIC_DOMAIN_RULES = [
    ("Build & tooling", ("package.json", "package-lock.json", "yarn.lock", "tsconfig", "eslint",
                         ".nvmrc", "webpack.config", "jest.config", "karma.conf", ".husky/", "node_modules/",
                         "dist/", ".gitignore", ".browserlistrc", "angular.json", "proxy.conf")),
    ("Authentication", ("src/app/auth/", "src/app/login/", "src/app/guards/", "src/app/interceptors/", "auth/")),
    ("Cameras & Live", ("src/app/cameras/", "src/app/camera/", "src/app/live/", "src/app/playback/",
                        "src/app/ptz/", "src/app/streams/", "cameras/", "camera/", "live-view/", "streams/")),
    ("Events & Alarms", ("src/app/events/", "src/app/event/", "src/app/alarms/", "src/app/alerts/",
                         "events/", "event-manager/", "alarms/")),
    ("Map & Tracking", ("src/app/map/", "src/app/tracking/", "map/", "tracking/", "geo/")),
    ("Dashboard", ("src/app/dashboard/", "src/app/home/", "dashboard/")),
    ("Settings & Config", ("src/app/settings/", "src/app/admin/", "src/app/users/", "settings/")),
    ("Reports", ("src/app/reports/", "src/app/export/", "reports/")),
    ("BFF / API", ("controllers/", "services/", "routes/", "middleware/", "filters/", "api/", "bff/", "server/")),
    ("Shared & Utils", ("src/app/shared/", "src/app/core/", "src/app/models/", "src/lib/", "shared/", "utils/")),
]

CLASSIC_KEYWORD_DOMAIN = [
    ("Cameras & Live", r"\b(camera|cameras|ptz|live|stream|streams|playback|vms|milestone|xprotect|recording|snapshot|view|video)\b"),
    ("Events & Alarms", r"\b(event|events|alarm|alarms|alert|alerts|incident|notification|notifications)\b"),
    ("Map & Tracking", r"\b(map|maps|tracking|location|gps|geofence|zone|marker)\b"),
    ("Authentication", r"\b(login|auth|logout|session|password|token|jwt|credentials|user|role|permission)\b"),
    ("Settings & Config", r"\b(settings|configuration|config|system|maintenance|admin|administration)\b"),
    ("Reports", r"\b(report|reports|export|analytics|statistics|csv|pdf)\b"),
    ("Dashboard", r"\b(dashboard|overview|summary|widget|panel)\b"),
]

CLASSIC_E2E_DOMAINS = {"Cameras & Live", "Events & Alarms", "Map & Tracking", "Authentication"}
CLASSIC_NON_PRODUCT = {"Build & tooling", "Shared & Utils"}

TEST_FILE_RE = re.compile(r"(\.spec\.(ts|mjs|js)$|\.test\.(ts|mjs|js)$|\.e2e-spec\.ts$|/tests?/|/e2e/)")
UNIT_TEST_RE = re.compile(r"^\s*(it|test)(\.each\(.*?\))?\(", re.M)


def _classic_domain_of(path: str) -> str:
    p = path.replace("\\", "/")
    for domain, prefixes in CLASSIC_DOMAIN_RULES:
        if any(p.startswith(x) if x.endswith("/") else x in p for x in prefixes):
            return domain
    return "Other"


def _classic_domain_of_text(text: str) -> str:
    t = (text or "").lower()
    for domain, pattern in CLASSIC_KEYWORD_DOMAIN:
        if re.search(pattern, t):
            return domain
    return "Other"


def _env_up(env: dict) -> bool:
    return bool(env.get("healthy"))


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(d: Optional[datetime]) -> Optional[str]:
    return d.isoformat() if d else None


def _dt(s: Optional[str]) -> Optional[datetime]:
    if not s:
        return None
    s = re.sub(r"\.\d+", "", s.replace("Z", "+00:00"))
    s = re.sub(r"([+-]\d\d)(\d\d)$", r"\1:\2", s)
    try:
        d = datetime.fromisoformat(s)
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _git(repo: Path, *args: str, token: str = "", timeout: int = 120) -> str:
    cmd = ["git"]
    if token:
        basic = base64.b64encode(f"oauth2:{token}".encode()).decode()
        cmd += ["-c", f"http.extraHeader=Authorization: Basic {basic}"]
    cmd += ["-C", str(repo), *args]
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"}
    r = subprocess.run(cmd, capture_output=True, timeout=timeout, env=env)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf-8", "ignore").strip()[:400] or f"git {args[0]} failed")
    return r.stdout.decode("utf-8", "ignore")


def _walk(root: Path, suffixes: tuple):
    if not root.exists():
        return
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ("node_modules", ".git", "dist", "__pycache__", ".venv")]
        for f in filenames:
            if f.endswith(suffixes):
                yield Path(dirpath) / f


def _read(p: Path) -> str:
    try:
        return p.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return ""


class ClassicHubService:
    def __init__(self):
        self._snapshot: Optional[dict] = None
        self._build_lock = asyncio.Lock()
        self.build_state = {"running": False, "started_at": None, "finished_at": None, "error": None, "step": None}

    # ------------------------------------------------------------------
    # Settings
    # ------------------------------------------------------------------

    def _defaults(self) -> dict:
        s = get_settings()
        return {
            "env": {"url": getattr(s, "classic_env_url", "https://dev1-nati.citylab.local/"),
                    "user": getattr(s, "classic_env_user", "sm1_dev1"),
                    "password": getattr(s, "classic_env_password", ""),
                    "login_path": "/auth/login",
                    "health_path": "/api/health"},
            "webclient": {"path": "", "url": getattr(s, "classic_webclient_url", ""),
                          "token": getattr(s, "classic_gitlab_token", ""),
                          "main_branch": "main", "deploy_branch": "develop"},
            "bff": {"path": "", "url": getattr(s, "classic_bff_url", ""),
                    "token": getattr(s, "classic_gitlab_token", ""),
                    "main_branch": "main", "deploy_branch": "develop"},
            "backend": {"path": "", "url": getattr(s, "classic_backend_url", ""),
                        "token": getattr(s, "classic_gitlab_token", ""),
                        "main_branch": "main", "deploy_branch": "develop"},
            "jira": {"project": "TMT0"},
            "slack": {"token": getattr(s, "slack_bot_token", ""), "user_token": "",
                      "channels": getattr(s, "classic_slack_channels", "k1-classic*,webclient*,bff*"),
                      "days": 3},
            "grok": {"api_key": getattr(s, "xai_api_key", ""),
                     "model": getattr(s, "xai_model", "grok-4"),
                     "base_url": getattr(s, "xai_base_url", "https://api.x.ai/v1")},
            "poll_minutes": 15,
        }

    async def _get_setting(self, key: str):
        async with get_session_factory()() as session:
            row = await session.get(AppSettingORM, key)
            if row and row.value:
                try:
                    return json.loads(row.value)
                except ValueError:
                    return None
        return None

    async def _put_setting(self, key: str, value) -> None:
        async with get_session_factory()() as session:
            row = await session.get(AppSettingORM, key)
            if row:
                row.value = json.dumps(value, default=str)
            else:
                session.add(AppSettingORM(key=key, value=json.dumps(value, default=str)))
            await session.commit()

    async def get_config(self, reveal: bool = False) -> dict:
        cfg = self._defaults()
        stored = await self._get_setting(SETTINGS_KEY) or {}
        for section, values in stored.items():
            if isinstance(values, dict) and isinstance(cfg.get(section), dict):
                cfg[section].update({k: v for k, v in values.items() if v is not None})
            elif section in cfg and not isinstance(cfg[section], dict):
                cfg[section] = values
        s = get_settings()
        cfg["derived"] = {"jira_base_url": s.jira_base_url,
                          "claude_configured": bool(s.anthropic_api_key),
                          "figma_configured": bool(s.figma_api_token)}
        if not reveal:
            for section, field in SECRET_FIELDS:
                if cfg.get(section, {}).get(field):
                    cfg[section][field] = MASK
        return cfg

    async def save_config(self, incoming: dict) -> dict:
        current = await self.get_config(reveal=True)
        current.pop("derived", None)
        for section, values in (incoming or {}).items():
            if section == "derived":
                continue
            if isinstance(values, dict) and isinstance(current.get(section), dict):
                for k, v in values.items():
                    if (section, k) in SECRET_FIELDS and v == MASK:
                        continue
                    current[section][k] = v
            elif section in current:
                current[section] = values
        await self._put_setting(SETTINGS_KEY, current)
        return await self.get_config()

    # ------------------------------------------------------------------
    # Repository helpers (two repos: webclient + BFF)
    # ------------------------------------------------------------------

    def _repo_dir(self, cfg: dict, which: str = "webclient") -> Path:
        p = (cfg[which].get("path") or "").strip()
        return Path(p) if p and Path(p).exists() else DATA_DIR / f"classic_{which}"

    def _ensure_repo(self, cfg: dict, which: str = "webclient") -> Path:
        repo = self._repo_dir(cfg, which)
        token = cfg[which].get("token") or ""
        if (repo / ".git").exists():
            try:
                _git(repo, "fetch", "--quiet", "--prune", "origin", token=token, timeout=240)
            except Exception as exc:
                logger.warning("Classic %s repo fetch failed: %s", which, exc)
            return repo
        url = cfg[which].get("url") or ""
        if not url:
            raise RuntimeError(f"No Classic {which} clone at {repo} and no URL configured in Settings")
        if not token:
            raise RuntimeError(f"No Classic {which} clone at {repo} and no GitLab token to clone it — set the path "
                               "or a GitLab token in Settings")
        repo.parent.mkdir(parents=True, exist_ok=True)
        basic = base64.b64encode(f"oauth2:{token}".encode()).decode()
        r = subprocess.run(["git", "-c", f"http.extraHeader=Authorization: Basic {basic}", "clone", "--quiet",
                            url, str(repo)], capture_output=True, timeout=900,
                           env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"})
        if r.returncode != 0:
            raise RuntimeError("git clone failed: " + r.stderr.decode("utf-8", "ignore")[:300])
        return repo

    def _analyze_one_repo(self, cfg: dict, which: str, deployed_sha: Optional[str]) -> dict:
        repo = self._ensure_repo(cfg, which)
        main_ref = f"origin/{cfg[which].get('main_branch') or 'main'}"
        deploy_ref = f"origin/{cfg[which].get('deploy_branch') or 'develop'}"
        heads = {}
        for name, ref in (("main", main_ref), ("deploy_branch", deploy_ref)):
            try:
                heads[name] = _git(repo, "log", "-1", "--format=%H%x1f%aI%x1f%s", ref).strip().split("\x1f")
            except Exception:
                heads[name] = None

        deployed: set = set()
        deployed_known = False
        behind = None
        if deployed_sha:
            try:
                deployed = set(_git(repo, "rev-list", deployed_sha, timeout=180).split())
                deployed_known = True
                behind = int(_git(repo, "rev-list", "--count", f"{deployed_sha}..{main_ref}").strip() or 0)
            except Exception as exc:
                logger.warning("Classic %s deployed SHA not found: %s", which, exc)

        raw = _git(repo, "log", main_ref, "--first-parent", "-m", "--name-only", "--since=2026-01-01",
                   "--pretty=format:%x1e%H%x1f%aI%x1f%an%x1f%s%x1f%b%x1d", timeout=300)
        changes = []
        for chunk in raw.split("\x1e"):
            if not chunk.strip():
                continue
            head, _, files_part = chunk.partition("\x1d")
            parts = head.split("\x1f")
            if len(parts) < 5:
                continue
            sha, date, author, subject, body = parts[:5]
            files = [f.strip() for f in files_part.splitlines() if f.strip()]
            branch = (MERGE_RE.search(subject) or [None, None])[1]
            keys = sorted({f"{a}-{b}" for a, b in KEY_RE.findall(f"{subject}\n{body}\n{branch or ''}")})
            changes.append({
                "sha": sha, "date": date, "author": author, "subject": subject[:200], "branch": branch,
                "keys": keys, "files": len(files), "repo": which,
                "test_files": [f for f in files if TEST_FILE_RE.search("/" + f)][:40],
                "domains": dict(Counter(_classic_domain_of(f) for f in files)),
                "deployed": (sha in deployed) if deployed_known else None,
            })
        return {
            "path": str(repo), "heads": heads, "deployed_sha": deployed_sha,
            "deployed_known": deployed_known, "main_ahead_of_deployed": behind,
            "changes": changes, "tests": self._test_inventory(repo),
        }

    def analyze_repo(self, cfg: dict, deployed_sha: Optional[str]) -> dict:
        """Merge webclient and BFF repos. Best-effort: skip repos that fail."""
        all_changes = []
        all_tests = {}
        heads = {}
        errors = {}
        main_ahead = None

        for which in ("webclient", "bff", "backend"):
            if not (cfg[which].get("path") or cfg[which].get("url") or cfg[which].get("token")):
                continue
            try:
                r = self._analyze_one_repo(cfg, which, deployed_sha)
                all_changes.extend(r["changes"])
                all_tests[which] = r["tests"]
                heads[which] = r["heads"]
                if r.get("main_ahead_of_deployed") is not None:
                    main_ahead = max(main_ahead or 0, r["main_ahead_of_deployed"])
            except Exception as exc:
                logger.error("Classic %s repo analysis failed: %s", which, exc, exc_info=True)
                errors[which] = str(exc)

        all_changes.sort(key=lambda c: c.get("date") or "", reverse=True)
        return {
            "fetched_at": _iso(_now()), "heads": heads, "deployed_sha": deployed_sha,
            "deployed_known": any(c.get("deployed") is not None for c in all_changes),
            "main_ahead_of_deployed": main_ahead,
            "changes": all_changes, "tests": self._merge_tests(all_tests), "errors": errors,
        }

    def _test_inventory(self, repo: Path) -> dict:
        unit: dict[str, dict] = {}
        for f in _walk(repo / "src", (".spec.ts", ".test.ts", ".e2e-spec.ts")):
            rel = f.as_posix()
            project = "/".join(rel.split("/")[:3])
            u = unit.setdefault(project, {"project": project, "domain": _classic_domain_of(rel),
                                          "files": 0, "cases": 0})
            u["files"] += 1
            u["cases"] += len(UNIT_TEST_RE.findall(_read(f)))
        return {
            "unit": {"projects": sorted(unit.values(), key=lambda u: -u["cases"]),
                     "files": sum(u["files"] for u in unit.values()),
                     "cases": sum(u["cases"] for u in unit.values())},
        }

    def _merge_tests(self, tests: dict) -> dict:
        unit_projects = []
        for t in tests.values():
            unit_projects.extend((t.get("unit") or {}).get("projects") or [])
        return {
            "unit": {"projects": unit_projects,
                     "files": sum(u["files"] for u in unit_projects),
                     "cases": sum(u["cases"] for u in unit_projects)},
        }

    # ------------------------------------------------------------------
    # Jira
    # ------------------------------------------------------------------

    async def fetch_jira(self, cfg: dict) -> dict:
        jira = get_jira_client()
        project = cfg["jira"].get("project") or "TMT0"
        fields = ["summary", "status", "issuetype", "fixVersions", "parent", "labels", "components",
                  "created", "updated", "resolutiondate", "assignee", "priority"]
        issues, versions = await asyncio.gather(
            jira.search_issues(f"project = {project} ORDER BY updated DESC", fields=fields, max_total=8000),
            jira.get(f"/project/{project}/versions"),
        )
        rows = []
        for i in issues:
            f = i.get("fields") or {}
            st = f.get("status") or {}
            rows.append({
                "key": i["key"], "summary": f.get("summary") or "",
                "type": (f.get("issuetype") or {}).get("name"),
                "status": st.get("name"), "category": (st.get("statusCategory") or {}).get("key"),
                "versions": [v["name"] for v in f.get("fixVersions") or []],
                "parent": (f.get("parent") or {}).get("key"),
                "parent_summary": ((f.get("parent") or {}).get("fields") or {}).get("summary"),
                "labels": f.get("labels") or [], "components": [c["name"] for c in f.get("components") or []],
                "created": f.get("created"), "updated": f.get("updated"), "resolved": f.get("resolutiondate"),
                "assignee": (f.get("assignee") or {}).get("displayName"),
                "priority": (f.get("priority") or {}).get("name"),
            })
        return {"project": project, "issues": rows,
                "versions": [{"name": v["name"], "released": v.get("released"), "release_date": v.get("releaseDate"),
                              "archived": v.get("archived")} for v in versions or []]}

    # ------------------------------------------------------------------
    # Environment
    # ------------------------------------------------------------------

    async def check_env(self, cfg: Optional[dict] = None, persist: bool = True) -> dict:
        cfg = cfg or await self.get_config(reveal=True)
        url = (cfg["env"].get("url") or "").rstrip("/")
        health_path = cfg["env"].get("health_path") or "/api/health"
        login_path = cfg["env"].get("login_path") or "/auth/login"
        out = {"url": url, "checked_at": _iso(_now()), "endpoints": {}, "healthy": False, "login": None, "error": None}
        if not url:
            out["error"] = "No environment URL configured"
            return out
        async with httpx.AsyncClient(verify=False, timeout=20, follow_redirects=True) as c:
            # Health / main page
            for path in (health_path, "/"):
                t0 = time.perf_counter()
                try:
                    r = await c.get(url + path)
                    body = r.json() if "json" in r.headers.get("content-type", "") else None
                    ms = round((time.perf_counter() - t0) * 1000)
                    out["endpoints"][path] = {"status": r.status_code, "ms": ms}
                    if path == health_path and r.status_code < 400:
                        out["healthy"] = True
                    elif path == "/" and r.status_code < 400 and not out["healthy"]:
                        out["healthy"] = True
                except Exception as exc:
                    out["endpoints"][path] = {"status": None, "ms": round((time.perf_counter() - t0) * 1000),
                                              "error": str(exc)[:200]}
                    out["error"] = out["error"] or f"{path}: {exc}"
                break  # only check health_path; fallback to / only if health_path fails
            if not out["endpoints"].get(health_path, {}).get("status"):
                t0 = time.perf_counter()
                try:
                    r = await c.get(url + "/")
                    out["endpoints"]["/"] = {"status": r.status_code, "ms": round((time.perf_counter() - t0) * 1000)}
                    if r.status_code < 400:
                        out["healthy"] = True
                        out["error"] = None
                except Exception as exc:
                    out["endpoints"]["/"] = {"error": str(exc)[:200]}

            user, pw = cfg["env"].get("user"), cfg["env"].get("password")
            login_path = cfg["env"].get("login_path") or "/auth/login"
            if user and pw:
                t0 = time.perf_counter()
                try:
                    # K1 Classic uses an Angular form login — verify the login page is reachable
                    # (REST POST to /api/auth/login returns 405 since auth is session-based via the form)
                    r = await c.get(url + login_path)
                    ms = round((time.perf_counter() - t0) * 1000)
                    page_ok = r.status_code in (200, 302, 301)
                    out["login"] = {"status": r.status_code, "ms": ms, "ok": page_ok,
                                    "detail": f"Login page reachable (Angular form auth — use Playwright Lab to test sign-in)"}
                except Exception as exc:
                    out["login"] = {"ok": False, "error": str(exc)[:200]}
        if persist:
            await self._record_env(out)
        return out

    async def _record_env(self, out: dict) -> None:
        async with get_session_factory()() as session:
            prev = (await session.execute(
                select(ClassicEnvSnapshotORM).order_by(ClassicEnvSnapshotORM.id.desc()).limit(1)
            )).scalar_one_or_none()
            session.add(ClassicEnvSnapshotORM(
                env_url=out["url"],
                healthy=int(out["healthy"]),
                login_ok=None if out.get("login") is None else int(bool(out["login"].get("ok"))),
                details=json.dumps({k: out.get(k) for k in ("endpoints", "login", "error")}, default=str),
            ))
            await session.commit()
        if prev:
            up_now = _env_up(out)
            up_before = bool(prev.healthy)
            if up_before and not up_now:
                await self.notify("critical", "env", f"Classic K1 environment is DOWN ({out['url']})",
                                  out.get("error") or "health check failed", out["url"])
            elif up_now and not up_before:
                await self.notify("info", "env", "Classic K1 environment is back up", out["url"], out["url"])
            if out.get("login") and prev.login_ok == 1 and not out["login"].get("ok"):
                await self.notify("warning", "env", "QA account can no longer sign in to Classic K1",
                                  json.dumps(out["login"])[:300], out["url"])

    async def env_history(self, limit: int = 200) -> list[dict]:
        async with get_session_factory()() as session:
            rows = (await session.execute(
                select(ClassicEnvSnapshotORM).order_by(ClassicEnvSnapshotORM.id.desc()).limit(limit)
            )).scalars().all()
        return [{"id": r.id, "checked_at": _iso(r.checked_at), "healthy": bool(r.healthy),
                 "login_ok": None if r.login_ok is None else bool(r.login_ok),
                 "details": json.loads(r.details) if r.details else None} for r in rows]

    # ------------------------------------------------------------------
    # Notifications
    # ------------------------------------------------------------------

    async def notify(self, level: str, category: str, title: str, detail: str = "", link: str = "") -> None:
        async with get_session_factory()() as session:
            session.add(ClassicNotificationORM(level=level, category=category, title=title[:500],
                                               detail=(detail or "")[:4000], link=link or None))
            await session.commit()

    async def notifications(self, limit: int = 100, unread_only: bool = False) -> dict:
        async with get_session_factory()() as session:
            q = select(ClassicNotificationORM).order_by(ClassicNotificationORM.id.desc()).limit(limit)
            if unread_only:
                q = q.where(ClassicNotificationORM.read == 0)
            rows = (await session.execute(q)).scalars().all()
            unread = len((await session.execute(
                select(ClassicNotificationORM.id).where(ClassicNotificationORM.read == 0)
            )).all())
        return {"unread": unread, "items": [{"id": r.id, "created_at": _iso(r.created_at), "level": r.level,
                                             "category": r.category, "title": r.title, "detail": r.detail,
                                             "link": r.link, "read": bool(r.read)} for r in rows]}

    async def mark_read(self, notification_id: Optional[int] = None) -> None:
        async with get_session_factory()() as session:
            q = select(ClassicNotificationORM).where(ClassicNotificationORM.read == 0)
            if notification_id:
                q = q.where(ClassicNotificationORM.id == notification_id)
            for r in (await session.execute(q)).scalars().all():
                r.read = 1
            await session.commit()

    # ------------------------------------------------------------------
    # Snapshot
    # ------------------------------------------------------------------

    async def snapshot(self) -> Optional[dict]:
        if self._snapshot is None:
            self._snapshot = await self._get_setting(SNAPSHOT_KEY)
        return self._snapshot

    async def build_snapshot(self) -> dict:
        if self._build_lock.locked():
            raise RuntimeError("A refresh is already running")
        async with self._build_lock:
            self.build_state.update(running=True, started_at=_iso(_now()), error=None, step="environment")
            try:
                snap = await self._build()
                self.build_state.update(finished_at=_iso(_now()), step=None)
                return snap
            except Exception as exc:
                self.build_state.update(error=str(exc), step=None)
                raise
            finally:
                self.build_state["running"] = False

    async def _build(self) -> dict:
        cfg = await self.get_config(reveal=True)
        previous = await self.snapshot()
        errors = {}

        env = await self.check_env(cfg)

        self.build_state["step"] = "repository"
        try:
            repo = await asyncio.to_thread(self.analyze_repo, cfg, None)
            if repo.get("errors"):
                errors.update(repo["errors"])
        except Exception as exc:
            logger.error("Classic repo analysis failed: %s", exc, exc_info=True)
            repo, errors["repo"] = None, str(exc)

        self.build_state["step"] = "jira"
        try:
            jira = await self.fetch_jira(cfg)
        except Exception as exc:
            logger.error("Classic Jira fetch failed: %s", exc, exc_info=True)
            jira, errors["jira"] = {"project": cfg["jira"].get("project"), "issues": [], "versions": []}, str(exc)

        self.build_state["step"] = "linking tickets"
        lab = await self._lab_by_issue()
        snap = self._correlate(cfg, env, repo, jira, lab)
        snap["errors"] = errors
        await self._diff_and_notify(previous, snap)
        self._snapshot = snap
        await self._put_setting(SNAPSHOT_KEY, snap)
        return snap

    async def _lab_by_issue(self) -> dict:
        async with get_session_factory()() as session:
            rows = (await session.execute(
                select(ClassicLabRunORM).where(ClassicLabRunORM.issue_key.isnot(None))
                .order_by(ClassicLabRunORM.id.desc())
            )).scalars().all()
        out: dict[str, dict] = {}
        for r in rows:
            out.setdefault(r.issue_key.upper(), {"id": r.id, "status": r.status, "at": _iso(r.finished_at or r.created_at)})
        return out

    def _correlate(self, cfg, env, repo, jira, lab) -> dict:
        now = _now()
        issues = {i["key"]: i for i in jira["issues"]}
        code: dict[str, dict] = defaultdict(lambda: {"changes": [], "test_files": set(), "domains": Counter()})
        changes = (repo or {}).get("changes") or []
        unlinked = 0
        for ch in changes:
            if not ch["keys"]:
                unlinked += 1
            for k in ch["keys"]:
                c = code[k]
                c["changes"].append({"sha": ch["sha"][:10], "date": ch["date"], "subject": ch["subject"],
                                     "deployed": ch["deployed"], "repo": ch.get("repo")})
                c["test_files"].update(ch["test_files"])
                c["domains"].update(ch["domains"])

        rows = []
        for key, i in issues.items():
            c = code.get(key)
            dep = [x["deployed"] for x in c["changes"]] if c else []
            if not c:
                code_state = "none"
            elif dep and all(d is True for d in dep):
                code_state = "deployed"
            elif any(d is True for d in dep):
                code_state = "partly deployed"
            elif any(d is None for d in dep):
                code_state = "merged"
            else:
                code_state = "merged, not deployed"
            domains = c["domains"] if c else Counter()
            top_domain = next((d for d, _ in domains.most_common() if d not in CLASSIC_NON_PRODUCT), None)
            domain = top_domain or _classic_domain_of_text(
                f"{i['summary']} {i.get('parent_summary') or ''} {' '.join(i['labels'] + i['components'])}")
            v = lab.get(key)
            last_change = _dt(max((x["date"] for x in c["changes"]), default=None)) if c else None
            recent = bool(last_change and (now - last_change).days <= 30)
            gaps = []
            if i["type"] not in ("Epic",):
                if i["category"] == "done" and not c and i["type"] in ("Story", "Bug"):
                    gaps.append("Done in Jira, no code found")
                if c and i["category"] != "done":
                    gaps.append("Code merged, Jira not Done")
                if code_state == "merged, not deployed":
                    gaps.append("Merged, not deployed")
                if c and not c["test_files"] and i["type"] in ("Story", "Bug", "Task"):
                    gaps.append("No test changes")
                if recent and code_state in ("deployed", "partly deployed") and not (v and v["status"] == "passed"):
                    gaps.append("Deployed, not validated in env")
            rows.append({
                **{k: i[k] for k in ("key", "summary", "type", "status", "category", "versions", "parent",
                                     "parent_summary", "assignee", "priority", "updated", "created", "resolved")},
                "domain": domain, "code_state": code_state, "changes": len(c["changes"]) if c else 0,
                "last_change": max((x["date"] for x in c["changes"]), default=None) if c else None,
                "test_files": len(c["test_files"]) if c else 0, "validation": v, "gaps": gaps,
            })

        orphan_keys = sorted(k for k in code if k not in issues)

        # Releases
        releases = []
        by_version = defaultdict(list)
        for r in rows:
            for vname in r["versions"] or ["(no fix version)"]:
                by_version[vname].append(r)
        vmeta = {v["name"]: v for v in jira["versions"]}
        for vname, items in by_version.items():
            m = vmeta.get(vname, {})
            releases.append({
                "version": vname, "released": m.get("released"), "release_date": m.get("release_date"),
                "total": len(items), "done": sum(1 for x in items if x["category"] == "done"),
                "in_progress": sum(1 for x in items if x["category"] == "indeterminate"),
                "todo": sum(1 for x in items if x["category"] == "new"),
                "with_code": sum(1 for x in items if x["code_state"] != "none"),
                "deployed": sum(1 for x in items if x["code_state"] in ("deployed", "partly deployed")),
                "validated": sum(1 for x in items if x["validation"] and x["validation"]["status"] == "passed"),
                "open_bugs": sum(1 for x in items if x["type"] == "Bug" and x["category"] != "done"),
            })
        order = {v["name"]: n for n, v in enumerate(jira["versions"])}
        releases.sort(key=lambda r: (order.get(r["version"], 10_000), r["version"]))

        # Epics
        children = defaultdict(list)
        for r in rows:
            if r["parent"]:
                children[r["parent"]].append(r)
        epics = []
        for r in rows:
            if r["type"] != "Epic":
                continue
            ch = children.get(r["key"], [])
            epics.append({"key": r["key"], "summary": r["summary"], "status": r["status"], "category": r["category"],
                          "domain": Counter(x["domain"] for x in ch).most_common(1)[0][0] if ch else r["domain"],
                          "children": len(ch), "done": sum(1 for x in ch if x["category"] == "done"),
                          "with_code": sum(1 for x in ch if x["code_state"] != "none"),
                          "deployed": sum(1 for x in ch if x["code_state"] in ("deployed", "partly deployed")),
                          "open_bugs": sum(1 for x in ch if x["type"] == "Bug" and x["category"] != "done")})
        epics.sort(key=lambda e: (-e["children"], e["key"]))

        # Domains
        tests = (repo or {}).get("tests") or {}
        dom: dict[str, dict] = {}

        def D(name):
            return dom.setdefault(name, {"domain": name, "changes_30d": 0, "changes_14d": 0, "test_changes_30d": 0,
                                         "files_30d": 0, "unit_cases": 0, "open_bugs": 0, "open_issues": 0,
                                         "undeployed": 0, "not_validated": 0})
        for ch in changes:
            d_ch = _dt(ch["date"])
            if not d_ch:
                continue
            age = (now - d_ch).days
            if age > 30:
                continue
            for d, n in ch["domains"].items():
                if d in CLASSIC_NON_PRODUCT:
                    continue
                x = D(d)
                x["changes_30d"] += 1
                x["files_30d"] += n
                if age <= 14:
                    x["changes_14d"] += 1
                if ch["test_files"]:
                    x["test_changes_30d"] += 1
        for u in (tests.get("unit") or {}).get("projects", []):
            D(u["domain"])["unit_cases"] += u["cases"]
        for r in rows:
            if r["category"] != "done" and r["type"] != "Epic":
                x = D(r["domain"])
                x["open_issues"] += 1
                if r["type"] == "Bug":
                    x["open_bugs"] += 1
            if r["code_state"] == "merged, not deployed":
                D(r["domain"])["undeployed"] += 1
            if "Deployed, not validated in env" in r["gaps"]:
                D(r["domain"])["not_validated"] += 1
        for x in dom.values():
            x["test_share"] = round(x["test_changes_30d"] / x["changes_30d"], 2) if x["changes_30d"] else None
            reasons, score = [], 0.0
            if x["open_bugs"]:
                score += min(35, x["open_bugs"] * 5)
                reasons.append(f"{x['open_bugs']} open bugs")
            if x["changes_14d"] >= 10:
                score += min(20, x["changes_14d"])
                reasons.append(f"high churn: {x['changes_14d']} merges in 14 days")
            if x["changes_30d"] >= 3 and (x["test_share"] or 0) < 0.4:
                score += 20
                reasons.append(f"only {round((x['test_share'] or 0) * 100)}% of recent merges touched tests")
            if x["domain"] in CLASSIC_E2E_DOMAINS and x["open_issues"] >= 5 and x["unit_cases"] < 20:
                score += 15
                reasons.append(f"thin test coverage ({x['unit_cases']} unit tests)")
            if x["undeployed"]:
                score += min(10, x["undeployed"] * 2)
                reasons.append(f"{x['undeployed']} tickets merged but not on the environment")
            if x["not_validated"]:
                score += min(10, x["not_validated"])
                reasons.append(f"{x['not_validated']} deployed tickets not validated in env")
            if x["domain"] == "Other":
                score, reasons = 0, ["tickets the hub could not place in a domain"]
            x["risk"] = min(100, round(score))
            x["risk_level"] = "high" if x["risk"] >= 50 else "medium" if x["risk"] >= 25 else "low"
            x["reasons"] = reasons
        domains = sorted(dom.values(), key=lambda x: -x["risk"])

        open_rows = [r for r in rows if r["category"] != "done" and r["type"] != "Epic"]
        gap_counts = Counter(g for r in rows for g in r["gaps"])
        summary = {
            "issues": len(rows), "open": len(open_rows),
            "done": sum(1 for r in rows if r["category"] == "done"),
            "in_progress": sum(1 for r in rows if r["category"] == "indeterminate"),
            "open_bugs": sum(1 for r in open_rows if r["type"] == "Bug"),
            "bugs_created_7d": sum(1 for r in rows if r["type"] == "Bug" and _dt(r["created"]) and
                                   (now - _dt(r["created"])).days < 7),
            "tickets_with_code": sum(1 for r in rows if r["code_state"] != "none"),
            "merged_not_deployed": gap_counts.get("Merged, not deployed", 0),
            "deployed_not_validated": gap_counts.get("Deployed, not validated in env", 0),
            "code_not_done": gap_counts.get("Code merged, Jira not Done", 0),
            "no_test_changes": gap_counts.get("No test changes", 0),
            "changes_30d": sum(1 for c in changes if _dt(c["date"]) and (now - _dt(c["date"])).days <= 30),
            "unlinked_changes": unlinked, "orphan_keys": len(orphan_keys),
            "unit_cases": tests.get("unit", {}).get("cases"),
            "env_up": _env_up(env),
            "main_ahead_of_deployed": (repo or {}).get("main_ahead_of_deployed"),
        }

        snap = {
            "generated_at": _iso(now), "project": jira["project"], "env": env,
            "repo": {k: (repo or {}).get(k) for k in ("fetched_at", "heads", "deployed_sha",
                                                       "deployed_known", "main_ahead_of_deployed")},
            "recent_changes": [{k: c[k] for k in ("sha", "date", "author", "subject", "keys", "deployed", "repo")} for c in changes[:150]],
            "tests": {k: v for k, v in tests.items() if k != "titles"},
            "issues": rows, "releases": releases, "epics": epics, "domains": domains,
            "orphan_keys": orphan_keys[:200], "summary": summary,
        }
        snap["recommendations"] = self._recommend(snap)
        return snap

    @staticmethod
    def _recommend(snap: dict) -> list[dict]:
        s, rec = snap["summary"], []

        def add(level, area, text):
            rec.append({"level": level, "area": area, "text": text})

        if not s["env_up"]:
            add("high", "Environment", "The Classic K1 environment is not healthy — check the deployment.")
        if s.get("main_ahead_of_deployed"):
            add("medium", "Environment", f"main is {s['main_ahead_of_deployed']} commits ahead of what is deployed — "
                                         f"{s['merged_not_deployed']} tickets are merged but cannot be validated yet.")
        if s["deployed_not_validated"]:
            add("medium", "Validation", f"{s['deployed_not_validated']} tickets deployed in the last 30 days have no passing "
                                        "lab run — start with the open bugs and stories in the riskiest domain.")
        if s["code_not_done"]:
            add("low", "Jira hygiene", f"{s['code_not_done']} tickets have merged code but are not Done in Jira.")
        if s["no_test_changes"]:
            add("medium", "Testing", f"{s['no_test_changes']} tickets changed code without changing any test.")
        for d in snap["domains"][:3]:
            if d["risk_level"] == "high" and d["domain"] != "Other":
                add("high", d["domain"], f"Highest QA risk: {'; '.join(d['reasons'])}. Focus exploratory testing here.")
        if s["unlinked_changes"]:
            add("low", "Traceability", f"{s['unlinked_changes']} merges carry no TMT0 ticket key.")
        if s["bugs_created_7d"] >= 10:
            add("medium", "Bugs", f"{s['bugs_created_7d']} bugs opened in the last 7 days.")
        return rec

    async def _diff_and_notify(self, prev: Optional[dict], snap: dict) -> None:
        if not prev:
            return
        prev_bugs = {r["key"] for r in prev.get("issues", []) if r["type"] == "Bug"}
        new_bugs = [r for r in snap["issues"] if r["type"] == "Bug" and r["key"] not in prev_bugs]
        base = get_settings().jira_base_url
        for b in new_bugs[:15]:
            await self.notify("warning", "jira", f"New Classic K1 bug {b['key']}: {b['summary'][:120]}",
                              f"Domain {b['domain']} · status {b['status']}", f"{base}/browse/{b['key']}")
        prev_risk = {d["domain"]: d["risk_level"] for d in prev.get("domains", [])}
        for d in snap["domains"]:
            if d["risk_level"] == "high" and prev_risk.get(d["domain"]) != "high":
                await self.notify("warning", "repo", f"{d['domain']} moved to HIGH QA risk", "; ".join(d["reasons"]))

    # ------------------------------------------------------------------
    # Issue detail
    # ------------------------------------------------------------------

    async def issue_detail(self, key: str) -> dict:
        from app.services.env_validation_service import _adf_text
        key = key.upper()
        jira = get_jira_client()
        data = await jira.get(f"/issue/{key}", {"fields": "summary,description,status,issuetype,fixVersions,parent,"
                                                          "labels,components,priority,assignee,issuelinks,created,updated"})
        f = data.get("fields") or {}
        snap = await self.snapshot() or {}
        row = next((r for r in snap.get("issues", []) if r["key"] == data["key"]), None)
        changes = [c for c in snap.get("recent_changes", []) if data["key"] in c.get("keys", [])]
        async with get_session_factory()() as session:
            runs = (await session.execute(
                select(ClassicLabRunORM).where(ClassicLabRunORM.issue_key == data["key"])
                .order_by(ClassicLabRunORM.id.desc()).limit(20)
            )).scalars().all()
        return {
            "key": data["key"], "summary": f.get("summary"), "status": (f.get("status") or {}).get("name"),
            "type": (f.get("issuetype") or {}).get("name"), "description": _adf_text(f.get("description"))[:8000],
            "versions": [v["name"] for v in f.get("fixVersions") or []],
            "parent": (f.get("parent") or {}).get("key"), "priority": (f.get("priority") or {}).get("name"),
            "assignee": (f.get("assignee") or {}).get("displayName"),
            "links": [{"type": (l.get("type") or {}).get("name"),
                       "key": (l.get("outwardIssue") or l.get("inwardIssue") or {}).get("key"),
                       "summary": ((l.get("outwardIssue") or l.get("inwardIssue") or {}).get("fields") or {}).get("summary")}
                      for l in f.get("issuelinks") or []],
            "row": row, "changes": changes,
            "lab_runs": [{"id": r.id, "name": r.name, "status": r.status, "created_at": _iso(r.created_at)} for r in runs],
            "url": f"{get_settings().jira_base_url}/browse/{data['key']}",
        }


_service: Optional[ClassicHubService] = None


def get_classic_hub_service() -> ClassicHubService:
    global _service
    if _service is None:
        _service = ClassicHubService()
    return _service
