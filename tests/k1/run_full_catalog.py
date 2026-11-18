"""Run the whole Test Studio catalog area by area, then repair + re-run script issues (up to 2 rounds per area).

Uses the dashboard API (default http://localhost:8011/api/classic). Writes are allowed (approved by the user 2026-11-18)
but restricted to QA-AUTO events by the instructions. Results: tests/k1/full_catalog_summary.json + every run in Test Studio.
"""
import json
import os
import sys
import time
import urllib.request

B = os.environ.get("STUDIO_API", "http://localhost:8011/api/classic")
OUT = os.path.join(os.path.dirname(__file__), "full_catalog_summary.json")
AREAS = ["shell", "events_table", "event_details", "cameras", "create_event", "map", "reports", "workspaces", "admin"]
REPAIR_ROUNDS = 2
INSTRUCTIONS = (
    "Full regression of this area on dev1. Writes are approved but ONLY on events you create in this run: create them with "
    "k1.createEvent({ short: 'QA-AUTO <area> <time>' }) and reuse the id; never edit, handle, close or link other events. "
    "After every handle, unhandle (לא לטפל). Revert every setting you change (language, theme, compact view, favourites, "
    "layouts) and delete anything you create that can be deleted (workspaces named 'QA-AUTO ...'). If a test logs out, call "
    "login() again at its end so the next test still works. Log the observed values with log().")


def call(m, p, body=None, t=900):
    r = urllib.request.Request(B + p, method=m, data=json.dumps(body).encode() if body is not None else None,
                               headers={"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(r, timeout=t))


def say(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def wait(rid):
    for _ in range(720):
        d = call("GET", f"/lab/runs/{rid}")
        res = d.get("result") or {}
        if d["status"] == "error" or (d["status"] in ("passed", "failed") and res.get("report")):
            return d
        time.sleep(5)
    return d


def outcome(d):
    res = d.get("result") or {}
    cls = {t["id"]: t["classification"] for t in (res.get("report") or {}).get("tests") or []}
    return {t["id"]: {"title": t["title"], "ok": t["ok"], "error": t.get("error"), "class": cls.get(t["id"], "ok" if t["ok"] else "?"),
                      "run": d["id"]} for t in res.get("tests") or []}


catalog = call("GET", "/studio/catalog")["catalog"]
only = sys.argv[1:] or AREAS
summary = {"started": time.strftime("%Y-%m-%d %H:%M"), "areas": {}}
if sys.argv[1:] and os.path.exists(OUT):   # re-running some areas: keep the other areas' results
    summary = json.load(open(OUT, encoding="utf-8"))
    summary["rerun"] = time.strftime("%Y-%m-%d %H:%M") + " " + ",".join(only)
for area in only:
    a = next(x for x in catalog if x["area"] == area)
    feats = [f["id"] for f in a["features"]]
    say(f"=== {a['title']}: planning {len(feats)} features")
    try:
        plan = call("POST", "/studio/plan", {"features": feats, "instructions": INSTRUCTIONS, "allow_writes": True,
                                             "max_tests": max(6, len(feats) + 2)})
    except Exception as exc:
        say("plan failed", exc); summary["areas"][area] = {"error": f"plan failed: {exc}"}; continue
    rid = call("POST", "/studio/run", {"name": f"Full catalog — {a['title']}", "script": plan["script"], "plan": plan,
                                       "allow_writes": True})["id"]
    say(f"run #{rid} started ({len(plan['tests'])} planned tests)")
    d = wait(rid)
    tests = outcome(d)
    runs = [rid]
    say(f"run #{rid}: {sum(t['ok'] for t in tests.values())}/{len(tests)} passed, status {d['status']}")
    last = d
    for rnd in range(1, REPAIR_ROUNDS + 1):
        todo = [k for k, t in tests.items() if not t["ok"] and t["class"] in ("script_issue", "?")]
        if not todo:
            break
        say(f"repair round {rnd}: {todo}")
        try:
            rep = call("POST", f"/lab/runs/{last['id']}/repair", {})
        except Exception as exc:
            say("repair failed", exc); break
        rplan = {**(plan or {}), "scope": rep["test_ids"], "repair_of": last["id"], "repair_changes": rep["changes"]}
        rr = call("POST", "/studio/run", {"name": f"Repair {rnd} — {a['title']}: {', '.join(rep['test_ids'])}",
                                          "script": rep["script"], "plan": rplan, "allow_writes": True})["id"]
        runs.append(rr)
        last = wait(rr)
        new = outcome(last)
        tests.update(new)
        say(f"repair run #{rr}: {sum(t['ok'] for t in new.values())}/{len(new)} fixed")
    summary["areas"][area] = {"title": a["title"], "runs": runs, "tests": tests,
                              "passed": sum(t["ok"] for t in tests.values()), "total": len(tests)}
    json.dump(summary, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

summary["finished"] = time.strftime("%Y-%m-%d %H:%M")
json.dump(summary, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
say("=== DONE")
for area, s in summary["areas"].items():
    if "error" in s:
        say(area, s["error"]); continue
    say(f"{s['title']}: {s['passed']}/{s['total']} passed (runs {s['runs']})")
    for k, t in s["tests"].items():
        if not t["ok"]:
            say(f"   FAIL {k} [{t['class']}] {t['title']} — {(t['error'] or '')[:120]}")
