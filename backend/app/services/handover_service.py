"""
Handover service — AI-powered release handover document generator.

Workflow:
1. Load Jira issue tree (epic + stories + subtasks + AC)
2. Optionally load Figma context from a URL
3. Generate structured handover document via Claude
4. Push as Jira comment
5. Create / update a Confluence page
6. Generate a self-contained HTML video presentation package
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import tempfile
from pathlib import Path
from typing import Optional

import anthropic

from app.config import get_settings
from app.jira.client import JiraClient, get_jira_client
from app.figma.client import get_figma_client
from app.confluence.client import get_confluence_client

logger = logging.getLogger(__name__)

AI_MODEL = "claude-sonnet-4-6"

# In-memory video job registry {job_id: {status, progress, path, mime, filename, error}}
_video_jobs: dict[str, dict] = {}

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _field(issue: dict, *keys: str, default="") -> str:
    cur: dict = issue.get("fields") or {}
    for k in keys:
        if isinstance(cur, dict):
            cur = cur.get(k) or {}
        else:
            return default
    if isinstance(cur, str):
        return cur
    return default


def _ac(issue: dict) -> str:
    """Extract acceptance criteria from customfield_10016 (Jira AC field)."""
    fields = issue.get("fields") or {}
    for key in ("customfield_10016", "customfield_10034", "customfield_10028"):
        val = fields.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()[:3000]
    desc = fields.get("description")
    if isinstance(desc, dict):
        try:
            texts = []
            for block in desc.get("content") or []:
                for inline in block.get("content") or []:
                    if inline.get("type") == "text":
                        texts.append(inline.get("text", ""))
            return " ".join(texts)[:3000]
        except Exception:
            pass
    return ""


# ---------------------------------------------------------------------------
# HandoverService
# ---------------------------------------------------------------------------

class HandoverService:

    def __init__(self):
        self.jira: JiraClient = get_jira_client()
        self.figma = get_figma_client()
        self.confluence = get_confluence_client()

    # ------------------------------------------------------------------
    # 1. Load Issue
    # ------------------------------------------------------------------

    async def load_issue(self, key: str) -> dict:
        key = key.strip().upper()
        issue = await self.jira.get(
            f"/issue/{key}",
            params={"fields": "summary,description,status,issuetype,priority,assignee,fixVersions,customfield_10016,customfield_10034,customfield_10028,subtasks,parent,project"},
        )
        fields = issue.get("fields") or {}

        root = {
            "key": key,
            "summary": fields.get("summary", ""),
            "issuetype": (fields.get("issuetype") or {}).get("name", ""),
            "status": (fields.get("status") or {}).get("name", ""),
            "acceptance_criteria": _ac(issue),
            "fix_versions": [v.get("name", "") for v in (fields.get("fixVersions") or [])],
            "assignee": ((fields.get("assignee") or {}).get("displayName") or ""),
        }

        # Fetch children (epic → stories, story → subtasks)
        children: list[dict] = []
        try:
            jql = f'"Epic Link" = {key} OR parent = {key}'
            result = await self.jira.get("/search", params={"jql": jql, "fields": "summary,status,issuetype,customfield_10016,customfield_10034", "maxResults": 50})
            for iss in (result.get("issues") or []):
                f2 = iss.get("fields") or {}
                children.append({
                    "key": iss.get("key", ""),
                    "summary": f2.get("summary", ""),
                    "issuetype": (f2.get("issuetype") or {}).get("name", ""),
                    "status": (f2.get("status") or {}).get("name", ""),
                    "acceptance_criteria": _ac(iss),
                })
        except Exception as exc:
            logger.warning("Could not fetch children for %s: %s", key, exc)

        # Linked tests & bugs
        linked_tests: list[dict] = []
        linked_bugs: list[dict] = []
        try:
            links_data = await self.jira.get(f"/issue/{key}", params={"fields": "issuelinks"})
            for link in ((links_data.get("fields") or {}).get("issuelinks") or []):
                linked = link.get("outwardIssue") or link.get("inwardIssue") or {}
                if not linked:
                    continue
                lf = linked.get("fields") or {}
                itype = (lf.get("issuetype") or {}).get("name", "")
                entry = {
                    "key": linked.get("key", ""),
                    "summary": lf.get("summary", ""),
                    "status": (lf.get("status") or {}).get("name", ""),
                }
                if "test" in itype.lower():
                    linked_tests.append(entry)
                elif itype.lower() in ("bug", "defect"):
                    linked_bugs.append(entry)
        except Exception as exc:
            logger.warning("Could not fetch links for %s: %s", key, exc)

        # Figma URLs from Jira remote links
        figma_urls: list[str] = []
        try:
            remote_links = await self.jira.get(f"/issue/{key}/remotelink")
            for rl in (remote_links or []):
                url = (rl.get("object") or {}).get("url") or ""
                if "figma.com" in url:
                    figma_urls.append(url)
        except Exception:
            pass

        return {
            "root": root,
            "children": children,
            "linked_tests": linked_tests,
            "linked_bugs": linked_bugs,
            "figma_urls": figma_urls,
            "jira_url": f"{self.jira.base_url}/browse/{key}",
        }

    # ------------------------------------------------------------------
    # 1b. Capture live environment screenshots via Node/Playwright
    # ------------------------------------------------------------------

    async def capture_env(
        self,
        env_url: str,
        env_user: str,
        env_password: str,
        hint: str = "",
    ) -> list[dict]:
        """
        Run the Node Playwright script to screenshot the live K1 environment.
        Returns list of {path, description, b64} dicts — empty on any failure.
        """
        script = Path(__file__).parent.parent / "scripts" / "capture_env.js"
        if not script.exists():
            logger.warning("capture_env.js not found at %s", script)
            return []

        with tempfile.TemporaryDirectory(prefix="handover_caps_") as tmp_dir:
            args_json = json.dumps({
                "url": env_url,
                "user": env_user,
                "password": env_password,
                "hint": hint,
                "out_dir": tmp_dir,
            })
            try:
                proc = await asyncio.create_subprocess_exec(
                    "node", str(script), args_json,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=60)
                if stderr:
                    logger.info("capture_env stderr: %s", stderr.decode()[:500])
                raw = stdout.decode().strip()
                if not raw:
                    return []
                shots = json.loads(raw)
                result = []
                for s in shots:
                    img_path = s.get("path", "")
                    if img_path and os.path.exists(img_path):
                        with open(img_path, "rb") as f:
                            b64 = base64.b64encode(f.read()).decode()
                        result.append({"path": img_path, "description": s.get("description", ""), "b64": b64})
                return result
            except asyncio.TimeoutError:
                logger.warning("capture_env timed out")
                return []
            except Exception as exc:
                logger.warning("capture_env failed: %s", exc)
                return []

    # ------------------------------------------------------------------
    # 2. Generate Handover Document
    # ------------------------------------------------------------------

    async def generate(
        self,
        issue_data: dict,
        recording_url: str = "",
        figma_url: str = "",
        notes: str = "",
        env_url: str = "",
        env_user: str = "",
        env_password: str = "",
        env_hint: str = "",
    ) -> dict:
        s = get_settings()
        if not s.anthropic_api_key:
            raise ValueError("ANTHROPIC_API_KEY is not configured")

        root = issue_data["root"]
        children = issue_data.get("children", [])
        linked_tests = issue_data.get("linked_tests", [])
        linked_bugs = issue_data.get("linked_bugs", [])

        # Build issue text
        issue_text = (
            f"### {root['key']} [{root['issuetype']}] {root['summary']} — {root['status']}\n"
            + (f"AC:\n{root['acceptance_criteria']}\n" if root["acceptance_criteria"] else "")
        )
        for c in children[:20]:
            issue_text += f"\n- {c['key']} [{c['issuetype']}] {c['summary']} ({c['status']})"
            if c.get("acceptance_criteria"):
                issue_text += f"\n  AC: {c['acceptance_criteria'][:400]}"

        figma_context = ""
        if figma_url:
            try:
                fc = await self.figma.get_node_context(figma_url)
                if fc.get("has_content"):
                    figma_context = f"Figma design: {fc.get('title','')} — {fc.get('text_summary','')[:1000]}"
            except Exception as exc:
                logger.warning("Figma context fetch failed: %s", exc)

        # Capture live environment screenshots (best-effort)
        env_shots: list[dict] = []
        if env_url and env_user:
            logger.info("Capturing env screenshots from %s", env_url)
            env_shots = await self.capture_env(env_url, env_user, env_password, hint=env_hint or root["summary"])

        test_summary = f"{len(linked_tests)} linked tests, {len(linked_bugs)} open bugs"
        test_lines = "\n".join(f"  - {t['key']} {t['summary']} ({t['status']})" for t in linked_tests[:10])
        bug_lines = "\n".join(f"  - {b['key']} {b['summary']} ({b['status']})" for b in linked_bugs[:5])

        env_note = ""
        if env_shots:
            env_note = f"LIVE ENVIRONMENT: {len(env_shots)} screenshots captured from {env_url} showing the actual implemented feature. Use them to describe the real UI in the demo_script narration."
        elif env_url:
            env_note = f"LIVE ENVIRONMENT URL: {env_url} (screenshots could not be captured — describe the expected UI from requirements)."

        prompt = f"""You are a senior QA engineer at Kabatone (K1 public-safety platform — Angular web + Node BFF + SQL Server).
Write a full release handover document for the following Jira feature.

ISSUE TREE:
{issue_text[:4000]}

TEST COVERAGE:
{test_summary}
{test_lines}
{bug_lines}

{figma_context}
{env_note}
{f"RECORDING REFERENCE: {recording_url}" if recording_url else ""}
{f"ADDITIONAL NOTES: {notes}" if notes else ""}

The demo_script should have 4-8 slides covering: intro, main feature flow, edge cases, test evidence.
{"Each slide's narration should describe what a viewer sees in the live environment screenshots." if env_shots else ""}
Call the submit_handover tool with your complete analysis."""

        tool_def = {
            "name": "submit_handover",
            "description": "Submit the completed handover document",
            "input_schema": {
                "type": "object",
                "properties": {
                    "feature_name": {"type": "string"},
                    "version": {"type": "string"},
                    "overview": {"type": "string"},
                    "how_it_works": {"type": "array", "items": {"type": "string"}},
                    "requirements": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": {"type": "string"},
                                "text": {"type": "string"},
                                "status": {"type": "string", "enum": ["verified", "partial", "not_tested"]},
                            },
                            "required": ["id", "text", "status"],
                        },
                    },
                    "test_coverage": {
                        "type": "object",
                        "properties": {
                            "summary": {"type": "string"},
                            "linked_tests": {"type": "integer"},
                            "open_bugs": {"type": "integer"},
                            "recommendation": {"type": "string", "enum": ["pass", "conditional", "not_ready"]},
                        },
                        "required": ["summary", "linked_tests", "open_bugs", "recommendation"],
                    },
                    "demo_script": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "slide": {"type": "integer"},
                                "title": {"type": "string"},
                                "content": {"type": "string"},
                                "action": {"type": "string"},
                                "narration": {"type": "string"},
                            },
                            "required": ["slide", "title", "content", "action", "narration"],
                        },
                    },
                    "risks": {"type": "array", "items": {"type": "string"}},
                    "sign_off_notes": {"type": "string"},
                },
                "required": ["feature_name", "version", "overview", "how_it_works", "requirements",
                             "test_coverage", "demo_script", "risks", "sign_off_notes"],
            },
        }

        client = anthropic.AsyncAnthropic(api_key=s.anthropic_api_key, timeout=300.0)

        # Build user message — include vision images if screenshots captured
        if env_shots:
            content: list = [{"type": "text", "text": prompt}]
            for sh in env_shots[:3]:
                content.append({
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": "image/jpeg",
                        "data": sh["b64"],
                    },
                })
                content.append({"type": "text", "text": f"[Screenshot: {sh['description']}]"})
        else:
            content = prompt

        msg = await client.messages.create(
            model=AI_MODEL,
            max_tokens=6000,
            tools=[tool_def],
            tool_choice={"type": "tool", "name": "submit_handover"},
            messages=[{"role": "user", "content": content}],
        )
        tool_block = next((b for b in msg.content if getattr(b, "type", "") == "tool_use"), None)
        if not tool_block:
            raise RuntimeError("AI did not return structured output")
        doc = tool_block.input
        doc["issue_key"] = root["key"]
        doc["issue_summary"] = root["summary"]
        doc["jira_url"] = issue_data.get("jira_url", "")
        doc["recording_url"] = recording_url
        doc["figma_url"] = figma_url
        doc["env_url"] = env_url
        # Attach screenshots (b64) so the HTML builder can embed them
        doc["env_screenshots"] = [{"description": s["description"], "b64": s["b64"]} for s in env_shots]
        return doc

    # ------------------------------------------------------------------
    # 3. Push to Jira as a comment
    # ------------------------------------------------------------------

    async def push_jira_comment(self, issue_key: str, doc: dict) -> dict:
        feature = doc.get("feature_name", doc.get("issue_summary", ""))
        recs = doc.get("requirements") or []
        script_lines = []
        for slide in (doc.get("demo_script") or []):
            script_lines.append(f"**Slide {slide['slide']}: {slide['title']}**")
            script_lines.append(slide.get("content", ""))
        risks = "\n".join(f"• {r}" for r in (doc.get("risks") or []))
        how = "\n".join(f"{i+1}. {s}" for i, s in enumerate(doc.get("how_it_works") or []))
        req_lines = "\n".join(
            f"• [{r.get('status','?').upper()}] {r.get('id','')} — {r.get('text','')}"
            for r in recs[:20]
        )
        tc = doc.get("test_coverage") or {}
        body = f"""🚀 **HANDOVER DOCUMENT — {feature}**

{doc.get('overview', '')}

---
**How it works:**
{how}

---
**Requirements coverage:**
{req_lines}

---
**Test coverage:** {tc.get('summary', '')}
• Linked tests: {tc.get('linked_tests', 0)}  |  Open bugs: {tc.get('open_bugs', 0)}  |  Recommendation: {tc.get('recommendation', 'TBD').upper()}

---
**Risks:**
{risks}

---
**QA Sign-off:**
{doc.get('sign_off_notes', '')}

{f"🎥 Recording: {doc['recording_url']}" if doc.get('recording_url') else ""}
{f"🎨 Figma: {doc['figma_url']}" if doc.get('figma_url') else ""}
"""
        payload = {
            "body": {
                "type": "doc",
                "version": 1,
                "content": [
                    {"type": "paragraph", "content": [{"type": "text", "text": body}]}
                ],
            }
        }
        result = await self.jira.post(f"/issue/{issue_key}/comment", json=payload)
        return {"ok": True, "comment_id": result.get("id"), "url": f"{self.jira.base_url}/browse/{issue_key}"}

    # ------------------------------------------------------------------
    # 4. Confluence page
    # ------------------------------------------------------------------

    async def publish_confluence(
        self,
        doc: dict,
        space_key: str,
        parent_id: Optional[str] = None,
        existing_page_id: Optional[str] = None,
    ) -> dict:
        feature = doc.get("feature_name", doc.get("issue_key", "Handover"))
        title = f"[Handover] {doc.get('issue_key','')} — {feature}"
        html = self._build_confluence_html(doc)
        return await get_confluence_client().upsert_page(
            space_key=space_key,
            title=title,
            body_html=html,
            parent_id=parent_id,
            page_id=existing_page_id,
        )

    def _build_confluence_html(self, doc: dict) -> str:
        feature = doc.get("feature_name", "")
        issue_key = doc.get("issue_key", "")
        jira_url = doc.get("jira_url", "")
        recording = doc.get("recording_url", "")
        figma = doc.get("figma_url", "")
        tc = doc.get("test_coverage") or {}
        rec_color = {"pass": "green", "conditional": "yellow", "not_ready": "red"}.get(
            tc.get("recommendation", ""), "grey"
        )

        how_items = "".join(f"<li>{s}</li>" for s in (doc.get("how_it_works") or []))
        req_rows = "".join(
            f"<tr><td>{r.get('id','')}</td><td>{r.get('text','')}</td>"
            f"<td><ac:structured-macro ac:name='status'><ac:parameter ac:name='colour'>"
            f"{'Green' if r.get('status')=='verified' else 'Yellow' if r.get('status')=='partial' else 'Grey'}"
            f"</ac:parameter><ac:parameter ac:name='title'>{r.get('status','').upper()}</ac:parameter></ac:structured-macro></td></tr>"
            for r in (doc.get("requirements") or [])[:30]
        )
        risk_items = "".join(f"<li>{r}</li>" for r in (doc.get("risks") or []))
        slides_html = ""
        for sl in (doc.get("demo_script") or []):
            slides_html += (
                f"<h4>Slide {sl.get('slide')}: {sl.get('title','')}</h4>"
                f"<p><strong>Show:</strong> {sl.get('action','')}</p>"
                f"<p>{sl.get('content','')}</p>"
                f"<ac:structured-macro ac:name='info'><ac:rich-text-body><p><em>Narration: {sl.get('narration','')}</em></p></ac:rich-text-body></ac:structured-macro>"
            )

        return f"""
<h1>🚀 Handover: {feature}</h1>
<p><strong>Jira:</strong> <a href="{jira_url}">{issue_key}</a>
{f'| <strong>Recording:</strong> <a href="{recording}">Watch recording</a>' if recording else ''}
{f'| <strong>Figma:</strong> <a href="{figma}">View design</a>' if figma else ''}
</p>
<p>{doc.get('overview','')}</p>

<h2>How it works</h2>
<ol>{how_items}</ol>

<h2>Requirements Coverage</h2>
<table>
  <tr><th>ID</th><th>Requirement</th><th>Status</th></tr>
  {req_rows}
</table>

<h2>Test Coverage</h2>
<ac:structured-macro ac:name="status">
  <ac:parameter ac:name="colour">{rec_color.capitalize()}</ac:parameter>
  <ac:parameter ac:name="title">Recommendation: {tc.get('recommendation','TBD').upper()}</ac:parameter>
</ac:structured-macro>
<p>{tc.get('summary','')}</p>
<ul>
  <li>Linked tests: {tc.get('linked_tests',0)}</li>
  <li>Open bugs: {tc.get('open_bugs',0)}</li>
</ul>

<h2>Risks</h2>
<ul>{risk_items}</ul>

<h2>Demo Script (Video Slides)</h2>
{slides_html}

<h2>QA Sign-off</h2>
<p>{doc.get('sign_off_notes','')}</p>
"""

    # ------------------------------------------------------------------
    # 5. HTML Video Package
    # ------------------------------------------------------------------
    # 5b. Generate real MP4/WebM demo video via Playwright recording
    # ------------------------------------------------------------------

    async def generate_play_script(self, doc: dict, env_url: str, env_user: str, env_password: str) -> str:
        """Ask Claude to write a Playwright JS body that demos the feature in the K1 live environment."""
        s = get_settings()
        feature = doc.get("feature_name", doc.get("issue_summary", "Feature"))
        slides = doc.get("demo_script") or []
        how = doc.get("how_it_works") or []

        steps_text = ""
        for sl in slides:
            steps_text += f"\n  Slide {sl.get('slide','')} — {sl.get('title','')}: {sl.get('action','')}"
        if not steps_text and how:
            for i, h in enumerate(how[:6], 1):
                steps_text += f"\n  Step {i}: {h}"

        prompt = f"""You are writing a Playwright automation script for the K1 public-safety platform.
Platform: Angular SPA at {env_url}
Feature: {feature}
Overview: {doc.get('overview','')[:600]}

Demo steps to simulate (in order):
{steps_text}

Write ONLY a JavaScript function BODY (no imports, no browser launch, no module.exports).
Available in scope: page (Playwright Page), showTitle(text, durationMs), url, user, password

Rules:
1. Start with: await page.goto(url, {{waitUntil:'domcontentloaded',timeout:30000}});
2. Login: fill username (try 'input[type="text"]' then 'input[name*="user" i]'), fill password (input[type="password"]), click submit button or press Enter; wait 4000ms for app to load
3. For each demo step: call await showTitle('Step N: title', 4000) then perform the action (click nav items, interact with UI). Use text-based locators: page.getByText('label'), page.locator('text=label')
4. Use try/catch around each navigation step so failures don't stop the recording
5. After each step: await page.waitForTimeout(4000) so the viewer can see the UI
6. Total target duration: 60-90 seconds
7. At the end: await showTitle('Demo complete — {feature}', 4000); await page.waitForTimeout(4000);
8. K1 nav structure: Angular Material sidenav, items are <mat-list-item> or <a> tags with Hebrew or English text
9. Do NOT include any require() or import statements

Respond with ONLY the JavaScript body — no markdown, no explanation."""

        client = anthropic.AsyncAnthropic(api_key=s.anthropic_api_key, timeout=60.0)
        msg = await client.messages.create(
            model=AI_MODEL,
            max_tokens=3000,
            messages=[{"role": "user", "content": prompt}],
        )
        import re
        raw = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")
        raw = raw.strip()
        # Extract from markdown code block wherever it appears
        match = re.search(r'```(?:javascript|js)?\n([\s\S]*?)```', raw)
        if match:
            raw = match.group(1)
        elif raw.startswith("```"):
            # Bare opening fence with no language tag
            raw = raw.split("\n", 1)[-1]
            if raw.endswith("```"):
                raw = raw.rsplit("```", 1)[0]
        raw = raw.strip()
        logger.info("Generated play_script (%d chars): %.300s", len(raw), raw)
        return raw

    async def start_video_recording(
        self,
        job_id: str,
        doc: dict,
        env_url: str,
        env_user: str,
        env_password: str,
    ) -> None:
        """Background task: generate play script, run Playwright recorder, convert to MP4 if possible."""
        _video_jobs[job_id] = {"status": "generating_script", "progress": 10, "path": None, "error": None}
        try:
            play_script = await self.generate_play_script(doc, env_url, env_user, env_password)
            _video_jobs[job_id]["status"] = "recording"
            _video_jobs[job_id]["progress"] = 30

            script = Path(__file__).parent.parent / "scripts" / "record_video.js"
            out_dir = f"/tmp/handover_vid_{job_id}"
            args_json = json.dumps({
                "url": env_url,
                "user": env_user,
                "password": env_password,
                "out_dir": out_dir,
                "play_script": play_script,
                "feature_name": doc.get("feature_name", "Feature Demo"),
            })

            proc = await asyncio.create_subprocess_exec(
                "node", str(script), args_json,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=180)
            if stderr:
                logger.info("record_video stderr: %s", stderr.decode()[:1000])

            result = json.loads(stdout.decode().strip() or "{}")
            if result.get("error"):
                raise RuntimeError(result["error"])

            webm_path = result.get("video_path", "")
            if not webm_path or not os.path.exists(webm_path):
                raise RuntimeError("No video file produced")

            _video_jobs[job_id]["progress"] = 80

            # Try to convert to MP4 with ffmpeg
            mp4_path = webm_path.replace(".webm", ".mp4")
            try:
                conv = await asyncio.create_subprocess_exec(
                    "ffmpeg", "-y", "-i", webm_path,
                    "-c:v", "libx264", "-preset", "fast", "-crf", "23",
                    "-movflags", "+faststart", "-an", mp4_path,
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                )
                await asyncio.wait_for(conv.communicate(), timeout=120)
                if os.path.exists(mp4_path) and os.path.getsize(mp4_path) > 10000:
                    os.remove(webm_path)
                    final_path = mp4_path
                    mime = "video/mp4"
                else:
                    final_path = webm_path
                    mime = "video/webm"
            except Exception:
                final_path = webm_path
                mime = "video/webm"

            _video_jobs[job_id].update({
                "status": "done",
                "progress": 100,
                "path": final_path,
                "mime": mime,
                "filename": f"{doc.get('issue_key','demo')}-handover.{'mp4' if mime=='video/mp4' else 'webm'}",
            })

        except asyncio.TimeoutError:
            _video_jobs[job_id].update({"status": "error", "error": "Recording timed out (>3 min)"})
        except Exception as exc:
            logger.error("Video recording failed: %s", exc, exc_info=True)
            _video_jobs[job_id].update({"status": "error", "error": str(exc)})

    # ------------------------------------------------------------------
    # 5c. HTML slide presentation builder
    # ------------------------------------------------------------------

    def build_video_html(self, doc: dict) -> str:
        feature = doc.get("feature_name", doc.get("issue_key", "Feature Handover"))
        issue_key = doc.get("issue_key", "")
        slides = doc.get("demo_script") or []
        recording = doc.get("recording_url", "")
        figma = doc.get("figma_url", "")

        # Synthesise slides from how_it_works when AI didn't produce demo_script
        if not slides:
            how = doc.get("how_it_works") or []
            reqs = doc.get("requirements") or []
            risks = doc.get("risks") or []
            tc = doc.get("test_coverage") or {}
            if how:
                slides.append({"slide": 1, "title": "How It Works", "content": "\n".join(f"• {s}" for s in how[:6]), "action": "Walk through the main feature flow", "narration": doc.get("overview", "")})
            if reqs:
                slides.append({"slide": 2, "title": "Requirements Coverage", "content": "\n".join(f"• [{r.get('status','?')}] {r.get('text','')[:100]}" for r in reqs[:5]), "action": "Show requirements in Jira", "narration": f"This feature covers {len(reqs)} requirements. Test coverage: {tc.get('summary','')}"})
            if risks:
                slides.append({"slide": 3, "title": "Risks & Sign-off", "content": "\n".join(f"• {r}" for r in risks[:4]), "action": "Review risk matrix", "narration": doc.get("sign_off_notes", "")})
            if not slides:
                slides.append({"slide": 1, "title": feature, "content": doc.get("overview", ""), "action": "Feature demo", "narration": doc.get("overview", "")})

        # Attach env screenshots to slides (round-robin)
        env_shots = doc.get("env_screenshots") or []
        if env_shots:
            for i, sl in enumerate(slides):
                shot = env_shots[i % len(env_shots)]
                sl["screenshot_b64"] = shot["b64"]
                sl["screenshot_desc"] = shot["description"]

        slides_js = json.dumps(slides)

        return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{feature} — Handover Presentation</title>
<style>
  *{{box-sizing:border-box;margin:0;padding:0}}
  body{{font-family:'Segoe UI',system-ui,sans-serif;background:#0f172a;color:#f1f5f9;min-height:100vh;display:flex;flex-direction:column}}
  header{{background:#1e293b;padding:16px 24px;display:flex;align-items:center;gap:16px;border-bottom:1px solid #334155}}
  header h1{{font-size:1.1rem;font-weight:700;color:#e2e8f0;flex:1}}
  header .badge{{background:#6366f1;color:#fff;font-size:.75rem;font-weight:600;padding:3px 10px;border-radius:99px}}
  .stage{{flex:1;display:flex;align-items:center;justify-content:center;padding:32px;min-height:0}}
  .slide{{background:#1e293b;border-radius:16px;width:100%;max-width:900px;padding:48px;position:relative;box-shadow:0 25px 60px rgba(0,0,0,.5)}}
  .slide-num{{position:absolute;top:20px;right:24px;font-size:.75rem;color:#64748b;font-weight:600}}
  .slide h2{{font-size:2rem;font-weight:800;color:#e2e8f0;margin-bottom:24px;line-height:1.2}}
  .slide .content{{font-size:1.05rem;color:#94a3b8;line-height:1.75;white-space:pre-wrap;margin-bottom:20px}}
  .slide .action{{background:#0f172a;border-left:3px solid #6366f1;padding:12px 16px;border-radius:0 8px 8px 0;font-size:.9rem;color:#a5b4fc;margin-bottom:16px}}
  .slide .action strong{{color:#818cf8}}
  .narration{{background:#0f172a;border:1px solid #334155;border-radius:12px;padding:16px 20px;margin-top:20px}}
  .narration p{{font-size:.85rem;color:#64748b;font-style:italic;line-height:1.6}}
  .narration .label{{font-size:.7rem;font-weight:700;color:#6366f1;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px}}
  .controls{{background:#1e293b;padding:16px 24px;display:flex;align-items:center;justify-content:center;gap:12px;border-top:1px solid #334155}}
  .btn{{background:#334155;color:#e2e8f0;border:none;padding:9px 20px;border-radius:8px;cursor:pointer;font-size:.85rem;font-weight:600;transition:all .15s}}
  .btn:hover{{background:#475569}}
  .btn.primary{{background:#6366f1;color:#fff}}
  .btn.primary:hover{{background:#818cf8}}
  .progress{{display:flex;gap:6px;align-items:center}}
  .dot{{width:8px;height:8px;border-radius:50%;background:#334155;cursor:pointer;transition:all .2s}}
  .dot.active{{background:#6366f1;width:20px;border-radius:4px}}
  .links{{display:flex;gap:12px;align-items:center;flex-wrap:wrap}}
  .links a{{color:#6366f1;font-size:.8rem;text-decoration:none;display:flex;align-items:center;gap:4px}}
  .links a:hover{{color:#818cf8;text-decoration:underline}}
  .overview-slide h2{{font-size:1.4rem;color:#6366f1;margin-bottom:8px}}
  .overview-slide .overview{{font-size:1.1rem;color:#e2e8f0;line-height:1.75;margin-bottom:20px}}
  @media(prefers-color-scheme:light){{body{{background:#f8fafc;color:#1e293b}}
    .slide{{background:#fff;box-shadow:0 4px 24px rgba(0,0,0,.08)}}
    .slide h2{{color:#0f172a}}.slide .content{{color:#475569}}
    .slide .action{{background:#f1f5f9;color:#6366f1}}
    .narration{{background:#f8fafc;border-color:#e2e8f0}}.narration p{{color:#64748b}}
    header{{background:#fff;border-color:#e2e8f0}}.controls{{background:#fff;border-color:#e2e8f0}}
    .dot{{background:#e2e8f0}}.btn{{background:#f1f5f9;color:#1e293b}}
  }}
</style>
</head>
<body>
<header>
  <span class="badge">{issue_key}</span>
  <h1>{feature} — Handover Presentation</h1>
  <div class="links">
    {f'<a href="{recording}" target="_blank">🎥 Recording</a>' if recording else ''}
    {f'<a href="{figma}" target="_blank">🎨 Figma</a>' if figma else ''}
  </div>
</header>
<div class="stage" id="stage"></div>
<div class="controls">
  <button class="btn" id="prevBtn" onclick="go(-1)">← Prev</button>
  <div class="progress" id="progress"></div>
  <button class="btn primary" id="nextBtn" onclick="go(1)">Next →</button>
</div>
<script>
const OVERVIEW = {{
  title: "Overview",
  content: {json.dumps(doc.get('overview',''))},
  action: "Introduction",
  narration: {json.dumps((doc.get('how_it_works') or [''])[:3].__class__.__name__ and ', '.join((doc.get('how_it_works') or ['Feature walkthrough'])[: 2]))},
  isOverview: true
}};
const SLIDES = [OVERVIEW, ...{slides_js}];
let cur = 0;

function render() {{
  const sl = SLIDES[cur];
  const stage = document.getElementById('stage');
  const isOverview = sl.isOverview;
  stage.innerHTML = `
    <div class="slide ${{isOverview ? 'overview-slide' : ''}}">
      <div class="slide-num">${{cur+1}} / ${{SLIDES.length}}</div>
      <h2>${{sl.title || sl.slide && 'Slide '+sl.slide || 'Slide'}}</h2>
      ${{isOverview
        ? `<div class="overview">${{sl.content}}</div>`
        : `<div class="content">${{(sl.content||'').replace(/\\n/g,'<br>')}}</div>`
      }}
      ${{sl.screenshot_b64 ? `<div style="margin:16px 0;border-radius:10px;overflow:hidden;border:2px solid #334155;"><img src="data:image/jpeg;base64,${{sl.screenshot_b64}}" alt="${{sl.screenshot_desc||'screenshot'}}" style="width:100%;display:block;max-height:340px;object-fit:cover;"><div style="background:#0f172a;padding:6px 12px;font-size:.7rem;color:#64748b;">${{sl.screenshot_desc||'Live environment screenshot'}}</div></div>` : ''}}
      ${{sl.action ? `<div class="action"><strong>🖥 Demonstrate:</strong> ${{sl.action}}</div>` : ''}}
      ${{sl.narration ? `<div class="narration"><div class="label">🎙 Narration script</div><p>${{sl.narration}}</p></div>` : ''}}
    </div>`;
  document.getElementById('prevBtn').disabled = cur === 0;
  document.getElementById('nextBtn').textContent = cur === SLIDES.length-1 ? '✓ Done' : 'Next →';
  const prog = document.getElementById('progress');
  prog.innerHTML = SLIDES.map((_,i) => `<div class="dot ${{i===cur?'active':''}}" onclick="jump(${{i}})"></div>`).join('');
}}

function go(d) {{ cur = Math.max(0, Math.min(SLIDES.length-1, cur+d)); render(); }}
function jump(i) {{ cur=i; render(); }}
document.addEventListener('keydown', e => {{
  if(e.key==='ArrowRight'||e.key==='Space') go(1);
  if(e.key==='ArrowLeft') go(-1);
}});
render();
</script>
</body>
</html>"""


# ---------------------------------------------------------------------------
# Singleton
# ---------------------------------------------------------------------------

_svc: Optional[HandoverService] = None


def get_handover_service() -> HandoverService:
    global _svc
    if _svc is None:
        _svc = HandoverService()
    return _svc
