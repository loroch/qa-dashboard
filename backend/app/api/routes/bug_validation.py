"""
Bug Validation routes (/api/bug-validation) — classic K1 web client + BFF.

GET  /settings  PUT /settings            repos, branch, GitLab token, predefined environments (passwords masked)
GET  /repos     POST /repos/fetch        clone status / git fetch
GET  /cases     POST /cases              list / create {title, issue_key, env_id, branch, notes}
GET  /cases/{id}  PATCH /cases/{id}  DELETE /cases/{id}
POST /cases/{id}/files (multipart)       add logs / screenshots     DELETE /cases/{id}/files/{name}
GET  /cases/{id}/files/{name}            download / preview
POST /cases/{id}/analyse                 background analysis (Jira + code + history + AI)
POST /cases/{id}/ask {message, files}    chat inside the case
POST /cases/{id}/run {env_id, script}    Playwright run on an environment
GET  /cases/{id}/runs/{run_id}           run detail          POST /cases/{id}/runs/{run_id}/judge   AI verdict
GET  /cases/{id}/runs/{run_id}/shot/{n}  screenshot
"""
import logging
from typing import Optional

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse

from app.services.bug_validation_service import get_bug_validation_service
from app.services.nextgen_lab_service import get_nextgen_lab_service

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/bug-validation", tags=["bug-validation"])


def _svc():
    return get_bug_validation_service()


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


@router.get("/settings")
async def get_settings_():
    return await _svc().get_config()


@router.put("/settings")
async def put_settings(body: dict):
    return await _guard(_svc().save_config(body), "Saving settings")


@router.get("/repos")
async def repos():
    return await _guard(_svc().repo_status(), "Repository status")


@router.post("/repos/fetch")
async def fetch():
    return await _guard(_svc().fetch(), "git fetch")


@router.get("/cases")
async def cases(limit: int = 100):
    return {"cases": await _svc().list_cases(limit)}


@router.post("/cases")
async def create_case(body: dict):
    return await _guard(_svc().create_case(body), "Creating the case")


@router.get("/cases/{case_id}")
async def get_case(case_id: int):
    return await _guard(_svc().get_case(case_id), "Reading the case")


@router.patch("/cases/{case_id}")
async def patch_case(case_id: int, body: dict):
    return await _guard(_svc().update_case(case_id, body), "Updating the case")


@router.delete("/cases/{case_id}")
async def delete_case(case_id: int):
    await _svc().delete_case(case_id)
    return {"ok": True}


@router.post("/cases/{case_id}/files")
async def upload(case_id: int, files: list[UploadFile] = File(...)):
    data = []
    for f in files:
        content = await f.read()
        if len(content) > 25_000_000:
            raise HTTPException(status_code=413, detail=f"{f.filename} is larger than 25 MB")
        data.append((f.filename or "file", content))
    return {"added": await _guard(_svc().add_files(case_id, data), "Upload")}


@router.delete("/cases/{case_id}/files/{name}")
async def remove_file(case_id: int, name: str):
    await _guard(_svc().remove_file(case_id, name), "Removing the file")
    return {"ok": True}


@router.get("/cases/{case_id}/files/{name}")
async def get_file(case_id: int, name: str):
    p = _svc().file_path(case_id, name)
    if not p.exists():
        raise HTTPException(status_code=404, detail="No such file")
    return FileResponse(p, filename=p.name)


@router.post("/cases/{case_id}/analyse")
async def analyse(case_id: int):
    return await _guard(_svc().start_analysis(case_id), "Starting the analysis")


@router.post("/cases/{case_id}/ask")
async def ask(case_id: int, body: dict):
    return await _guard(_svc().ask(case_id, body.get("message", ""), body.get("files")), "Question")


@router.post("/cases/{case_id}/run")
async def run(case_id: int, body: dict):
    return await _guard(_svc().run_on_env(case_id, body.get("env_id"), body.get("script", "")), "Environment run")


@router.get("/cases/{case_id}/runs/{run_id}")
async def run_detail(case_id: int, run_id: int):
    r = await get_nextgen_lab_service().get_run(run_id)
    if not r:
        raise HTTPException(status_code=404, detail="No such run")
    return r


@router.post("/cases/{case_id}/runs/{run_id}/judge")
async def judge(case_id: int, run_id: int):
    return await _guard(_svc().judge_run(case_id, run_id), "Judging the run")


@router.get("/cases/{case_id}/runs/{run_id}/shot/{n}")
async def shot(case_id: int, run_id: int, n: int):
    p = get_nextgen_lab_service().screenshot_path(run_id, n)
    if not p.exists():
        raise HTTPException(status_code=404, detail="No screenshot")
    return FileResponse(p, media_type="image/png")
