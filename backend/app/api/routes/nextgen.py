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


@router.post("/ai/advisor-batches")
async def advisor_batch_create(body: dict):
    """Generate the code of all the Advisor's automation tests; with run=true also run their Lab versions on the env."""
    return await _guard(get_nextgen_ai_service().create_batch(
        body.get("tests") or [], (body.get("issue_key") or "").strip().upper() or None, body.get("domain") or None,
        (body.get("provider") or "claude").lower(), bool(body.get("run")), body.get("allow_writes", True) is not False,
        body.get("analysis") or ""), "Generate tests")


@router.get("/ai/advisor-batches")
async def advisor_batches():
    return {"batches": await get_nextgen_ai_service().list_batches()}


@router.get("/ai/advisor-batches/{bid}")
async def advisor_batch(bid: int):
    return await _guard(get_nextgen_ai_service().get_batch(bid), "Generated tests")


@router.post("/ai/advisor-batches/{bid}/run")
async def advisor_batch_run(bid: int, body: Optional[dict] = None):
    body = body or {}
    return await _guard(get_nextgen_ai_service().run_batch(
        bid, body.get("allow_writes"), body.get("only")), "Run generated tests")


@router.delete("/ai/advisor-batches/{bid}")
async def advisor_batch_delete(bid: int):
    return await get_nextgen_ai_service().delete_batch(bid)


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


@router.post("/lab/runs/{run_id}/bug")
async def lab_file_bug(run_id: int, body: dict):
    """File a K1NG Bug for a failed Lab run — only from an explicit click (the UI shows the draft and confirms first).
    Links it (Relates) to the tested ticket, takes the ticket's fix versions, attaches the failure screenshot and
    remembers the bug key on the run so it is not filed twice."""
    from datetime import datetime, timezone
    from app.config import get_settings
    from app.services.env_validation_service import _plain_adf
    from app.jira.client import get_jira_client
    lab = get_nextgen_lab_service()
    run = await lab.get_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")
    base = get_settings().jira_base_url
    filed = (run.get("result") or {}).get("bug_filed")
    if filed and not body.get("again"):
        return {**filed, "already_filed": True}
    summary = (body.get("summary") or "").strip()
    if not summary:
        raise HTTPException(status_code=400, detail="The bug needs a summary")

    async def go():
        jira = get_jira_client()
        ticket = (run.get("issue_key") or "").upper()
        versions = []
        if ticket:
            try:
                t = await jira.get(f"/issue/{ticket}", {"fields": "fixVersions"})
                versions = [v["name"] for v in (t.get("fields") or {}).get("fixVersions") or []]
            except Exception as exc:
                logger.warning("lab bug: could not read %s fix versions: %s", ticket, exc)
        fields = {"project": {"key": "K1NG"}, "summary": summary[:250], "issuetype": {"name": "Bug"},
                  "description": _plain_adf((body.get("description") or "").strip() or summary)}
        if versions:
            fields["fixVersions"] = [{"name": v} for v in versions]
        if body.get("priority"):
            fields["priority"] = {"name": body["priority"]}
        try:
            created = await jira.post("/issue", {"fields": fields})
        except Exception as exc:
            logger.warning("lab bug: create with versions/priority failed (%s) — retrying minimal", exc)
            fields.pop("fixVersions", None)
            fields.pop("priority", None)
            created = await jira.post("/issue", {"fields": fields})
        key = created.get("key")
        if not key:
            raise ValueError("Jira did not return a key for the new bug")
        notes = []
        if ticket and body.get("link", True):
            try:
                await jira.post("/issueLink", {"type": {"name": "Relates"}, "inwardIssue": {"key": key},
                                               "outwardIssue": {"key": ticket}})
            except Exception as exc:
                notes.append(f"not linked to {ticket}: {exc}")
        steps = (run.get("result") or {}).get("steps") or []
        failed = next((s for s in reversed(steps) if not s.get("ok") and s.get("shot")), None)
        if failed and body.get("attach_screenshot", True):
            p = lab.screenshot_path(run_id, failed["shot"])
            if p.exists():
                try:
                    await jira.upload_attachment(key, f"lab-run{run_id}-{failed['shot']}.png", "image/png", p.read_bytes())
                except Exception as exc:
                    notes.append(f"screenshot not attached: {exc}")
        out = {"key": key, "url": f"{base}/browse/{key}", "summary": summary[:250], "linked_to": ticket or None,
               "fix_versions": fields.get("fixVersions") and versions or [], "at": datetime.now(timezone.utc).isoformat()}
        await lab.save_result_field(run_id, "bug_filed", out)
        logger.info("lab bug: %s filed from run #%s (ticket %s)", key, run_id, ticket or '-')
        return {**out, "notes": notes, "already_filed": False}
    return await _guard(go(), "File bug")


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


# ---------------------------------------------------------------- Epic QA: one epic from ready-for-test to Done
def _epicqa():
    from app.services.nextgen_epic_qa_service import get_nextgen_epic_qa_service
    return get_nextgen_epic_qa_service()


@router.get("/epic-qa/scope/{epic_key}")
async def epic_qa_scope(epic_key: str):
    return await _guard(_epicqa().scope(epic_key), "Epic scope")


@router.get("/epic-qa/repro/{key}")
async def epic_qa_repro(key: str):
    """A bug's reproduction context: ticket, comments, attachments, status history, fix commits and their deployment."""
    async def go():
        svc = _epicqa()
        return svc.repro_public(await svc.repro_context(key))
    return await _guard(go(), "Bug reproduction context")


@router.get("/epic-qa/plans")
async def epic_qa_plans(epic: Optional[str] = None):
    return {"plans": await _epicqa().list_plans(epic)}


@router.post("/epic-qa/plans")
async def epic_qa_create(body: dict):
    return await _guard(_epicqa().create_plan(
        body.get("epic_key") or "", body.get("provider") or "claude", body.get("keys") or [],
        body.get("code_files") or [], bool(body.get("run", True)), bool(body.get("allow_writes", False)),
        body.get("deep", True) is not False), "Epic QA plan")


@router.get("/epic-qa/plans/{pid}")
async def epic_qa_get(pid: int):
    return await _guard(_epicqa().get_plan(pid), "Epic QA plan")


@router.post("/epic-qa/plans/{pid}/run")
async def epic_qa_run(pid: int, body: Optional[dict] = None):
    b = body or {}
    return await _guard(_epicqa().run_plan(pid, b.get("only"), b.get("allow_writes")), "Epic QA run")


@router.post("/epic-qa/plans/{pid}/items/{i}/regenerate")
async def epic_qa_regen(pid: int, i: int):
    return await _guard(_epicqa().regenerate(pid, i), "Epic QA regenerate")


@router.post("/epic-qa/plans/{pid}/items/{i}/autofix")
async def epic_qa_item_autofix(pid: int, i: int, body: Optional[dict] = None):
    """The debugger loop for one test: diagnose → fix the script → run again (up to max_attempts) → a clear conclusion."""
    return await _guard(_epicqa().autofix(pid, i, (body or {}).get("max_attempts", 3)), "Auto-fix")


@router.post("/epic-qa/plans/{pid}/autofix")
async def epic_qa_plan_autofix(pid: int, body: Optional[dict] = None):
    """The same loop for every failed test of the plan, one after the other."""
    return await _guard(_epicqa().autofix(pid, None, (body or {}).get("max_attempts", 3)), "Auto-fix")


@router.post("/epic-qa/plans/{pid}/items/{i}/writes")
async def epic_qa_item_writes(pid: int, i: int, body: Optional[dict] = None):
    """{allow_writes: true | false | null}: this test always runs with writes, always read-only, or follows the plan."""
    return await _guard(_epicqa().set_item_writes(pid, i, (body or {}).get("allow_writes")), "Epic QA item writes")


@router.delete("/epic-qa/plans/{pid}")
async def epic_qa_delete(pid: int):
    return await _epicqa().delete_plan(pid)


# K1NG workflow order. A target with no direct transition is reached by walking forward along it (never via Deleted).
K1NG_LADDER = ["manifest", "next in line", "briefing", "route plan", "under construction", "inspection",
               "customs", "cleared", "done"]


@router.post("/jira/issue/{key}/move-to")
async def jira_issue_move_to(key: str, body: dict):
    """Move a ticket to a status that may be several workflow steps away (e.g. Inspection → Customs → Cleared → Done).
    Only from an explicit, confirmed click in the hub. The comment is added once, on the last step."""
    from app.jira.client import get_jira_client
    from app.services.version_validation_service import get_version_validation_service
    key = key.strip().upper()
    target = (body.get("target") or "").strip().lower()
    if target not in K1NG_LADDER:
        raise HTTPException(status_code=400, detail=f"Unknown target status '{target}'")
    jira = get_jira_client()
    vv = get_version_validation_service()

    async def go():
        path = []
        for _ in range(8):
            cur = ((await jira.get(f"/issue/{key}", {"fields": "status"})).get("fields") or {}).get("status", {}).get("name", "")
            if cur.strip().lower() == target:
                break
            trans = await jira.get_transitions(key)
            name = lambda t: (t.get("to_status") or t.get("name") or "").strip().lower()
            direct = next((t for t in trans if name(t) == target), None)
            if direct:
                step = direct
            else:
                here = K1NG_LADDER.index(cur.strip().lower()) if cur.strip().lower() in K1NG_LADDER else -1
                ahead = [t for t in trans if name(t) in K1NG_LADDER and here < K1NG_LADDER.index(name(t)) < K1NG_LADDER.index(target)]
                if not ahead:
                    raise ValueError(f"{key}: no way forward from '{cur}' towards '{target}' "
                                     f"(Jira offers: {', '.join(sorted({name(t) for t in trans}))}). Moved so far: {' → '.join(path) or 'nothing'}")
                step = max(ahead, key=lambda t: K1NG_LADDER.index(name(t)))
            last = name(step) == target
            res = await vv.transition_issue(key, str(step["id"]), (body.get("comment") or "") if last else "")
            path.append(res["status"])
        else:
            raise ValueError(f"{key}: gave up after 8 steps ({' → '.join(path)})")
        logger.info("move-to: %s → %s via %s", key, target, path)
        return {"key": key, "status": path[-1] if path else target, "path": path}
    return await _guard(go(), "Jira move")


# ---------------------------------------------------------------- NextGen debugger skill (method + lessons learned)
from app.services import nextgen_debugger_skill as _skill_svc
from fastapi.responses import PlainTextResponse


class LessonIn(BaseModel):
    category: str = "repro-logic"
    title: str = ""
    symptom: str = ""
    cause: str = ""
    rule: str = ""
    source: str = ""


class LessonPatch(BaseModel):
    status: Optional[str] = None
    category: Optional[str] = None
    title: Optional[str] = None
    symptom: Optional[str] = None
    cause: Optional[str] = None
    rule: Optional[str] = None


async def _sync(fn, *a):
    return fn(*a)


@router.get("/debugger-skill")
async def debugger_skill():
    return await _guard(_sync(_skill_svc.overview), "Debugger skill")


@router.get("/debugger-skill/prompt", response_class=PlainTextResponse)
async def debugger_skill_prompt():
    return _skill_svc.prompt_block()


@router.get("/debugger-skill/export", response_class=PlainTextResponse)
async def debugger_skill_export():
    return _skill_svc.export_markdown() or "(no accepted runtime lessons to export)"


@router.post("/debugger-skill/lessons")
async def debugger_skill_add(body: LessonIn):
    rec = _skill_svc.propose(body.model_dump(), accepted=True)
    if not rec:
        raise HTTPException(status_code=400, detail="A lesson needs a title and a rule, and must not repeat an existing title")
    return rec


@router.patch("/debugger-skill/lessons/{lid}")
async def debugger_skill_patch(lid: str, body: LessonPatch):
    return await _guard(_sync(_skill_svc.update, lid, body.model_dump(exclude_none=True)), "Update lesson")


@router.delete("/debugger-skill/lessons/{lid}")
async def debugger_skill_delete(lid: str):
    await _guard(_sync(_skill_svc.delete, lid), "Delete lesson")
    return {"deleted": lid}
