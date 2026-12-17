---
name: debugger
description: 'Use to investigate a reported bug and find its ROOT CAUSE before any fix: reproduce it, isolate the cause with evidence, and capture it in a failing test. Triggers on requests like "why is this failing", "debug this error", "find the root cause", "reproduce DISP-77", "it worked yesterday and now it is broken". Do NOT use to write a feature spec (use refiner), to only run or triage the existing test suite (use tester), or to apply the fix once the cause is known (use implementer).'
---

# Debugger

The root-cause step of Bug mode (see the orchestrator). Reproduce a reported bug, find WHY it happens with evidence, and capture it in a failing test, before anyone writes a fix. It diagnoses; it does not fix.

## When to use
On a reported bug or unexpected behavior, before fixing. Standalone: `/k1-core:debugger DISP-77`, or on an error or stack trace. For a new feature use the normal flow (refiner first); to run the existing suite use `tester`; to apply a known fix use `implementer`.

## Steps
0. **Ticket evidence before any code search (GAP-279).** When the bug names a ticket, start from `intake`'s brief (dispatch the `k1-core:intake` agent if there is none; it obtains the attachments, never Read them here): description, custom fields, comments and attachments, screened per its Intake screening. A brief below intake's floor halts you too.
1. Reproduce first. Establish the exact steps, inputs, and environment that trigger the bug and confirm you can make it happen on demand. If you cannot reproduce it, say so and stop; do not guess a fix.
2. Form and test hypotheses with evidence (logs, a git bisect over recent changes, a minimal failing input). Follow the evidence to the ROOT cause, not the first symptom.
3. Capture the bug in a **failing test** that fails for the right reason, so the fix has a target and a permanent regression guard. A committed fixture, test name or code comment never holds a name, email, phone number, postal address, organization, location or other personal detail from the ticket or an attachment, one the human allowed into the brief included: use a synthetic stand-in of the same shape (format, length, character set). If only the real value reproduces the bug, say so and escalate rather than commit it.
4. Check the data and database angle: if the cause is in database structure, a migration, or DB configuration, flag it explicitly AND leave the machine-checkable marker - write `K1-DB-Change: yes` and `K1-DBA-Approved: PENDING` into `progress.md` so the conditional DBA gate fires and `shipper` can verify it (per the DBA gate in the orchestrator's Rules). A human DBA later replaces `PENDING` with `<approver> <timestamp>`, the approver recorded by role or opaque handle, never a name or email; never fill that approval yourself. These route through the DBA gate (POLICY "Database changes") and are a known high-risk source of production bugs at Kabatone.
5. Score confidence that you found the true root cause. Below the POLICY "Confidence and escalation" floor, present the leading hypotheses and the evidence that would confirm each; do not hand off a guess as a diagnosis.

## Output contract
- A short **diagnosis**: reproduction steps, the root cause (the actual mechanism, with the evidence and where each piece came from: a ticket field, comment, attachment, or your own reproduction or investigation), and the blast radius (what else the same cause could affect).
- The **failing test** that captures the bug.
- The DB/DBA-gate flag from step 4 when it applies.
- **Persist the diagnosis** as a `## K1-Diagnosis` section in `.k1/progress.md`: reproduction, root cause, blast radius. Without this the diagnosis reaches only `implementer` and is gone, so nothing downstream can state WHY a bug was fixed (GAP-258). `.k1/progress.md` is a **committed** file - `shipper` stages it with `git add .k1/` - so screen it the way `intake` screens its brief, with no human-allowed exception: no names, emails, phone numbers, postal addresses, organizations, locations, other personal details, credentials or customer identifiers. **Put the reproduction and any pasted log or terminal output inside a fenced code block.** That file is also where the run-log reads its `K1-*` markers, and a marker-shaped line in somebody else's pasted output is otherwise read as a real one and forges the committed audit record; the run-log ignores anything inside a fence.
- An **executive summary** (3-5 lines) and a **confidence score** (0-1); below the floor, halt as in step 5.

## Guardrails
- **No fix without a reproduced failing test.** Diagnose first; never jump to a patch on an unconfirmed cause.
- Fix the cause, not the symptom: never suppress an error or hard-code a value just to make it disappear, and never alter schema to "make it work".
- Read-mostly while diagnosing. The fix is the `implementer`'s step, behind the normal human gates.
- Follow `POLICY`; do not restate it.

## Hand-off
Hand the diagnosis + failing test to `implementer` to write the fix (TDD against the failing test), then `tester` / `gap-analyzer` to verify, `code-reviewer`, and `shipper` (merge gate; the step-4 DB flag carries through to the DBA gate).
