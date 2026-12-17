"""
Version Validation routes (/api/version-validation) — classic K1 (TMT0) and K1-NG (K1NG); `product` = classic | nextgen.

Every Jira write (status transition, comment, new bug) is a separate POST triggered by an explicit user action.
"""
import logging
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app.services.version_validation_service import get_version_validation_service

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/version-validation", tags=["version-validation"])


def _svc():
    return get_version_validation_service()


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


@router.get("/framework")
async def framework():
    return _svc().framework()


@router.get("/environments")
async def environments(product: str = Query("classic")):
    envs = await _svc().environments(reveal=False, product=product)
    return [{k: e.get(k) for k in ("id", "name", "url", "version", "notes")} for e in envs]


@router.get("/versions")
async def versions(product: str = Query("classic")):
    return await _guard(_svc().versions(product), "Versions")


@router.get("/board")
async def board(version: str = Query(...), refresh: bool = Query(False), product: str = Query("classic")):
    return await _guard(_svc().board(version, refresh, product), "Board")


@router.get("/validations")
async def list_validations(version: Optional[str] = None, issue_key: Optional[str] = None, limit: int = 200):
    return await _svc().list_validations(version, issue_key, limit)


@router.post("/validations")
async def start(body: dict):
    return await _guard(_svc().start(body.get("issue_key", ""), body.get("env_id"), body.get("version"),
                                     body.get("allow_writes", True), body.get("branch")), "Start validation")


@router.post("/validations/bulk")
async def start_bulk(body: dict):
    return await _svc().start_many(body.get("issue_keys") or [], body.get("env_id"), body.get("version"),
                                   body.get("allow_writes", True), body.get("parallel"))


@router.get("/parallel")
async def get_parallel():
    return _svc().parallel()


@router.put("/parallel")
async def set_parallel(body: dict):
    return await _svc().set_parallel(int(body.get("limit") or 1))


@router.get("/validations/{vid}")
async def get_validation(vid: int):
    return await _guard(_svc().get(vid), "Validation")


@router.delete("/validations/{vid}")
async def delete_validation(vid: int):
    await _svc().delete(vid)
    return {"deleted": vid}


@router.post("/validations/{vid}/rerun")
async def rerun(vid: int):
    return await _guard(_svc().rerun(vid), "Re-run")


@router.put("/validations/{vid}/checks")
async def save_checks(vid: int, body: dict):
    return await _guard(_svc().save_checks(vid, body.get("checks") or []), "Save checks")


@router.post("/validations/{vid}/approve")
async def approve(vid: int, body: dict):
    return await _guard(_svc().approve(vid, body.get("checks") or [], body.get("allow_writes")), "Approve")


@router.post("/validations/{vid}/manual")
async def manual(vid: int, body: dict):
    return await _guard(_svc().set_manual(vid, body.get("check_id", ""), body.get("status", ""), body.get("note", "")), "Manual result")


@router.post("/validations/{vid}/rejudge")
async def rejudge(vid: int):
    return await _guard(_svc().rejudge(vid), "Re-judge")


@router.get("/issues/{key}/transitions")
async def transitions(key: str):
    return await _guard(_svc().transitions(key), "Transitions")


@router.post("/issues/{key}/transition")
async def transition_issue(key: str, body: dict):
    return await _guard(_svc().transition_issue(key, str(body.get("transition_id", "")), body.get("comment") or ""),
                        "Jira transition")


@router.post("/validations/{vid}/transition")
async def transition(vid: int, body: dict):
    return await _guard(_svc().transition(vid, str(body.get("transition_id", "")), body.get("comment") or ""), "Jira transition")


@router.post("/validations/{vid}/comment")
async def comment(vid: int, body: dict):
    return await _guard(_svc().comment(vid, body.get("text") or ""), "Jira comment")


@router.post("/validations/{vid}/bugs")
async def file_bug(vid: int, body: dict):
    return await _guard(_svc().file_bug(vid, body), "Create Jira bug")
