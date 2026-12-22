"""
NextGen debugger skill: the k1-core debugger method adapted to K1-NG, plus the lessons it has learned.

- The method and the curated lessons live in the repo (app/skills/nextgen_debugger/SKILL.md and LESSONS.md).
- Lessons learned while the dashboard runs live in data/nextgen_debugger/lessons.json (the persistent volume).
  "Explain failure" proposes one when a failure was the test's, the data's or the environment's fault. A person accepts
  it (it then goes into every prompt) or rejects it. "Export" turns the accepted ones into LESSONS.md text, to fold
  into the repo.
- prompt_block() is what the AI prompts include: the repo's Epic QA bug reproduction, Lab scripts, Explain failure,
  ported tests and Version Validation (NextGen).
"""
import json
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

SKILL_DIR = Path(__file__).parent.parent / "skills" / "nextgen_debugger"
DATA_DIR = Path(__file__).parent.parent.parent / "data" / "nextgen_debugger"
CATEGORIES = ["session", "build", "contract", "data", "permissions", "harness", "repro-logic", "evidence", "repo"]
_LOCK = threading.Lock()
_HEAD = re.compile(r"^### (L-\d+) · ([\w-]+) · (.+)$", re.M)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def _skill() -> dict:
    text = (SKILL_DIR / "SKILL.md").read_text("utf-8")
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, re.S)
    meta = m.group(1) if m else ""
    ver = re.search(r"^version:\s*(\S+)", meta, re.M)
    desc = re.search(r"^description:\s*(.+)$", meta, re.M)
    return {"version": ver.group(1) if ver else "", "description": desc.group(1).strip() if desc else "",
            "body": text[m.end():].strip() if m else text}


def repo_lessons() -> list[dict]:
    text = (SKILL_DIR / "LESSONS.md").read_text("utf-8")
    heads = list(_HEAD.finditer(text))
    out = []
    for i, h in enumerate(heads):
        body = text[h.end(): heads[i + 1].start() if i + 1 < len(heads) else len(text)]
        f = {k.lower(): v.strip() for k, v in re.findall(r"^- (Symptom|Cause|Rule|Source):\s*(.+)$", body, re.M)}
        out.append({"id": h.group(1), "category": h.group(2), "title": h.group(3).strip(), "symptom": f.get("symptom", ""),
                    "cause": f.get("cause", ""), "rule": f.get("rule", ""), "source": f.get("source", ""),
                    "status": "accepted", "origin": "repo"})
    return out


def _file() -> Path:
    return DATA_DIR / "lessons.json"


def runtime_lessons() -> list[dict]:
    try:
        return json.loads(_file().read_text("utf-8"))
    except (OSError, ValueError):
        return []


def _save(items: list[dict]):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = _file().with_suffix(".tmp")
    tmp.write_text(json.dumps(items, ensure_ascii=False, indent=1), "utf-8")
    tmp.replace(_file())


def _clean(d: dict) -> dict:
    cat = d.get("category") if d.get("category") in CATEGORIES else "repro-logic"
    return {"category": cat, **{k: str(d.get(k) or "").strip()[:1500] for k in ("title", "symptom", "cause", "rule", "source")}}


def propose(lesson: dict, run_id: Optional[int] = None, issue_key: Optional[str] = None, accepted: bool = False) -> Optional[dict]:
    """Store a lesson (proposed, or accepted when a person wrote it). Returns None when it is empty or a duplicate."""
    c = _clean(lesson or {})
    if not c["title"] or not c["rule"]:
        return None
    with _LOCK:
        items = runtime_lessons()
        t = _norm(c["title"])
        if any(_norm(x["title"]) == t for x in repo_lessons() + [i for i in items if i.get("status") != "rejected"]):
            return None
        n = max([int(x["id"].split("-")[1]) for x in items] + [0]) + 1
        rec = {"id": f"R-{n:03d}", **c, "status": "accepted" if accepted else "proposed", "origin": "manual" if accepted else "explain",
               "run_id": run_id, "issue_key": issue_key, "created": _now(), "decided": _now() if accepted else None}
        items.append(rec)
        _save(items)
        return rec


def update(lid: str, changes: dict) -> dict:
    with _LOCK:
        items = runtime_lessons()
        rec = next((x for x in items if x["id"] == lid), None)
        if not rec:
            raise ValueError(f"No runtime lesson {lid} (lessons from LESSONS.md are edited in the repo)")
        if "status" in changes:
            if changes["status"] not in ("proposed", "accepted", "rejected"):
                raise ValueError("status must be proposed, accepted or rejected")
            rec["status"] = changes["status"]
            rec["decided"] = _now()
        for k in ("category", "title", "symptom", "cause", "rule", "source"):
            if k in changes:
                rec.update({k: _clean({**rec, k: changes[k]})[k]})
        _save(items)
        return rec


def delete(lid: str):
    with _LOCK:
        items = runtime_lessons()
        if not any(x["id"] == lid for x in items):
            raise ValueError(f"No runtime lesson {lid}")
        _save([x for x in items if x["id"] != lid])


def accepted_lessons() -> list[dict]:
    return repo_lessons() + [x for x in runtime_lessons() if x.get("status") == "accepted"]


def overview() -> dict:
    s = _skill()
    rt = runtime_lessons()
    return {"name": "nextgen-debugger", "version": s["version"], "description": s["description"], "body": s["body"],
            "repo_lessons": repo_lessons(), "runtime_lessons": list(reversed(rt)), "categories": CATEGORIES,
            "counts": {"repo": len(repo_lessons()), "accepted": sum(x["status"] == "accepted" for x in rt),
                       "proposed": sum(x["status"] == "proposed" for x in rt),
                       "rejected": sum(x["status"] == "rejected" for x in rt)},
            "prompt_chars": len(prompt_block())}


def prompt_block(max_lessons_chars: int = 16000) -> str:
    """The skill as AI prompts include it: the method, then every accepted lesson as one compact line."""
    s = _skill()
    lines, size = [], 0
    for x in accepted_lessons():
        ln = f"- {x['id']} [{x['category']}] {x['title']}. Symptom: {x['symptom']} Cause: {x['cause']} RULE: {x['rule']}"
        if size + len(ln) > max_lessons_chars:
            break
        lines.append(ln)
        size += len(ln)
    return (f"\n=== SKILL nextgen-debugger v{s['version']} (apply it; it overrides generic habits) ===\n{s['body']}\n\n"
            f"LESSONS LEARNED ON THIS PRODUCT (failures already diagnosed; check the failure against each before blaming the product):\n"
            + "\n".join(lines) + "\n=== end of skill ===\n")


def export_markdown() -> str:
    """The accepted runtime lessons as LESSONS.md entries, numbered after the repo's last L-NNN."""
    n = max([int(x["id"].split("-")[1]) for x in repo_lessons()] + [0])
    out = []
    for x in (y for y in runtime_lessons() if y.get("status") == "accepted"):
        n += 1
        src = x.get("source") or ", ".join(filter(None, [x.get("issue_key"), f"run #{x['run_id']}" if x.get("run_id") else ""]))
        out.append(f"### L-{n:03d} · {x['category']} · {x['title']}\n- Symptom: {x['symptom']}\n- Cause: {x['cause']}\n"
                   f"- Rule: {x['rule']}\n- Source: {src} (runtime lesson {x['id']})\n")
    return "\n".join(out)


LESSON_SCHEMA = {"type": "object", "properties": {
    "worth_learning": {"type": "boolean"},
    "category": {"type": "string", "enum": CATEGORIES}, "title": {"type": "string"}, "symptom": {"type": "string"},
    "cause": {"type": "string"}, "rule": {"type": "string"}},
    "required": ["worth_learning", "category", "title", "symptom", "cause", "rule"], "additionalProperties": False}
