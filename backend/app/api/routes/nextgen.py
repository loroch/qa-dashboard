"""
NextGen QA Hub routes (/api/nextgen).

GET  /snapshot                 last correlated snapshot (instant)       POST /refresh   rebuild in the background
GET  /status                   refresh progress
GET  /issue/{key}              ticket detail: Jira + merges + lab runs
GET  /env  POST /env/check     environment history / check now
GET  /settings  PUT /settings  POST /settings/test
GET  /notifications  POST /notifications/read[/{id}]
POST /ai/briefing  POST /ai/alt-tests  POST /ai/lab-script
GET  /slack                    GET|POST /slack/summary (AI digest)   POST /slack/summary/action (tick done)
GET  /lab/templates  GET /lab/runs  POST /lab/runs  GET /lab/runs/{id}  GET /lab/runs/{id}/shot/{n}
POST /lab/runs/{id}/explain    AI: why the run failed (bug / script / env / data) + fixed script / bug draft
"""
import asyncio
import logging
from typing import Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.services.nextgen_ai_service import get_nextgen_ai_service
from app.services.nextgen_hub_service import get_nextgen_hub_service
from app.services.nextgen_lab_service import DEFAULT_ROUTES, TEMPLATES, get_nextgen_lab_service
from app.services import nextgen_tests_service as _tests_svc

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/nextgen", tags=["nextgen"])
_background: set = set()


def _hub():
    return get_nextgen_hub_service()


async def _guard(coro, what: str):
    try:
        return await coro
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("%s failed: %s", what, exc, exc_info=True)
        raise HTTPException(status_code=502, detail=f"{what} failed: {exc}")


@router.get("/snapshot")
async def snapshot():
    return {"snapshot": await _hub().snapshot(), "status": _hub().build_state}


@router.get("/status")
async def status():
    return _hub().build_state


@router.post("/refresh")
async def refresh():
    hub = _hub()
    if hub.build_state["running"]:
        return {"started": False, "status": hub.build_state}

    async def run():
        try:
            await hub.build_snapshot()
        except Exception as exc:
            logger.error("NextGen refresh failed: %s", exc, exc_info=True)
    task = asyncio.create_task(run())
    _background.add(task)
    task.add_done_callback(_background.discard)
    await asyncio.sleep(0.05)
    return {"started": True, "status": hub.build_state}


@router.get("/issue/{key}")
async def issue(key: str):
    return await _guard(_hub().issue_detail(key), "Issue detail")


@router.post("/ux/refresh")
async def ux_refresh():
    """Re-read the prototype's UX spec now (it is otherwise re-read on every hub refresh)."""
    hub = _hub()
    errors: dict = {}
    ux = await hub.refresh_ux(await hub.get_config(reveal=True), errors)
    if errors:
        raise HTTPException(status_code=502, detail=errors["ux"])
    snap = await hub.snapshot()
    if snap and ux:
        snap["ux"] = hub._correlate_ux(await hub.get_config(), ux, snap, {"ac_refs": snap.get("tests", {}).get("ac_refs")})
        await hub._put_setting("nextgen_last_snapshot", snap)
    return {"ux": (snap or {}).get("ux")}


@router.get("/env")
async def env_history(limit: int = 200):
    return {"history": await _hub().env_history(limit)}


@router.post("/env/check")
async def env_check():
    return await _guard(_hub().check_env(), "Environment check")


@router.get("/settings")
async def get_settings_():
    return await _hub().get_config()


@router.put("/settings")
async def put_settings(body: dict):
    return await _hub().save_config(body)


@router.post("/settings/test")
async def test_settings():
    return await _guard(get_nextgen_ai_service().test_connectors(), "Connector test")


@router.get("/notifications")
async def notifications(limit: int = 100, unread_only: bool = False):
    return await _hub().notifications(limit, unread_only)


@router.post("/notifications/read")
async def read_all():
    await _hub().mark_read()
    return {"ok": True}


@router.post("/notifications/read/{notification_id}")
async def read_one(notification_id: int):
    await _hub().mark_read(notification_id)
    return {"ok": True}


class AltTestsRequest(BaseModel):
    issue_key: Optional[str] = None
    domain: Optional[str] = None
    provider: str = "grok"
    extra: str = ""


@router.post("/ai/briefing")
async def briefing():
    return await _guard(get_nextgen_ai_service().briefing(), "Briefing")


@router.post("/ai/domain-analysis")
async def domain_analysis(body: dict):
    domain = (body.get("domain") or "").strip()
    if not domain:
        raise HTTPException(status_code=400, detail="domain is required")
    return await _guard(get_nextgen_ai_service().domain_analysis(domain), "Domain analysis")


@router.post("/ai/alt-tests")
async def alt_tests(req: AltTestsRequest):
    return await _guard(get_nextgen_ai_service().alt_tests(req.issue_key, req.domain, req.provider, req.extra),
                        "Alternative tests")


@router.post("/ai/lab-script")
async def lab_script(body: dict):
    if not body.get("issue_key"):
        raise HTTPException(status_code=400, detail="issue_key is required")
    provider = (body.get("provider") or "claude").lower()
    if provider not in ("claude", "grok"):
        raise HTTPException(status_code=400, detail="provider must be claude or grok")
    return await _guard(get_nextgen_ai_service().lab_script(body["issue_key"], provider), "Script generation")


@router.post("/ai/advisor-test-code")
async def advisor_test_code(body: dict):
    test = body.get("test") or {}
    if not test.get("title"):
        raise HTTPException(status_code=400, detail="test is required")
    return await _guard(get_nextgen_ai_service().advisor_test_code(
        test, (body.get("issue_key") or "").strip().upper() or None, body.get("domain") or None,
        (body.get("provider") or "claude").lower()), "Test code generation")


# ── Ticket status after a Lab run: Jira status + transitions, and the status change (explicit user action) ──

@router.get("/jira/issue/{key}/status")
async def jira_issue_status(key: str):
    from app.jira.client import get_jira_client
    key = key.strip().upper()

    async def load():
        jira = get_jira_client()
        issue = await jira.get_issue(key, ["status", "summary"])
        f = issue.get("fields") or {}
        st = f.get("status") or {}
        return {"key": key, "summary": f.get("summary") or "", "status": st.get("name") or "",
                "status_cat": (st.get("statusCategory") or {}).get("key") or "",
                "transitions": await jira.get_transitions(key)}
    return await _guard(load(), "Jira status")


@router.post("/jira/issue/{key}/transition")
async def jira_issue_transition(key: str, body: dict):
    """Change the ticket's Jira status — only from an explicit click in the Lab (the UI confirms first)."""
    from app.services.version_validation_service import get_version_validation_service
    tid = str(body.get("transition_id") or "").strip()
    if not tid:
        raise HTTPException(status_code=400, detail="transition_id is required")
    return await _guard(get_version_validation_service().transition_issue(key, tid, body.get("comment") or ""),
                        "Jira transition")


@router.post("/lab/runs/epic/{epic_key}")
async def lab_run_epic(epic_key: str):
    """Generate a combined Playwright script for all children of an Epic that have tests, then start the run."""
    ai = get_nextgen_ai_service()
    cfg = await _hub().get_config(reveal=True)
    data = await _guard(ai.epic_lab_script(epic_key.upper()), "Epic script generation")
    run = await get_nextgen_lab_service().create_run(
        data["name"], data["script"], cfg, issue_key=epic_key.upper(), kind="epic"
    )
    return {**run, "explanation": data.get("explanation"), "tickets_covered": data.get("tickets_covered", []),
            "tickets_count": data.get("tickets_count", 0), "manual_checks": data.get("manual_checks", [])}


@router.get("/slack")
async def slack(days: Optional[int] = None):
    return await _guard(get_nextgen_ai_service().slack_feed(days), "Slack")


@router.get("/slack/summary")
async def slack_summary_last():
    return {"summary": await get_nextgen_ai_service().last_slack_summary()}


@router.post("/slack/summary")
async def slack_summary(body: dict):
    days = int(body.get("days") or 7)
    return await _guard(get_nextgen_ai_service().slack_summary(days), "Slack summary")


@router.get("/slack/channels")
async def slack_channels():
    return {"channels": await _guard(get_nextgen_ai_service().get_slack_channels(), "Slack channels")}


@router.get("/slack/members")
async def slack_members():
    return {"members": await _guard(get_nextgen_ai_service().get_slack_members(), "Slack members")}


@router.post("/slack/compose")
async def slack_compose(body: dict):
    ctx = (body.get("context") or "").strip()
    if not ctx:
        raise HTTPException(status_code=400, detail="context is required")
    msg = await _guard(
        get_nextgen_ai_service().ai_compose_message(ctx, body.get("channel", ""), body.get("mention", "")),
        "Compose"
    )
    return {"message": msg}


@router.post("/slack/send")
async def slack_send(body: dict):
    channel_id = (body.get("channel_id") or "").strip()
    text = (body.get("text") or "").strip()
    if not channel_id or not text:
        raise HTTPException(status_code=400, detail="channel_id and text are required")
    return await _guard(get_nextgen_ai_service().send_slack_message(channel_id, text), "Send")


@router.post("/slack/reply")
async def slack_reply(body: dict):
    channel_id = (body.get("channel_id") or "").strip()
    thread_ts = (body.get("thread_ts") or "").strip()
    text = (body.get("text") or "").strip()
    if not channel_id or not thread_ts or not text:
        raise HTTPException(status_code=400, detail="channel_id, thread_ts and text are required")
    return await _guard(get_nextgen_ai_service().reply_slack_message(channel_id, thread_ts, text), "Reply")


@router.post("/jira/comment")
async def jira_add_comment(body: dict):
    key = (body.get("key") or "").strip().upper()
    text = (body.get("text") or "").strip()
    if not key or not text:
        raise HTTPException(status_code=400, detail="key and text are required")
    return await _guard(get_nextgen_ai_service().add_jira_comment(key, text), "Jira comment")


@router.post("/jira/compose")
async def jira_compose_comment(body: dict):
    key = (body.get("key") or "").strip().upper()
    ctx = (body.get("context") or "").strip()
    if not key or not ctx:
        raise HTTPException(status_code=400, detail="key and context are required")
    comment = await _guard(get_nextgen_ai_service().ai_compose_jira_comment(key, ctx), "Jira compose")
    return {"comment": comment}


@router.post("/slack/summary/translate")
async def slack_summary_translate(body: dict):
    lang = (body.get("lang") or "he").strip().lower()
    return await _guard(get_nextgen_ai_service().translate_slack_summary(lang), "Translate digest")


@router.post("/slack/summary/action")
async def slack_action(body: dict):
    if not body.get("task"):
        raise HTTPException(status_code=400, detail="task is required")
    return await get_nextgen_ai_service().mark_action(body["task"], bool(body.get("done")))


class LabRunRequest(BaseModel):
    name: str = "Lab run"
    script: str
    issue_key: Optional[str] = None
    kind: str = "script"
    routes: Optional[list[str]] = None


@router.get("/management-brief")
async def get_last_management_brief():
    """Return the last generated management brief (cached)."""
    return await get_nextgen_ai_service().last_management_brief() or {}


@router.post("/management-brief")
async def generate_management_brief(body: dict):
    """Generate a new management brief from the Slack feed for the last N days."""
    days = int(body.get("days") or 7)
    return await _guard(get_nextgen_ai_service().management_brief(days), "Management brief")


@router.get("/lab/templates")
async def lab_templates():
    return {"templates": [{"id": k, **v} for k, v in TEMPLATES.items()], "routes": DEFAULT_ROUTES}


@router.get("/lab/runs")
async def lab_runs(limit: int = 50):
    return {"runs": await get_nextgen_lab_service().list_runs(limit)}


@router.post("/lab/runs")
async def lab_run(req: LabRunRequest):
    if not req.script.strip():
        raise HTTPException(status_code=400, detail="The script is empty")
    cfg = await _hub().get_config(reveal=True)
    return await get_nextgen_lab_service().create_run(req.name, req.script, cfg, req.issue_key, req.kind, req.routes)


@router.get("/lab/runs/{run_id}")
async def lab_run_detail(run_id: int):
    run = await get_nextgen_lab_service().get_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="No such run")
    return run


@router.post("/lab/runs/{run_id}/explain")
async def lab_explain(run_id: int, body: Optional[dict] = None):
    """AI explanation of a failed run (cached on the run; {"refresh": true} asks again)."""
    return await _guard(get_nextgen_ai_service().explain_failure(run_id, bool((body or {}).get("refresh"))),
                        "Failure explanation")


@router.get("/lab/runs/{run_id}/shot/{n}")
async def lab_shot(run_id: int, n: int):
    p = get_nextgen_lab_service().screenshot_path(run_id, n)
    if not p.exists():
        raise HTTPException(status_code=404, detail="No screenshot")
    return FileResponse(p, media_type="image/png")


# ── Tests: QA recommendations, AI descriptions, CI runs ─────────────────────

@router.get("/tests/recommendations")
async def tests_recommendations():
    return {"recommendations": await _tests_svc.list_recommendations()}


@router.post("/tests/recommendations")
async def tests_add_recommendation(body: dict):
    if not body.get("name"):
        raise HTTPException(status_code=400, detail="name is required")
    return await _guard(_tests_svc.add_recommendation(body), "Add recommendation")


@router.patch("/tests/recommendations/{rec_id}")
async def tests_update_recommendation(rec_id: int, body: dict):
    return await _guard(_tests_svc.update_recommendation(rec_id, body), "Update recommendation")


@router.delete("/tests/recommendations/{rec_id}")
async def tests_delete_recommendation(rec_id: int):
    await _tests_svc.delete_recommendation(rec_id)
    return {"ok": True}


@router.post("/tests/describe")
async def tests_describe(body: dict):
    area = body.get("area", "")
    test_names = body.get("test_names", [])
    text = await _guard(_tests_svc.describe_area(area, test_names), "AI describe area")
    return {"area": area, "description": text}


@router.get("/tests/ci-runs")
async def tests_ci_runs():
    cfg = await _hub().get_config(reveal=True)
    return {"runs": await _tests_svc.get_ci_last_runs(cfg)}


@router.get("/tests/plan-area/{area}")
async def tests_plan_area(area: str):
    import asyncio
    result = await asyncio.to_thread(_tests_svc.get_plan_area, area.upper())
    return result
