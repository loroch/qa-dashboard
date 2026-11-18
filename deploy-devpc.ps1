# ==============================================================================
#  QA Dashboard - Dev-PC Deployment Patch
#
#  Applies three changes that add AI-content persistence:
#    1. db.py           -- AiContentORM table class
#    2. coverage.py     -- /ai-content GET + POST endpoints
#    3. coverage_service.py -- max_tokens 2000->4000 for handover criteria
#
#  HOW TO RUN on the Dev-PC (as Administrator or with Bypass policy):
#    Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
#    .\deploy-devpc.ps1
#  Or pass the project root if it differs:
#    .\deploy-devpc.ps1 -Root "D:\projects\qa-dashboard"
# ==============================================================================

param([string]$Root = "C:\qa-dashboard")

function Write-UTF8 {
    param([string]$Path, [string]$Content)
    $enc = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $enc)
}

function OK   { param($msg) Write-Host " $msg" -ForegroundColor Green }
function SKIP { param($msg) Write-Host " $msg" -ForegroundColor Yellow }
function ERR  { param($msg) Write-Host " $msg" -ForegroundColor Red }

if (-not (Test-Path $Root)) {
    Write-Host "ERROR: Project not found at $Root" -ForegroundColor Red
    Write-Host "Pass the correct path: .\deploy-devpc.ps1 -Root 'C:\your\path'"
    exit 1
}

Write-Host "Patching QA Dashboard at: $Root" -ForegroundColor Cyan
Write-Host ""

# ==============================================================================
# PATCH 1 - db.py  (add AiContentORM class)
# ==============================================================================
Write-Host "[1/3] backend\app\database\db.py" -NoNewline

$dbPath = "$Root\backend\app\database\db.py"
if (-not (Test-Path $dbPath)) { ERR "file not found: $dbPath"; exit 1 }

$dbContent = Get-Content $dbPath -Raw

if ($dbContent -match 'AiContentORM') {
    SKIP "already patched (AiContentORM exists)"
} else {
    # New class to insert
    $aiClass = @'


class AiContentORM(Base):
    """Persisted AI-generated content (test plans, handover criteria) keyed by Jira issue key.
    Survives page reloads -- one row per (issue_key, content_type) pair."""
    __tablename__ = "ai_content"

    id = Column(Integer, primary_key=True, autoincrement=True)
    issue_key = Column(String(50), nullable=False, index=True)
    content_type = Column(String(50), nullable=False)  # test_plan | handover_criteria
    content = Column(Text, nullable=False)             # JSON-serialised AI output
    generated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

'@

    # Insert before the engine section
    $marker = "# Engine and session factory"
    $idx = $dbContent.IndexOf($marker)
    if ($idx -lt 0) { ERR "marker '# Engine and session factory' not found in db.py"; exit 1 }

    $newDb = $dbContent.Substring(0, $idx) + $aiClass + $dbContent.Substring($idx)
    Write-UTF8 $dbPath $newDb
    OK "done (AiContentORM added)"
}

# ==============================================================================
# PATCH 2 - coverage.py  (add imports + ai-content endpoints)
# ==============================================================================
Write-Host "[2/3] backend\app\api\routes\coverage.py" -NoNewline

$covPath = "$Root\backend\app\api\routes\coverage.py"
if (-not (Test-Path $covPath)) { ERR "file not found: $covPath"; exit 1 }

$covContent = Get-Content $covPath -Raw

if ($covContent -match 'ai-content') {
    SKIP "already patched (ai-content endpoints exist)"
} else {
    # Add missing imports
    if ($covContent -notmatch 'import json') {
        $covContent = $covContent -replace 'import logging', "import json`nimport logging"
    }
    if ($covContent -notmatch 'from datetime import') {
        $covContent = $covContent -replace 'import logging', "import logging`nfrom datetime import datetime, timezone"
    }
    if ($covContent -notmatch 'from sqlalchemy import select') {
        $covContent = $covContent -replace 'from fastapi import', "from sqlalchemy import select`nfrom fastapi import"
    }
    if ($covContent -notmatch 'AiContentORM') {
        $covContent = $covContent -replace 'from app.jira.client import', "from app.database.db import AiContentORM, get_session_factory`nfrom app.jira.client import"
    }

    # Append AI content endpoints
    $endpoints = @'


# -- AI Content persistence ---------------------------------------------------

class SaveAiContentRequest(BaseModel):
    issue_key: str
    content_type: str   # test_plan | handover_criteria
    content: dict


@router.get("/ai-content/{issue_key}")
async def get_ai_content(issue_key: str):
    """Return persisted AI content (test plan + handover criteria) for a Jira issue key."""
    factory = get_session_factory()
    async with factory() as session:
        result = await session.execute(
            select(AiContentORM).where(AiContentORM.issue_key == issue_key)
        )
        rows = result.scalars().all()
    out = {}
    for row in rows:
        out[row.content_type] = {
            "content": json.loads(row.content),
            "generated_at": row.generated_at.strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
    return out


@router.post("/ai-content")
async def save_ai_content(body: SaveAiContentRequest):
    """Upsert AI-generated content for an issue key + type pair."""
    factory = get_session_factory()
    now = datetime.now(timezone.utc)
    async with factory() as session:
        result = await session.execute(
            select(AiContentORM).where(
                AiContentORM.issue_key == body.issue_key,
                AiContentORM.content_type == body.content_type,
            )
        )
        row = result.scalar_one_or_none()
        if row:
            row.content = json.dumps(body.content)
            row.generated_at = now
        else:
            session.add(AiContentORM(
                issue_key=body.issue_key,
                content_type=body.content_type,
                content=json.dumps(body.content),
                generated_at=now,
            ))
        await session.commit()
    return {"ok": True, "generated_at": now.strftime("%Y-%m-%dT%H:%M:%SZ")}
'@

    $newCov = $covContent.TrimEnd() + $endpoints + "`n"
    Write-UTF8 $covPath $newCov
    OK "done (ai-content endpoints added)"
}

# ==============================================================================
# PATCH 3 - coverage_service.py  (max_tokens 2000 -> 4000 for handover)
# ==============================================================================
Write-Host "[3/3] backend\app\services\coverage_service.py" -NoNewline

$svcPath = "$Root\backend\app\services\coverage_service.py"
if (-not (Test-Path $svcPath)) { ERR "file not found: $svcPath"; exit 1 }

$svcContent = Get-Content $svcPath -Raw

# Split on the handover function and only patch the second part
$marker = "async def generate_handover_criteria("
$idx = $svcContent.IndexOf($marker)
if ($idx -lt 0) { ERR "generate_handover_criteria not found in coverage_service.py"; exit 1 }

$before = $svcContent.Substring(0, $idx + $marker.Length)
$after  = $svcContent.Substring($idx + $marker.Length)

if ($after -match 'max_tokens=4000') {
    SKIP "already patched (max_tokens=4000)"
} else {
    $after = $after -replace 'max_tokens=2000', 'max_tokens=4000'
    Write-UTF8 $svcPath ($before + $after)
    OK "done (max_tokens 2000 -> 4000)"
}

# ==============================================================================
# Done
# ==============================================================================
Write-Host ""
Write-Host "All patches applied." -ForegroundColor Cyan
Write-Host ""
Write-Host "Restart the backend to load the changes:" -ForegroundColor White
Write-Host "  1. Stop the running uvicorn process (Ctrl+C in its window)"
Write-Host "  2. cd $Root\backend"
Write-Host "  3. python -m uvicorn app.main:app --host 0.0.0.0 --port 8000"
Write-Host ""
Write-Host "The new ai_content DB table is created automatically on first startup." -ForegroundColor Gray
