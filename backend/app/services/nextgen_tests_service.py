"""
NextGen Tests — QA recommendations, AI area descriptions, GitLab CI last-run status,
and plan-area case details parsed from docs/e2e-ui-coverage-plan.md.
"""
import json
import logging
import re
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import httpx
from sqlalchemy import select, delete as sa_delete

from app.database.db import get_session_factory, AppSettingORM, QaTestRecommendationORM

# Human-readable names for plan area codes
PLAN_AREA_NAMES: dict[str, str] = {
    "AUD":      "Audit log",
    "AUTH":     "Authentication & sessions",
    "BM":       "Bookmarks",
    "CAMIMP":   "Camera import wizard",
    "DOCK":     "Video dock",
    "EXP":      "Export",
    "FLAG":     "Feature flags",
    "ICON":     "Icons / UI chrome",
    "IDP":      "Identity provider (federated sign-in)",
    "KEYS":     "Keyboard shortcuts",
    "LIVE":     "Live wall",
    "LOCALE":   "Localisation (RTL / i18n)",
    "ORG":      "Organizations",
    "PANE":     "Camera pane / video panel",
    "PB":       "Playback",
    "PTZ":      "PTZ (pan-tilt-zoom & presets)",
    "PWP":      "Password policy",
    "ROLE":     "Roles & permissions",
    "ROWMENU":  "Row context-menu",
    "SESS":     "Session management",
    "SET":      "Settings pages",
    "SETSHELL": "Settings shell",
    "SHELL":    "Shell / navigation",
    "SNAP":     "Snapshot / still capture",
    "STAT":     "Statistics / health report",
    "STREAM":   "Video stream",
    "SV":       "Saved views",
    "SWEEP":    "Sweeps",
    "TOUR":     "Tours",
    "TREE":     "Camera tree",
    "TREEADM":  "Camera tree admin",
    "TREEIMP":  "Camera tree import",
    "USR":      "Users",
    "WIN":      "Floating windows",
    "WM":       "Watermark admin",
}

# Tags found in the actual spec files, keyed by area prefix
_TAG_RE = re.compile(r"@UI-([A-Z]+)-(\d+)")

# Plan case row: | UI-AREA-NNN | Component | Feature | Scenario | Expected | Evidence | Pri | Feas |
_PLAN_ROW_RE = re.compile(
    r"^\|\s*UI-([A-Z]+)-(\d+)\s*\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|[^|]*\|\s*([P][012])\s*\|\s*([a-c][^|]*?)\s*\|",
    re.M,
)

logger = logging.getLogger(__name__)

_AI_CACHE_TTL = 3600 * 6   # 6 hours
_CI_CACHE_TTL = 300         # 5 minutes

_ci_cache: dict = {}   # key → (fetched_at, data)


def _session():
    return get_session_factory()()


async def _get_setting(key: str) -> Optional[str]:
    async with _session() as s:
        row = await s.get(AppSettingORM, key)
        return row.value if row else None


async def _set_setting(key: str, value: str):
    async with _session() as s:
        row = await s.get(AppSettingORM, key) or AppSettingORM(key=key)
        row.value = value
        s.add(row)
        await s.commit()


# ── QA Recommendations ───────────────────────────────────────────────────────

async def list_recommendations() -> list[dict]:
    async with _session() as s:
        rows = (await s.execute(select(QaTestRecommendationORM).order_by(
            QaTestRecommendationORM.priority.desc(), QaTestRecommendationORM.created_at.desc()
        ))).scalars().all()
        return [
            {"id": r.id, "test_type": r.test_type, "area": r.area, "domain": r.domain,
             "name": r.name, "description": r.description, "priority": r.priority,
             "status": r.status, "jira_key": r.jira_key, "created_by": r.created_by,
             "created_at": r.created_at.isoformat() if r.created_at else None}
            for r in rows
        ]


async def add_recommendation(data: dict) -> dict:
    async with _session() as s:
        row = QaTestRecommendationORM(
            test_type=data.get("test_type", "ui-e2e"),
            area=data.get("area", ""),
            domain=data.get("domain"),
            name=data["name"],
            description=data.get("description"),
            priority=data.get("priority", "medium"),
            status=data.get("status", "suggested"),
            jira_key=data.get("jira_key"),
            created_by=data.get("created_by", "QA"),
        )
        s.add(row)
        await s.commit()
        await s.refresh(row)
        return {"id": row.id, "name": row.name, "status": "created"}


async def update_recommendation(rec_id: int, data: dict) -> dict:
    async with _session() as s:
        row = await s.get(QaTestRecommendationORM, rec_id)
        if not row:
            raise ValueError(f"Recommendation {rec_id} not found")
        for field in ("status", "priority", "description", "jira_key", "name"):
            if field in data:
                setattr(row, field, data[field])
        row.updated_at = datetime.now(timezone.utc)
        await s.commit()
        return {"id": row.id, "status": "updated"}


async def delete_recommendation(rec_id: int):
    async with _session() as s:
        await s.execute(sa_delete(QaTestRecommendationORM).where(QaTestRecommendationORM.id == rec_id))
        await s.commit()


# ── AI Area Descriptions ──────────────────────────────────────────────────────

async def describe_area(area: str, test_names: list[str]) -> str:
    """Return a 2-sentence AI description of what an area's tests cover. Cached 6h."""
    cache_key = f"ng_test_desc:{area}"
    cached = await _get_setting(cache_key)
    if cached:
        try:
            obj = json.loads(cached)
            age = time.time() - obj.get("ts", 0)
            if age < _AI_CACHE_TTL:
                return obj["text"]
        except Exception:
            pass

    names_sample = "\n".join(f"- {n}" for n in test_names[:40])
    prompt = f"""You are a QA lead reviewing automated test coverage for K1-NG (a public-safety command platform: live video, cameras, PTZ, bookmarks, users/roles, integrations).

Area: {area}
Test names (sample):
{names_sample}

Write exactly 2 sentences (no bullet points, no headers) describing:
1. What feature/functionality this test area covers.
2. What specific scenarios or edge cases are exercised.

Be concrete and specific. Max 60 words total."""

    try:
        import anthropic
        from app.config import get_settings
        client = anthropic.AsyncAnthropic(api_key=get_settings().anthropic_api_key)
        msg = await client.messages.create(
            model="claude-haiku-5-5",
            max_tokens=120,
            messages=[{"role": "user", "content": prompt}],
        )
        text = msg.content[0].text.strip()
        await _set_setting(cache_key, json.dumps({"text": text, "ts": time.time()}))
        return text
    except Exception as exc:
        logger.warning("AI describe_area %s failed: %s", area, exc)
        return ""


# ── GitLab CI Last Runs ───────────────────────────────────────────────────────

def _gitlab_host_and_path(repo_url: str) -> tuple[str, str]:
    """Extract (https://host, namespace/project) from a git clone URL."""
    url = repo_url.rstrip("/").removesuffix(".git")
    m = re.match(r"(https?://[^/]+)/(.+)$", url)
    if not m:
        raise ValueError(f"Cannot parse GitLab URL: {repo_url}")
    return m.group(1), m.group(2)


async def get_ci_last_runs(cfg: dict) -> list[dict]:
    """
    Return the last pipeline run status for each CI job.
    Cached 5 minutes. Returns [] if repo URL / token not configured.
    """
    repo_url = (cfg.get("repo") or {}).get("url", "")
    token = (cfg.get("repo") or {}).get("token", "")
    if not repo_url or not token:
        return []

    cache_key = "ci_runs"
    now = time.time()
    if cache_key in _ci_cache:
        fetched_at, data = _ci_cache[cache_key]
        if now - fetched_at < _CI_CACHE_TTL:
            return data

    try:
        host, proj_path = _gitlab_host_and_path(repo_url)
        encoded = proj_path.replace("/", "%2F")
        headers = {"Authorization": f"Bearer {token}"}

        async with httpx.AsyncClient(verify=False, timeout=30, follow_redirects=True) as c:
            r = await c.get(f"{host}/api/v4/projects/{encoded}/pipelines",
                            params={"ref": "main", "per_page": "20", "order_by": "id", "sort": "desc"},
                            headers=headers)
            if r.status_code != 200:
                logger.warning("GitLab pipelines API %s: %s", r.status_code, r.text[:200])
                return []

            pipelines = r.json()
            if not pipelines:
                return []

            job_last: dict[str, dict] = {}
            for pipe in pipelines[:5]:
                pid = pipe["id"]
                jr = await c.get(f"{host}/api/v4/projects/{encoded}/pipelines/{pid}/jobs",
                                 params={"per_page": "100"}, headers=headers)
                if jr.status_code != 200:
                    continue
                for job in jr.json():
                    name = job.get("name", "")
                    if name and name not in job_last:
                        job_last[name] = {
                            "job": name,
                            "status": job.get("status"),
                            "finished_at": job.get("finished_at"),
                            "duration_s": job.get("duration"),
                            "pipeline_id": pid,
                            "web_url": job.get("web_url"),
                        }

        result = sorted(job_last.values(), key=lambda j: j["job"])
        _ci_cache[cache_key] = (now, result)
        return result

    except Exception as exc:
        logger.warning("GitLab CI last runs failed: %s", exc)
        return []


# ── Plan area case details ────────────────────────────────────────────────────

def _find_plan_file() -> Optional[Path]:
    """Locate the coverage plan file from env or standard paths."""
    from app.config import get_settings
    repo = get_settings().nextgen_repo_path or ""
    candidates = [
        Path(repo) / "docs/e2e-ui-coverage-plan.md",
        Path("/app/nextgen-repo/docs/e2e-ui-coverage-plan.md"),
    ]
    for p in candidates:
        if p.exists():
            return p
    return None


def _tagged_numbers(repo_path: Optional[str]) -> dict[str, set]:
    """Walk the UI e2e spec files and collect @UI-AREA-NNN tags."""
    tags: dict[str, set] = defaultdict(set)
    if not repo_path:
        return tags
    specs_dir = Path(repo_path) / "platform/tools/e2e/ui/specs"
    if not specs_dir.exists():
        specs_dir = Path("/app/nextgen-repo/platform/tools/e2e/ui/specs")
    if not specs_dir.exists():
        return tags
    for f in specs_dir.rglob("*.spec.*"):
        try:
            text = f.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        for prefix, num in _TAG_RE.findall(text):
            tags[prefix].add(num)
    return tags


def get_plan_area(area: str) -> dict:
    """
    Return full case list for one plan area code (e.g. 'PTZ').
    Each case has: id, component, feature, scenario, priority, feasibility, automated.
    """
    plan_file = _find_plan_file()
    if not plan_file:
        return {"area": area, "name": PLAN_AREA_NAMES.get(area, area), "cases": [], "error": "Plan file not found"}

    try:
        text = plan_file.read_text(encoding="utf-8", errors="ignore")
    except Exception as exc:
        return {"area": area, "name": PLAN_AREA_NAMES.get(area, area), "cases": [], "error": str(exc)}

    from app.config import get_settings
    tags_by_area = _tagged_numbers(get_settings().nextgen_repo_path)
    automated_nums = tags_by_area.get(area, set())

    cases = []
    for m in _PLAN_ROW_RE.finditer(text):
        a, num, component, feature, scenario, _evidence, priority, feas = (
            m.group(1), m.group(2),
            m.group(3).strip(), m.group(4).strip(),
            m.group(5).strip(), m.group(6).strip(),
            m.group(7).strip(), m.group(8).strip(),
        )
        if a != area:
            continue
        cases.append({
            "id": f"UI-{a}-{num}",
            "num": num,
            "component": component,
            "feature": feature,
            "scenario": scenario,
            "priority": priority,
            "feasibility": feas[0] if feas else "a",   # a / b / c
            "automated": num in automated_nums,
        })

    return {
        "area": area,
        "name": PLAN_AREA_NAMES.get(area, area),
        "cases": cases,
        "total": len(cases),
        "automated": sum(1 for c in cases if c["automated"]),
    }
