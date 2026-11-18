# K1 Shahar web client: product guide (dev1-nati)

As of 2026-11-18, explored live with Playwright as `sm1_dev1` (role Operator). Checked against the release-3.1.1 code map in [k1_classic_feature_map_3.1.1.md](k1_classic_feature_map_3.1.1.md).

**Build on dev1:** K1-3.1.2 0811-1530 · web client 5.50.300.6053 · C-Insight 3.2.0.31902. This is a 3.1.2 build, not 3.1.1.

Screenshots and element dumps: `.playwright-mcp/k1dev1/` (`NN_name.png` plus `NN_name.inv.json`). The scripts are in `tests/k1/`.

## How to run things

```
cd C:\Users\Loroc\qa-dashboard
$env:NODE_PATH="$PWD\node_modules"; $env:K1_PASS="<QA account password>"; node tests/k1/<script>.js
```

- `k1lib.js` gives you `launch()`, which logs in and returns `{page, log}`. It also provides `snap()`, `inventory()`, `hoverTip()` and `save()`.
- **Write guard is on by default.** Every POST/PUT/DELETE/PATCH is answered with 418 and logged in `log.blocked`, except:
  - reads: login, searches, filters, `by-filters`, `severity/compute`, `keepAlive`, client logs, VMS tokens.
  - To run real create/edit/handle tests, set `K1_ALLOW_WRITES=1`.
- **Overrides:** `K1_URL`, `K1_USER`, `K1_PASS`, `K1_OUT`. The workspace IDs are listed below.
- **Needs** office LAN or VPN. `*.citylab.local` only resolves via DNS 192.168.33.250.
- Gotchas found:
  - **Escape closes the whole side panel** (the wizard or event details). Close dropdowns by clicking the panel title instead.
  - Only open event details by clicking the first cell (`td` nth=0).
  - Don't run two sessions at once: the second one's events table didn't load.

## Layout

| Area | What's there | Selector |
| --- | --- | --- |
| Top bar (left to right in the screen) | Avatar `S` · דוחות (reports) · ⓘ version · 🌐 language (English / עברית / Español / Русский) · ⊕ create event · role dropdown "Operator" (display only) | `navbar-user-avatar`, `navbar-reports-link`, `btn-navbar-version-info`, `navbar-language-trigger`, `btn-navbar-create-event`, `navbar-role-dropdown` |
| Right sidebar | Dashboard · EVENTS · MAP · אירועים · CAMERAS · Settings (⚙) · ⊕ new workspace · dark/light switch · logout | `sidebar-menu-dashboard`, `sidebar-workspace-<name>`, `sidebar-menu-settings`, `#theme-switcher`, `sidebar-logout-btn` |
| Dashboard | "סביבת העבודה שלי" tiles (⚙ per tile) + "הוסף סביבת עבודה חדשה" | |

Workspaces (`/workspaces/<id>`):

| Name | ID | Widget |
| --- | --- | --- |
| EVENTS | 6a33db1bf76622a724855f4e | events table |
| MAP | 6a33db22f76622a724855f81 | map |
| אירועים | 6a4642cff3ed4528bf56dabb | events table (second copy) |
| CAMERAS | 6af0807ca506762b5acb3af4 | camera grid + list |

## Events table (טבלת אירועים)

- **Data:** 5,047 events at 20 per page. Page sizes are 5, 10, 20, 50 and 100. The paginator has first/prev/1–5/next/last.
- **Toolbar** (left to right in the screen):
  - ⊞ column picker, with 30+ columns.
  - Funnel: shows or hides the filter bar. Hiding the bar clears the filters.
  - 📅 date range.
  - 🗄 archive toggle.
  - חיפוש (search). Searching an event ID works: 19259 → that one row.
  - ≡ advanced filter.
  - תצוגות (saved views). The available views are אחמ"ש, תפעול, תפעול – צפון, תפעול – מרכז, תפעול – יו"ש, תפעול – דרום, רמזורים and תנועה.
  - ☰ / ▤ normal and compact view. The compact view has columns זיהוי, מקור, סטטוס, הערה, מיקום, תיאור and גורם מטפל.
- **Filter bar** (default chips): סטטוס אירוע, סיווג 3, מספר כביש, מטפל, מרחב and זמן תקן התחלת אירוע. "עוד" adds any column as a filter. Apply is the החל button.
- **Event status values** (filter and wizard): בתהליך פתיחה, בחריגה, ממתין לטיפול מלנ"ת, אירוע בטיפול, אירוע במעקב, השלמת פרטים, ממתין לטיפול בקר שירות, אירוע נסגר. The filter also has סטטוס לא מוכר.
- **Row hover tip:** "click to open · Ctrl+click to mark without opening".
- **Right-click menu:**

| Item | Icon | Effect |
| --- | --- | --- |
| לטפל | 🔒 lock | Handle (W) |
| עריכה | ✏ pencil | Open in edit mode |
| צור אירוע בן | sitemap | Create a child event (W on save) |
| הוסף אירוע בן | sitemap | Link existing events as children (W) |
| קשר לאירוע אב | sitemap | Link to a parent event (W) |
| פניה חוזרת | ☎ phone | Repeat call (W on save) |
| אתר על המפה | 🗺 map | Locate on the map |

## Event details (side panel)

- **Header:** "אירוע : <id>", a ⊕ menu, and the status dropdown (סטטוס אירוע).
- **⊕ menu:** שכפל אירוע (duplicate), קשר לאירוע אב, הוספת אירוע בן.
- **Tabs:**
  - פרטי אירוע: classification, traffic disruption (full / partial / none), priority, severity, guide questions, short and long description, required start/end time, road, FL, start/end km, directions, address, geo name, equipment, region (מרחב), area (אזור).
  - פונה (customer): name, service bodies, phone, call-back, description, event code, parent ID, occurred time, secondary type, place info, system status.
  - יומן (event log).
  - אב ובן (parent/child): table with code, status, handler, time, severity, priority.
  - הקצאה (dispatch).
  - איתורים (detections).
  - מדיה (media).
  - מצלמות (cameras).
- **Also on the panel:** a comment box ("הוסף הערה כאן"), a reminder (הגדר מתזכורת: date + time), and a map on the left with the event pin, map tools and "אין מיקום".
- **Footer:** לטפל (active), סגור, ערוך, שמור, איפוס. ערוך, שמור and איפוס stay disabled until you Handle the event: the flow is לטפל → ערוך → שמור.

## Create event wizard (⊕ in the top bar, or right-click on a map → צור אירוע)

- **Tabs:** פרטי אירוע, פונה, יומן, הקצאה, מדיה.
- **Required fields:**
  - status (validated first, with the toast "אנא בחר סטטוס אירוע").
  - סיווג (a type picker that searches 3 levels).
  - רמת הפרעה לתנועה.
  - תיעדוף: נמוכה / בינונית / גבוהה.
  - חומרה: קריטית / גבוהה / בינונית / נמוכה / נמוכה מאוד. It is auto-computed, shown as e.g. "בינונית (3)".
  - Location.
  - מרחב: מרכז / צפון / דרום / יו"ש.
  - Direction ע/י: עולה / יורד / שני הכיוונים.
- **Optional fields:** צפ/דר/מז/מע; סוג אתר (אתר ביצוע / אתר אחזקה); FL, road, lat/long, km, address, equipment, geo name, area; short description (40 characters) and long description; required start/end.
- **פונה tab:** מר/גברת, name, service body (גורם מקצועי), phone, call-back to the caller, caller description. The involved-vehicle form has plate (required), class, engine, make, model, colour and notes.
- **הקצאה tab:** "לא הוקצו מגיבים", then add a responder: Yasam, Nayedet or M5, one unit at most.
- **מדיה tab:** "בחר קבצים" (choose files).
- **Map right-click in the wizard:** Pin, צור אירוע, מידע. The bottom-left box shows the coordinates.
- **Footer:** סגור, שמור.

## Map workspace

- **Search** for objects or addresses (+ adds a result).
- **Right-side tools,** top to bottom: device quick layers, a second quick-layer toggle, layers (שכבות), responder layers, vehicles. None has a tooltip.
- **Layers panel** (searchable, with בחר הכל and איפוס): צמתים ומחלפים, מרכזיית תאורה, פרויקטים נתיבי ישראל בביצוע, קטעי כביש לפי תחום אחריות, מרכזיות רמזורים, מצלמות תנועה, שלטים אלקטרוניים, ישובים, גשרים ומבני דרך, עומסי תנועה Decell, חסימות כבישים, צי רכב – מיקום אחרון, ניידות סיור ושירות – מסלולים, תחנות דלק, שותצים מנהרות 531, מרחבי אחזקה, אזורי אחזקה, מערכות CTMS, גינות, אבני ק"מ, ווייז, and more.
- **Event clusters** are coloured by severity. "מקרא חומרה" is the severity legend. "אין מיקום" lists events without a location. There is a +/− zoom.

## Cameras workspace

- **List:** "כל המצלמות (14)", with search, an ⓘ, folders (Milestone, VXG) and ☆ favourites. Each camera has a status: תקינה, מחוברת — לא מקליטה, or לא מחוברת.
- **Grid:** 1/2/4/9/16/32/64/128 panes, lock 🔒, grid config ⊞, saved views 👁, and open in a new window ↗. Each pane has remove ×, fullscreen and snapshot. A badge at the bottom shows "פעיל · סעינות נוחתות כאן". On dev1 the panes stayed on "מתחבר מחדש... ניסיון 3 מתוך 5".

## Reports (דוחות)

The modal is "הפקת דוח": choose a report type, then הפעל דוח or ביטול. Large reports run in the background and notify you when ready.

## Settings (/k1admin)

- **Menu:** דוחות, לוח ניהול, משתמשים ותפקידים, מצלמות, הרשאות מערכת, הרשאות משאבים, תצורות PTZ, סימן מים, מרכז נתונים.
- **Roles on dev1:** Operator, Shift Manager, Organization Admin, Investigator, Call Taker, Dispatcher, Manager.
- **/settings:** שירותים and אזורים.

## Findings to confirm or file

| # | Finding | Evidence |
| --- | --- | --- |
| 1 | `GET /api/v1/events/19259/detections` → **500**, "detections is not iterable". The איתורים tab fails to load | `69_log_details.json` |
| 2 | Operator `sm1_dev1` can open all of /k1admin: the user list, system permissions for every role, resource permissions, watermark, DataHub, /settings. Check whether Operator should have Management access. The code also has no guard on the two permissions pages | `110_admin.png`, `112_direct_*.png` |
| 3 | Most rows in the default events view have empty creator, status, classification, description and road. Check whether this is dev data or a mapping problem | `12_ws_0.png` |
| 4 | Escape closes the create wizard; there may be no "discard changes?" prompt (seen while scripting, not checked by hand) | `explore5_wizard` run 1 |
| 5 | The map tool buttons have no tooltips | `91_maptool_*` |
| 6 | Camera panes don't connect on dev1 (reconnect 3–4 of 5) | `12_ws_3.png` |
| 8 | Dashboard tile links are announced to screen readers as "[object Object]" | aria outline, Test Studio run #6 |
| 9 | Browsing admin pages calls `GET /api/v1/dev/vms-presets` → 404 "BFF Not found" | Test Studio run #8 |
| 10 | Cameras: 14 total — 10 תקינה, 3 מחוברת — לא מקליטה, 1 לא מחוברת | Test Studio run #8 |
| 7 | MAP workspace once showed "משהו השתבש, אנא נסה שוב" on load (with the write guard on); not seen again | `12_ws_1.png` |

## Not explored yet

- Write flows (Handle/Edit/Save, create, child/parent, dispatch, media upload, reminders), which need `K1_ALLOW_WRITES=1` and your OK.
- The camera grid bar and camera right-click menu (the clicks timed out).
- The list of report types.
- Workspace create/edit.
- Admin forms in depth.
- A role other than Operator.
