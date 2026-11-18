"""
Handover tab API routes.

POST /api/handover/issue              — load Jira issue tree
POST /api/handover/generate           — AI-generate handover document
POST /api/handover/push-jira          — push handover as Jira comment
POST /api/handover/confluence         — create/update Confluence page
GET  /api/handover/confluence/spaces  — list Confluence spaces
POST /api/handover/video-package      — build downloadable HTML presentation
POST /api/handover/record-video       — start Playwright MP4 recording job
GET  /api/handover/record-video/{id}  — poll job status
GET  /api/handover/record-video/{id}/file — download completed video
"""
import asyncio
import uuid

from fastapi import APIRouter, BackgroundTasks, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel
from typing import Optional

from app.services.handover_service import get_handover_service, _video_jobs

router = APIRouter(prefix="/api/handover", tags=["handover"])


# ---------------------------------------------------------------------------
# Request / response models
# ---------------------------------------------------------------------------

class LoadIssueReq(BaseModel):
    issue_key: str


class GenerateReq(BaseModel):
    issue_key: str
    recording_url: str = ""
    figma_url: str = ""
    notes: str = ""
    env_url: str = ""
    env_user: str = ""
    env_password: str = ""
    env_hint: str = ""


class PushJiraReq(BaseModel):
    issue_key: str
    doc: dict


class ConfluenceReq(BaseModel):
    doc: dict
    space_key: str
    parent_id: Optional[str] = None
    page_id: Optional[str] = None


class VideoPackageReq(BaseModel):
    doc: dict


class RecordVideoReq(BaseModel):
    doc: dict
    env_url: str
    env_user: str
    env_password: str


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.post("/issue")
async def load_issue(req: LoadIssueReq):
    svc = get_handover_service()
    try:
        return await svc.load_issue(req.issue_key)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/generate")
async def generate(req: GenerateReq):
    svc = get_handover_service()
    try:
        issue_data = await svc.load_issue(req.issue_key)
        doc = await svc.generate(
            issue_data,
            recording_url=req.recording_url,
            figma_url=req.figma_url,
            notes=req.notes,
            env_url=req.env_url,
            env_user=req.env_user,
            env_password=req.env_password,
            env_hint=req.env_hint,
        )
        return {"doc": doc, "issue_data": issue_data}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@router.post("/push-jira")
async def push_jira(req: PushJiraReq):
    svc = get_handover_service()
    try:
        return await svc.push_jira_comment(req.issue_key, req.doc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@router.post("/confluence")
async def publish_confluence(req: ConfluenceReq):
    svc = get_handover_service()
    try:
        return await svc.publish_confluence(
            req.doc,
            space_key=req.space_key,
            parent_id=req.parent_id,
            existing_page_id=req.page_id,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@router.get("/confluence/spaces")
async def confluence_spaces():
    from app.confluence.client import get_confluence_client
    try:
        return await get_confluence_client().list_spaces()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@router.post("/video-package")
async def video_package(req: VideoPackageReq):
    svc = get_handover_service()
    html = svc.build_video_html(req.doc)
    return {"html": html}


@router.post("/record-video")
async def start_record_video(req: RecordVideoReq, background_tasks: BackgroundTasks):
    """Start a Playwright recording job. Returns job_id for polling."""
    if not req.env_url or not req.env_user:
        raise HTTPException(status_code=400, detail="env_url and env_user are required")
    job_id = str(uuid.uuid4())
    svc = get_handover_service()
    background_tasks.add_task(
        svc.start_video_recording,
        job_id, req.doc, req.env_url, req.env_user, req.env_password,
    )
    _video_jobs[job_id] = {"status": "queued", "progress": 0, "path": None, "error": None}
    return {"job_id": job_id}


@router.get("/record-video/{job_id}")
async def get_record_status(job_id: str):
    job = _video_jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return {
        "job_id": job_id,
        "status": job["status"],
        "progress": job.get("progress", 0),
        "error": job.get("error"),
        "filename": job.get("filename"),
        "mime": job.get("mime"),
    }


@router.get("/record-video/{job_id}/file")
async def download_record_video(job_id: str):
    job = _video_jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job["status"] != "done":
        raise HTTPException(status_code=409, detail=f"Job status: {job['status']}")
    path = job.get("path")
    if not path or not __import__("os").path.exists(path):
        raise HTTPException(status_code=404, detail="Video file not found")
    return FileResponse(
        path,
        media_type=job.get("mime", "video/mp4"),
        filename=job.get("filename", "handover-demo.mp4"),
    )
