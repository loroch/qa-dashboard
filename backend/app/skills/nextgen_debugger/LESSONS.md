# NextGen debugger — lessons learned

Each lesson is a failure we already diagnosed. Check every new failure against these before blaming the product.
The format is one `### L-NNN · <category> · <title>` heading per lesson, then the Symptom / Cause / Rule / Source lines.
Categories: session, build, contract, data, permissions, harness, repro-logic, evidence, repo.

### L-001 · session · Single session: another sign-in as the QA account revokes the run
- Symptom: the run lands on `/sign-in?sessionEndReason=revoked` in the middle of a step; the next API calls get 401; the step fails at a selector that "should be there".
- Cause: k1-ng-dev runs with the `identity.single-session` flag (K1NG-2261). Every new sign-in as a user revokes that user's other sessions. A person in a browser, the hub's environment check or a second run signing in as the QA account kills the running session.
- Rule: a `sessionEndReason` in the URL means verdict `environment`, never `product_bug`. Do not sign in as the QA account while a run is live. The harness records the session event, signs in again and retries; more than 3 events means someone keeps using the account.
- Source: run #126 (tour test), 2026-12.

### L-002 · harness · Script never signed in, so every step sat on the sign-in page
- Symptom: every screenshot shows the sign-in page, and there is no `sessionEndReason` in the URL.
- Cause: the generated script did not call `login()` first.
- Rule: the first line of every script is `await step('Sign in', () => login());`. The harness now signs in automatically when it finds itself on `/sign-in` with no reason (counted as `autoLogin`). If that happens, the script is at fault, not the product.
- Source: run #136; verified with run #152.

### L-003 · build · Test the build that is deployed, not develop's head
- Symptom: the check fails on behaviour that the code on develop already fixes, or it calls a route that does not exist yet.
- Cause: the test was generated from `origin/develop`, while k1-ng-dev runs an older build.
- Rule: read the deployed SHA from `{env}/api/v1/version` (`gitSha`) and generate from that ref. If the fix commit is not an ancestor of the deployed SHA, the verdict is `not_deployed`. The build changes often (several times a day), so re-read it for every plan.
- Source: Epic QA code_ref, builds e54647bc → 9ec61e8aa → bf6fdee69.

### L-004 · repo · A stale clone makes every fix look "not deployed"
- Symptom: the fix state says "no fix commit" or "not merged", but Jira says the fix was merged.
- Cause: the monorepo clone could not fetch. The GitLab token lacked `read_repository` ("Code: Download").
- Rule: when the fix state disagrees with Jira, check `fetch_error` and the clone head date before deciding. Say "clone is stale" instead of giving a verdict.
- Source: K1NG-2441 repro context, 2026-12.

### L-005 · contract · Guessed API bodies fail with 400 before reaching the bug
- Symptom: the setup step fails with 400 or 422 on a create (`POST /roles`, `POST /users`…), so the reproduction never runs.
- Cause: the AI guessed the body. `POST /roles` requires `organisationId` (with `name`; `permissions[]` and `denies[]` are optional).
- Rule: use only the routes and body fields from the build's `openapi.json` (`*` = required). Read ids such as `organisationId` from a GET first. A 400 on setup is a `script_issue`, not the bug.
- Source: K1NG-2442.

### L-006 · contract · A new user has no password, and the harness has one identity
- Symptom: a reproduction plan says "create a run-only user and sign in as them".
- Cause: `POST /users` takes `{email*, organisationId*, displayName, jobTitle}` and has no password field. `POST /users/{id}/credential {organisationId*}` returns a `temporaryCredential`, but signing in with it forces a credential change (`mustChangeCredential`), and the harness signs in only as the QA account.
- Rule: a reproduction that needs a second identity throws `SETUP: needs a second account with <permission profile>` and lists the check as manual, until the hub supports a second account. Correction: an earlier version said a new user could never sign in; the temporary credential makes it possible in principle.
- Source: K1NG-2442; corrected after K1NG-2794 run #252.

### L-007 · permissions · One administrator account cannot show permission or visibility bugs
- Symptom: a permission or visibility bug "passes" or cannot be set up. Example: "a tour shows and starts cameras the user may not see".
- Cause: the QA account is an administrator and the author of what it creates, so it sees and may do everything.
- Rule: a permission bug needs a second user lacking the permission. With only the QA account, do not report a pass or a reproduction: report `SETUP:` and a manual check.
- Source: K1NG-2442, K1NG-2443.

### L-008 · data · Missing environment data is SETUP, not the bug
- Symptom: `SETUP: no cameras in the inventory visible to this user`; no PTZ camera; no presets.
- Cause: k1-ng-dev lacks the data the reproduction needs, or the QA account cannot see it.
- Rule: check each precondition in its own step and log the response (count and first items). Verdict `test_data`. Ask for the data to be added, or allow writes so that the test can create it.
- Source: K1NG-2443 run #170.

### L-009 · harness · A read-only run blocks writes with 418
- Symptom: the step fails with `BLOCKED: create a tour`, and the API call shows `418 blocked (read-only run, never sent)`.
- Cause: Epic QA and Version Validation runs are read-only by default. The harness answers writes with 418 and never sends them.
- Rule: a reproduction that must write throws `BLOCKED:`, never `BUG STILL REPRODUCES`. Re-run that single test with "Run again with writes allowed"; the rest of the plan stays read-only.
- Source: K1NG-2442.

### L-010 · repro-logic · Only the bug itself may say BUG STILL REPRODUCES
- Symptom: bugs in Inspection "still fail", but the failure is in setup, sign-in or a selector.
- Cause: the failure messages did not separate the bug from the test's own problems.
- Rule: `BUG STILL REPRODUCES:` only in the `Verify fix` step, and always with the actual observed value (status, body field, text). `SETUP:` for missing data, `BLOCKED:` for read-only writes. Anything else is a `script_issue` until proven otherwise.
- Source: the Inspection-bugs review, 2026-12.

### L-011 · repo · A test-only fix commit may not change the product
- Symptom: the bug is "fixed" and deployed, but it still reproduces.
- Cause: the commit that names the key changed only spec or e2e files (K1NG-2442: 9ed8db5a1).
- Rule: look at the files in the fix diff. If no product code changed, say so in the root cause, and lower the confidence that the bug is fixed.
- Source: K1NG-2442.

### L-012 · repo · A fix on an unmerged branch is not deployed
- Symptom: a commit names the key, but the environment behaves as before.
- Cause: the commit exists only on a feature branch (K1NG-2844: 2649e9dfd).
- Rule: report `on_deploy_branch` and `deployed` for every commit. Branch-only means `not_deployed`.
- Source: K1NG-2441 / K1NG-2844 repro context.

### L-013 · harness · Never wait for networkidle in K1-NG
- Symptom: timeouts on `waitForLoadState('networkidle')`.
- Cause: the app keeps server-sent-event streams open (flags, users, camera status), so the network is never idle.
- Rule: use `open(route)`, which waits for the rendered shell with no spinner, then wait for the specific element you need.
- Source: Lab harness design.

### L-014 · harness · Use api(), never page.request
- Symptom: 401 on every API call made with `page.request`.
- Cause: K1-NG keeps the short-lived Bearer token in memory; the cookie carries only the refresh token.
- Rule: use `api(method, path, body)`. It reuses the Bearer token the signed-in page sent, signs in again on 401 and retries once.
- Source: Lab harness design.

### L-015 · evidence · An API-only step's screenshot is not evidence
- Symptom: the screens of steps 2 and 3 show the same page, unrelated to what the step checked.
- Cause: the step only called `api()`; the browser stayed on the page that was open after sign-in.
- Rule: the evidence of an API step is its calls (request and response). The harness now pictures the calls for API-only steps. In older runs, read "Show what it did & the proof".
- Source: K1NG-2443 run #170.

### L-016 · contract · Never guess nested shapes or enum values
- Symptom: creating a tour fails with 400 on every attempt; the script loops through "likely" shapes (`repeat.mode: loop | continuous | forever`).
- Cause: the nested shapes and enum values were guessed. The real one: `POST /video/tours {name*, repeat*:{mode*: until-stopped|count, count}, steps*:[{cameraId*, dwellSeconds, presetId}], visibility*:{scope*: personal|roles|organisation, organisationId, roleIds}}`.
- Rule: take nested fields and enum values from the contract (which lists them), or copy them from an existing object read with a GET. Never loop over guessed variants against a live server.
- Source: K1NG-2443 runs #170 and #172.

### L-017 · repro-logic · "I can do it in my browser" means compare the account and session first
- Symptom: a person sees and creates tours in the UI, but the run fails on the same screen.
- Cause: the run used the QA account (different permissions or data) or lost its session (L-001). The product was fine.
- Rule: before `product_bug`, compare the account, organisation, permissions, data and session events of the run with the person's.
- Source: the tour test, run #126.

### L-019 · contract · Read ids by their real names: there is often no plain `id`
- Symptom: `SETUP: no cameras in the inventory`, but the UI shows cameras and the API call returned 200 with items.
- Cause: the script mapped `c.id`. K1-NG resources name their id after the resource: inventory items carry `cameraId`, and tours return `tourId` (also `runId`, `roleId`…). The mapped list was empty, while the raw list was not.
- Rule: take field names from the response shape in the contract (`→ {…}`). Before throwing `SETUP:` for an empty list, log the raw item count and the first item. If the raw list is non-empty but the mapped list is empty, it is a `script_issue`.
- Source: K1NG-2443 runs #170 and #172 (the same mistake twice). The contract now lists response shapes with id fields first.

### L-020 · permissions · "Not permitted" cameras do not exist for the QA account
- Symptom: a camera-permission reproduction ends with `SETUP: no camera flagged camera-not-permitted`.
- Cause: a camera is "not permitted" when the camera inventory, row-level secured by organisation scope and grants, does not return it to the viewer (`get-tour.use-case.ts` `cameraAvailability`). The QA account sees every camera on k1-ng-dev (all 9 are unplaced, with no organisation).
- Rule: camera-permission bugs (tour or stream visibility, no-permitted-camera) need a second account scoped to an organisation, plus a camera outside its scope. Without one, report `SETUP:` plus a manual check, and say the developer tests cover it (for K1NG-2443: `tour-run-use-cases.spec.ts`, `tour-management.use-cases.spec.ts`).
- Source: K1NG-2443 fix 73f3022c4.

### L-021 · harness · A wrong page URL silently lands on /overview
- Symptom: `locator.click: Timeout` waiting for a button that exists in the product (e.g. "Add organization"). The failure screenshot and URL show `/overview`, and the pages visited show `/organisations` then `/overview`.
- Cause: the script guessed the page URL from the API name (`/organisations`). Pages live elsewhere and are spelled differently (`/settings/organizations`). Unknown URLs redirect to `/overview` without an error.
- Rule: open only URLs from the build's web routes (the prompt lists them). When a UI step times out, first compare the failure URL with the route the step opened. If it is `/overview`, the route was wrong: verdict `script_issue`.
- Source: K1NG-2830 run #240.

### L-022 · harness · A long story or reproduction overflows the answer
- Symptom: a generated item shows "The answer was cut off (max_tokens)" and has no script.
- Cause: a story with many acceptance criteria (e.g. K1NG-1817 Manage organizations), plus the skill and contract in the prompt, needed more than the 8–12k output budget.
- Rule: script generation uses a streamed 32k budget, with one compact retry: at most 10 steps for the most important criteria, and the rest listed in manual_checks.
- Source: Epic QA plan #17.

### L-023 · contract · A root organisation cannot be created: create test organisations under the existing root
- Symptom: setup fails with 403 "A tenant root organisation is created by provisioning, not by an administrator." The report said "Needs a second account".
- Cause: `POST /organisations` without `parentId` asks for a tenant root. A business rule refuses it for every user (`manage-organisations.use-cases.ts:257`; `docs/audit/ui-api-coverage.md`: 201 with parentId, 403 with parentId null). It is not a permission problem.
- Rule: read the root with `GET /organisations` (the one with no `parentId`) and create every test organisation under it, so the test works in a temporary subtree that Cleanup deletes. A 403 in setup: read the server's message before calling it a permission issue.
- Source: K1NG-1817 run #247.

### L-024 · contract · A saved view's layout.scaling is an array with one entry per cell
- Symptom: setup fails with 400 "layout.scaling must contain no more than 128 elements". The report said "Test data missing".
- Cause: the script sent `scaling: 'fit'`, a string. The contract (`saved-view-http.verify.ts`) sends an array of `cellCount` entries: `layout: { cellCount: 1, locked: false, scaling: [null] }`, `panes: [{ position: 0, cameraId: null }]`.
- Rule: a 400 or 422 validation error in setup means the script built the request wrong (`script_issue`), never missing data. Copy payloads from the API verify / HTTP tests of the resource.
- Source: K1NG-2794 run #246.

### L-025 · harness · Find notices by role, as the developer tests do, not by CSS class
- Symptom: `SCRIPT: no .act-error notice appeared…`, and the report said "BUG STILL REPRODUCES" with the fix deployed.
- Cause: the script located the message by a guessed class (`.act-error`). The fix's own e2e (`organisation-detail.spec.mjs`, commit 1da48a29d) uses `page.getByRole('alert')`. The move controls are the "Move this organization" button, the "Move inside" combobox and the "Move organization" save button.
- Rule: take selectors and accessible names from the developer e2e of the same screen. A failure whose message does not start with `BUG STILL REPRODUCES` is never a reproduction. In particular, `SCRIPT:` means the test's own assumption failed.
- Source: K1NG-2905 run #245.

### L-026 · repro-logic · Read the developer tests before writing a check
- Symptom: in one run, three of four tests failed on guesses (payload, selector, setup rule), and the classifier called them a product bug, missing data and a permission problem.
- Cause: the generator wrote from the ticket text and the contract alone. The fix commits carry e2e, unit and verify tests that already pass on the build, with the real selectors, payloads and setup.
- Rule: the generator now gets a DEVELOPER TESTS block: the test files of the ticket's commits, the e2e files naming it, and the API verify / HTTP tests of the resources it uses. Copy from them, and reproduce what they assert on the real environment.
- Source: Epic QA plan #18 (K1NG-1817, 2794, 2905).

### L-027 · contract · Sharing with an organisation needs direct membership: place the QA user, take it out in Cleanup
- Symptom: setup fails with 422 "A view can only be shared with an organisation you belong to." (bookmarks have the same rule), and the report said "BUG STILL REPRODUCES".
- Cause: `saved-view.ts:267` and `sharing-context.ts:116` require the caller to be a DIRECT member of the target organisation. Membership of the root does not count, and a freshly created test organisation has no members.
- Rule: after creating test organisation A, call `whoami()`, then `POST /users/{userId}/organisations {organisationId: A}` before sharing anything with A. In Cleanup, delete the shared objects, then `DELETE /users/{userId}/organisations/{A}`, then delete the organisations, deepest first. An organisation with members cannot be deleted (409).
- Source: K1NG-2794 run #252.

### L-018 · harness · Large ported e2e tests: keep the output compact
- Symptom: "answer was cut off (max_tokens)" when porting a repo e2e spec.
- Cause: big spec files (up to ~60k characters) and a full port in one answer.
- Rule: port the 8 most important tests and list the rest as skipped. Read the whole source file (up to 80k characters).
- Source: tour-editor.spec.mjs port.
