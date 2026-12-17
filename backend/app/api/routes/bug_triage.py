"""Bug Triage / Priority Meeting API routes."""
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel
from typing import Optional

from app.services.bug_triage_service import get_bug_triage_service

router = APIRouter(prefix="/api/bug-triage", tags=["bug-triage"])


class UpdateFieldRequest(BaseModel):
    field: str          # priority | fix_version | assignee | sprint | parent
    value: Optional[str] = None


@router.get("/field-discovery")
async def tmt0_field_discovery():
    """List all custom fields on the TMT0 Jira instance — use this to find the Ticket # field ID."""
    from app.jira.client import get_jira_client
    jira = get_jira_client()
    try:
        fields = await jira.get("/field")
        return sorted(
            [{"id": f["id"], "name": f["name"], "custom": f.get("custom", False)} for f in (fields or [])],
            key=lambda x: x["name"].lower()
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/issue-inspect/{key}")
async def inspect_issue_fields(key: str):
    """Return ALL field values for a specific TMT0 issue — use this to identify which customfield holds 'Ticket #'."""
    from app.jira.client import get_jira_client
    jira = get_jira_client()
    try:
        issue = await jira.get(f"/issue/{key.upper()}?expand=names&fields=*all")
        fields = issue.get("fields", {})
        names  = issue.get("names", {})
        return {
            k: {"label": names.get(k, k), "value": v}
            for k, v in fields.items()
            if v is not None and v != "" and v != [] and v != {}
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/search-epics")
async def search_epics(q: str = Query(..., min_length=1)):
    svc = get_bug_triage_service()
    try:
        return {"epics": await svc.search_epics(q)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/bugs")
async def get_bugs(
    epic_keys:   Optional[str] = Query(None, description="Comma-separated epic keys"),
    days:        Optional[int] = Query(None, description="Last N days (7, 14, 30)"),
    creators:    Optional[str] = Query(None, description="Comma-separated reporter accountIds"),
    fix_version: Optional[str] = Query(None, description="Fix version name"),
    reporter:    Optional[str] = Query(None, description="Reporter display name — returns all their bugs, no scope filter"),
    reporter_id: Optional[str] = Query(None, description="Reporter accountId — preferred over display name for JQL"),
    refresh:     bool          = Query(False),
):
    svc = get_bug_triage_service()
    try:
        if reporter or reporter_id:
            bugs = await svc.get_bugs_by_reporter(
                reporter_name=(reporter or "").strip(),
                reporter_id=(reporter_id or "").strip() or None,
                days=days,
                force_refresh=refresh,
            )
        elif fix_version and epic_keys:
            keys = [k.strip().upper() for k in epic_keys.split(",") if k.strip()]
            bugs = await svc.get_bugs_by_version_and_epics(fix_version, keys, force_refresh=refresh)
        elif epic_keys:
            keys = [k.strip().upper() for k in epic_keys.split(",") if k.strip()]
            if not keys:
                raise HTTPException(status_code=400, detail="No epic keys provided")
            bugs = await svc.get_bugs_by_epics(keys, force_refresh=refresh)
        elif fix_version:
            bugs = await svc.get_bugs_by_fix_version(fix_version, force_refresh=refresh)
        elif days:
            creator_list = [c.strip() for c in creators.split(",") if c.strip()] if creators else None
            bugs = await svc.get_bugs_by_date(days, creators=creator_list, force_refresh=refresh)
        else:
            raise HTTPException(status_code=400, detail="Provide epic_keys, fix_version, days, or reporter")
        return {"bugs": bugs, "total": len(bugs)}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/qa-assignments")
async def get_qa_assignments(
    assignees: Optional[str] = Query(None, description="Comma-separated assignee accountIds"),
    refresh:   bool          = Query(False),
):
    """All TMT0 issues (any type/status) assigned to QA team members."""
    svc = get_bug_triage_service()
    try:
        ids = [a.strip() for a in (assignees or "").split(",") if a.strip()]
        bugs = await svc.get_qa_assignments(ids, force_refresh=refresh)
        return {"issues": bugs, "total": len(bugs)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/qa-misassigned")
async def get_qa_misassigned(
    assignees: Optional[str] = Query(None, description="Comma-separated assignee accountIds"),
    refresh:   bool          = Query(False),
):
    """Issues assigned to QA team members in statuses that shouldn't belong to QA."""
    svc = get_bug_triage_service()
    try:
        ids = [a.strip() for a in (assignees or "").split(",") if a.strip()]
        bugs = await svc.get_qa_misassigned(ids, force_refresh=refresh)
        return {"bugs": bugs, "total": len(bugs)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/todo-bugs")
async def get_todo_bugs(refresh: bool = Query(False)):
    """All TMT0 bugs in To Do status."""
    svc = get_bug_triage_service()
    try:
        bugs = await svc.get_todo_bugs(force_refresh=refresh)
        return {"bugs": bugs, "total": len(bugs)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/creators")
async def get_creators(days: int = Query(30)):
    svc = get_bug_triage_service()
    try:
        return {"creators": await svc.get_creators(days)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/meta")
async def get_meta(refresh: bool = Query(False)):
    svc = get_bug_triage_service()
    try:
        return await svc.get_meta(force_refresh=refresh)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/search-parents")
async def search_parents(q: str = Query(..., min_length=2)):
    svc = get_bug_triage_service()
    try:
        return {"results": await svc.search_parents(q)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/{issue_key}/label")
async def toggle_label(issue_key: str, body: dict):
    label = (body.get("label") or "").strip()
    if not label:
        raise HTTPException(status_code=400, detail="label is required")
    svc = get_bug_triage_service()
    try:
        return await svc.toggle_label(issue_key.upper(), label, bool(body.get("add", True)))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.patch("/{issue_key}")
async def update_field(issue_key: str, body: UpdateFieldRequest):
    svc = get_bug_triage_service()
    try:
        return await svc.update_field(issue_key.upper(), body.field, body.value)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
