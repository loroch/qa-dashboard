---
name: gap-analyzer
description: 'Use as the definition-of-done gate, checking the implementation and tests against the spec and acceptance criteria and listing every requirement not implemented or not tested. Triggers on requests like "is this done", "did we cover every acceptance criterion", "what is left to implement", "does this meet the spec". Do NOT use to find code defects (use code-reviewer); run it after implementation and before review.'
---

# Gap Analyzer (definition-of-done gate)

Protects scarce reviewer and QA capacity by refusing to forward incomplete work. Step 9 of the feature flow (also the Bug-mode done-check, run with `tester`). Sole owner of requirement coverage and tested-or-not: this skill finds requirements that are missing or untested, `code-reviewer` (step 10) finds defects in the code that exists, and the two simplifiers judge complexity, not coverage. The matrix this skill writes is the one input `code-reviewer` reuses for coverage.

## When to use
After implementation and tests, before review. Always, on non-trivial work.

## Steps
1. Load the `refiner` spec + acceptance criteria AND the `test-planner` **QA test plan's criterion-to-scenario coverage map** - that map is the definition-of-done / coverage source for this gate. The planner's **implementation test plan** is the build-loop artifact, NOT the DoD source; do not use it as the coverage input (the two are reconciled at `test-planner` step 1, so only the QA-test-plan coverage map reaches this gate as the DoD input).
2. For each acceptance criterion: is it implemented? is it tested? Cite where (file:line or test name) or mark it MISSING.
2a. Confirm the change **builds/typechecks clean**: a captured `K1-Build:` result (command + clean outcome) is present in `progress.md`, per the orchestrator *Build/typecheck is part of verification* rule. A change that does not compile is NOT done regardless of test status; a missing or failing build result is a blocking gap (route back), and only a genuinely build-less interpreted stack may carry a `K1-Build: n/a` waiver.
2b. Confirm the **UI evidence** for a UI-impacting change: if `progress.md` carries `K1-UI-Change: yes`, a `K1-UI:` line with ACTUAL before/after screenshot references (not placeholder, not described, not `UNVERIFIED`) must be present, per the orchestrator *UI evidence is part of verification* rule. Missing/placeholder/unverified UI evidence on a UI change is a blocking gap (route back); a frontend-path change recorded `K1-UI-Change: no` must carry a one-line reason (a missing reason is itself a gap, and `code-reviewer` separately challenges an implausible `no` against the diff).
3. Check for scope drift: anything implemented that the spec did not ask for.
4. Produce a coverage-of-intent matrix: criterion -> implemented? -> tested? -> evidence.

## Output contract
- The matrix, with every gap called out explicitly. Write it to `progress.md` in a stable form (criterion | implemented (file:line) | tested (test name) | status) so `code-reviewer` can confirm it without re-deriving the coverage. `.k1/progress.md` is committed, so screen it the way `intake` screens its brief, with no human-allowed exception: no names, emails, phone numbers, postal addresses, organizations, locations, other personal details, credentials or customer identifiers.
- An executive summary: done or not-done, the count of unmet criteria, and the most important gap.
- A confidence score that the matrix is complete; below the floor, say what you could not confirm (per `POLICY.md` **Confidence and escalation**).

## Guardrails
- Judge only against the agreed spec/acceptance criteria. Do not invent new requirements.
- A criterion with code but no test is a GAP, not a pass.
- A change that does not build/typecheck is NOT done: treat a missing or failing `K1-Build:` result as a blocking gap, exactly like an untested criterion.
- A UI-impacting change with no actual before/after screenshots is NOT done: treat a `K1-UI-Change: yes` with a missing, placeholder, or `UNVERIFIED` `K1-UI:` line as a blocking gap, exactly like an untested criterion.

## Hand-off
Gaps -> back to `implementer`/`test-author`. Clean -> `code-reviewer`.
