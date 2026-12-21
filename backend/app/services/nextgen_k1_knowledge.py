"""
What the AI needs to write Playwright checks for K1-NG (NextGen) in the Version Validation tab:
the NextGen lab harness API, UI conventions of the Angular 22 + Material web app, and the app's routes
(read from the deployed branch of the monorepo, so new pages show up without a code change here).
"""
import logging

logger = logging.getLogger(__name__)

NG_HARNESS_API = """NEXTGEN HARNESS API (the script BODY runs inside an async function; do not import anything, do not launch a browser)
  page, context              Playwright page / context, already open (1440×900, HTTPS errors ignored)
  login(user?, password?)    signs in through /sign-in with the QA account; throws when still on the sign-in page
  open(route)                CFG.url + route, waits until the Angular shell has rendered and spinners are gone.
                             K1-NG keeps server-sent-event streams open, so NEVER wait for 'networkidle' (it never fires).
  test(id, title, fn)        ONE QA check (same id as the approved check). Its pass/fail, steps, failed API calls and blocked
                             writes are recorded separately; a failing test does not stop the next one.
  step(name, fn)             a named, timed, screenshotted step inside a test — throws on failure
  expect.visible(sel, ms?)   expect.hidden(sel, ms?)   expect.text(words, ms?)   expect.count(sel, min?) → n
  expect.ok(cond, message)   expect.noFailedRequests(pathPart?)  — fails on any 4xx/5xx XHR in the current test
  api(method, path, body?)   authenticated API call (reuses the page's Bearer token; path under /api/v1) → {status, ok, headers, body}
  log(...)                   records an observed value in the run log (the judge reads it)
  CFG.url  CFG.allowWrites   base URL (no trailing slash) / whether API writes reach the server
When writes are blocked every POST/PUT/PATCH/DELETE under /api is answered 418 and listed as a blocked write.
The API is NestJS under /api/v1 (e.g. GET /api/v1/auth/me); to assert an API call made by the page use
page.waitForResponse(r => r.url().includes('/api/v1/...')) started BEFORE the click that triggers it."""

NG_UI_GUIDE = """K1-NG WEB APP (Angular 22 + Angular Material, English UI)
- Prefer role/text locators: page.getByRole('button', { name: 'Save' }), getByLabel('Email'), getByRole('row', { name: /x/ }),
  getByRole('tab', { name: 'Roles' }). Avoid long CSS chains and generated ids (mat-input-12, cdk-overlay-3).
- Material overlays render at the end of <body> in .cdk-overlay-container: mat-select / mat-autocomplete options are
  page.getByRole('option', { name: 'X' }) after clicking the field; menus are getByRole('menuitem'); dialogs are
  page.getByRole('dialog') (mat-dialog-container); confirmation dialogs need their own button click.
- Snackbars / toasts: page.locator('mat-snack-bar-container, simple-snack-bar') — read their text with innerText().
- Tables: table[mat-table] / mat-table rows are getByRole('row'); a list page can be empty for the QA tenant — log the
  count instead of assuming rows exist, and only assert rows when the check requires data.
- Navigation is the side nav (role=navigation); open pages directly with open('/route') instead of clicking the nav.
- Forms: mat-form-field with a mat-label → getByLabel('Label'). Disabled Save buttons mean a validation error is shown —
  read mat-error text with page.locator('mat-error').allInnerTexts().
- Every check starts from a known page: `await open('<route>')` as its first step.
- Records you create must be named 'QA-AUTO <timestamp>' and removed in a final step where the UI allows it.
- Tenants in the dev data: Northgate County, Riverside City. The QA account is a Platform Administrator."""


def ng_routes_source(repo, ref: str) -> str:
    """The web app's route table on the deployed branch (blocking — call via asyncio.to_thread)."""
    from app.services.nextgen_hub_service import _git
    try:
        text = _git(repo, "show", f"{ref}:platform/apps/web/src/app/app.routes.ts", timeout=30)
        return text[:9000]
    except Exception as exc:
        logger.warning("NextGen routes unavailable: %s", exc)
        return ""


def ng_knowledge(routes_src: str) -> str:
    routes = (f"\nROUTES OF THE WEB APP (app.routes.ts on the deployed branch — use these paths with open()):\n{routes_src}"
              if routes_src else "\nMain routes: /overview /activity /users /roles /organizations /sessions /features "
                                 "/settings /watermark /integrations /password-policy /video")
    return f"{NG_UI_GUIDE}\n{routes}\n\n{NG_HARNESS_API}"
