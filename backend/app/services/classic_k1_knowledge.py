"""
What the Classic K1 web client (Shahar Platform, Nati) looks like, for the AI that plans and writes Test Studio runs.

Source: a live Playwright walk-through of dev1-nati on 2026-11-18 (K1-3.1.2 0811-1530) plus the
release-3.1.1 code map. Full human guide: docs/k1_dev1_product_guide.md.

FEATURE_CATALOG  — the checklist shown in the Test Studio UI (area → features). Each feature says what a
                   test should check and whether it needs real writes (writes are blocked unless enabled).
K1_UI_GUIDE      — the navigation/selector guide given to the model together with the harness API.
"""

FEATURE_CATALOG = [
    {"area": "shell", "title": "Login & shell", "features": [
        {"id": "login", "title": "Login with the QA account", "check": "Login form (#email, #password, #loginFormBtnLocal) lands on /dashboard; wrong password shows an error and stays on /auth/login."},
        {"id": "dashboard", "title": "Dashboard workspace tiles", "check": "/dashboard shows 'סביבת העבודה שלי' with a tile per workspace and the 'הוסף סביבת עבודה חדשה' button."},
        {"id": "sidebar", "title": "Sidebar navigation", "check": "Every sidebar entry (dashboard, each workspace, settings) opens the right page."},
        {"id": "version", "title": "Version panel", "check": "The ⓘ button shows the K1 build, C-Insight and Web Client versions."},
        {"id": "language", "title": "Language switch", "check": "Language menu lists English/עברית/Español/Русский; switching changes UI text and direction (writes a user setting).", "writes": True},
        {"id": "theme", "title": "Dark / light theme", "check": "#theme-switcher toggles the theme."},
        {"id": "logout", "title": "Logout", "check": "Logout returns to /auth/login and protected pages redirect to login."},
    ]},
    {"area": "events_table", "title": "Events table", "features": [
        {"id": "events_load", "title": "Table loads with rows and paging", "check": "Rows [data-testid^=event-row-] appear, total count text 'סך הכל N פריטים', paginator works."},
        {"id": "events_search", "title": "Search by event ID / text", "check": "input.search-input + Enter filters to the matching event; clearing restores the list."},
        {"id": "events_page_size", "title": "Page size", "check": "Page-size dropdown offers 5/10/20/50/100 and changes the row count."},
        {"id": "events_filters", "title": "Filter bar & filters", "check": "Funnel shows the filter bar (4 chips on dev1 plus 'עוד'); each chip opens options; Apply (החל) filters rows; 'עוד' adds filters; reset clears."},
        {"id": "events_status_filter", "title": "Filter by event status", "check": "Status filter lists בתהליך פתיחה / בחריגה / ממתין לטיפול מלנ\"ת / אירוע בטיפול / אירוע במעקב / השלמת פרטים / ממתין לטיפול בקר שירות / אירוע נסגר / סטטוס לא מוכר and filters the table."},
        {"id": "events_columns", "title": "Column picker", "check": "The columns icon lists the table columns (26 on dev1, 2026-11-18); toggling one shows/hides that column header, toggling back restores it."},
        {"id": "events_views", "title": "Saved views (תצוגות)", "check": "Views dropdown lists the saved views (אחמ\"ש, תפעול, regions, רמזורים, תנועה); choosing one changes filters/columns."},
        {"id": "events_date", "title": "Date range filter", "check": "Calendar icon opens a date range; applying narrows the table."},
        {"id": "events_archive", "title": "Archive toggle", "check": "Archive icon switches to archived (closed) events and back."},
        {"id": "events_compact", "title": "Normal / compact view", "check": "View toggle switches between the normal and compact table (writes a user setting).", "writes": True},
        {"id": "events_row_menu", "title": "Row right-click menu", "check": "Right-click a row: לטפל, עריכה, צור אירוע בן, הוסף אירוע בן, קשר לאירוע אב, פניה חוזרת, אתר על המפה."},
        {"id": "events_locate", "title": "Locate event on map", "check": "Row menu → אתר על המפה centres the map on the event."},
    ]},
    {"area": "event_details", "title": "Event details", "features": [
        {"id": "details_open", "title": "Open event details", "check": "Clicking a row opens the side panel 'אירוע : <id>' with map, status dropdown, comment, reminder and footer (לטפל, סגור, ערוך, שמור, איפוס)."},
        {"id": "details_tabs", "title": "All details tabs load", "check": "Tabs פרטי אירוע, פונה, יומן, אב ובן, הקצאה, איתורים, מדיה, מצלמות each render without errors / failed API calls."},
        {"id": "details_readonly", "title": "Read-only until handled", "check": "Before לטפל, ערוך/שמור/איפוס are disabled."},
        {"id": "details_plus_menu", "title": "⊕ menu", "check": "⊕ in the header offers שכפל אירוע, קשר לאירוע אב, הוספת אירוע בן."},
        {"id": "details_handle_edit_save", "title": "Handle → Edit → Save → Unhandle", "check": "לטפל locks the event to the user, ערוך enables fields, change a field, שמור saves (PUT events/{id}), then unhandle.", "writes": True},
        {"id": "details_comment", "title": "Add a comment", "check": "Comment box 'הוסף הערה כאן' saves a comment.", "writes": True},
        {"id": "details_reminder", "title": "Set a reminder", "check": "הגדר מתזכורת: date + time, save; reminder appears.", "writes": True},
        {"id": "details_duplicate", "title": "Duplicate event", "check": "⊕ → שכפל אירוע opens a prefilled wizard; saving creates a new event.", "writes": True},
        {"id": "details_parent_child", "title": "Parent / child linking", "check": "Create child, add children, link to parent; אב ובן tab shows the relation.", "writes": True},
    ]},
    {"area": "create_event", "title": "Create event wizard", "features": [
        {"id": "wizard_open", "title": "Open the wizard", "check": "Navbar ⊕ (btn-navbar-create-event) opens 'אירוע חדש' with tabs פרטי אירוע, פונה, יומן, הקצאה, מדיה and סגור/שמור."},
        {"id": "wizard_fields", "title": "Fields and dropdown values", "check": "Status (8 values), classification picker (3 levels), traffic disruption, priority נמוכה/בינונית/גבוהה, severity קריטית..נמוכה מאוד, directions, site type, region (מרכז/צפון/דרום/יו\"ש), location fields."},
        {"id": "wizard_validation", "title": "Required-field validation", "check": "Save with nothing filled shows 'אנא בחר סטטוס אירוע' and marks required fields; nothing is created."},
        {"id": "wizard_severity_auto", "title": "Severity auto-compute", "check": "Choosing classification / traffic disruption recomputes severity (POST events/severity/compute)."},
        {"id": "wizard_customer", "title": "Customer (פונה) tab", "check": "מר/גברת, name, service body, phone (phone lookup), call-back, description; involved vehicle form (plate required)."},
        {"id": "wizard_map_pin", "title": "Location from the map", "check": "Right-click the wizard map → Pin / צור אירוע / מידע; coordinates appear bottom-left and location fields fill."},
        {"id": "wizard_dispatch_tab", "title": "Dispatch (הקצאה) tab", "check": "Shows 'לא הוקצו מגיבים' and lets you add a responder (Yasam / Nayedet / M5)."},
        {"id": "wizard_create", "title": "Create a full event", "check": "Fill required fields + location and save; event appears at the top of the table.", "writes": True},
    ]},
    {"area": "map", "title": "Map", "features": [
        {"id": "map_load", "title": "Map loads with event clusters", "check": "MAP workspace shows the map with severity-coloured clusters; no error toast."},
        {"id": "map_layers", "title": "Layers panel", "check": "Layers button opens a searchable list (צמתים ומחלפים, מרכזיות רמזורים, מצלמות תנועה, ...); toggling a layer draws it; בחר הכל / איפוס."},
        {"id": "map_search", "title": "Search objects / addresses", "check": "'חפש אובייקטים או כתובות' returns results and zooms to them."},
        {"id": "map_tools", "title": "Map tool buttons", "check": "Each right-side tool (quick layers, layers, responders, vehicles) opens its panel."},
        {"id": "map_legend", "title": "Severity legend & no-location list", "check": "'מקרא חומרה' expands the legend; 'אין מיקום' lists events without location."},
        {"id": "map_context", "title": "Map right-click", "check": "Right-click the map offers create event / info."},
        {"id": "map_zoom", "title": "Zoom controls", "check": "+ / − zoom the map."},
    ]},
    {"area": "cameras", "title": "Cameras", "features": [
        {"id": "cams_list", "title": "Camera list & status", "check": "'כל המצלמות (N)' lists cameras with status תקינה / מחוברת — לא מקליטה / לא מחוברת; search filters; Milestone / VXG folders."},
        {"id": "cams_grid", "title": "Grid layout", "check": "Grid sizes 1/2/4/9/16/32/64/128 change the panes; grid configuration dialog opens."},
        {"id": "cams_play", "title": "Play a camera", "check": "Clicking / dragging a camera to a pane starts live video (or shows a clear error)."},
        {"id": "cams_saved_views", "title": "Saved views", "check": "Saved views drawer opens and lists views (save/rename/delete need writes)."},
        {"id": "cams_pane_controls", "title": "Pane controls", "check": "Pane fullscreen, remove, snapshot buttons work."},
        {"id": "cams_favorites", "title": "Favourites", "check": "☆ marks a camera as favourite.", "writes": True},
    ]},
    {"area": "reports", "title": "Reports", "features": [
        {"id": "reports_modal", "title": "Report modal & types", "check": "דוחות opens 'הפקת דוח' with a report-type dropdown, info text, הפעל דוח / ביטול."},
        {"id": "reports_generate", "title": "Generate a report", "check": "Choose a type + parameters and run; a notification / download follows."},
    ]},
    {"area": "workspaces", "title": "Workspaces", "features": [
        {"id": "ws_create_dialog", "title": "New workspace dialog", "check": "'הוסף סביבת עבודה חדשה' opens the wizard (predefined workspace, name, colour & icon)."},
        {"id": "ws_create", "title": "Create / rename / delete a workspace", "check": "Create a workspace, see it in the sidebar, then delete it.", "writes": True},
    ]},
    {"area": "admin", "title": "Settings / admin (/k1admin)", "features": [
        {"id": "admin_access", "title": "Admin access by role", "check": "Which /k1admin pages the user can open (users, roles, cameras, system permissions, resource permissions, PTZ, watermark, DataHub); Operator access is a known question."},
        {"id": "admin_users", "title": "Users & roles list", "check": "Users list with first/last name, username, roles, actions; roles list."},
        {"id": "admin_permissions", "title": "System & resource permissions", "check": "Permission matrix per role (Operator, Shift Manager, Org Admin, Investigator, Call Taker, Dispatcher, Manager)."},
        {"id": "admin_cameras", "title": "Cameras / VMS admin", "check": "VMS and camera configuration pages load."},
        {"id": "admin_watermark", "title": "Watermark", "check": "Watermark surfaces, content, appearance, logo; preview."},
        {"id": "admin_datahub", "title": "DataHub configuration", "check": "/k1admin/data-hub loads its configuration."},
        {"id": "admin_settings", "title": "Settings page (/settings)", "check": "/settings shows services and zones."},
    ]},
]

FEATURES_BY_ID = {f["id"]: {**f, "area": a["title"]} for a in FEATURE_CATALOG for f in a["features"]}


K1_UI_GUIDE = r"""
K1 CLASSIC WEB CLIENT ("Shahar Platform", Nati) — HOW THE UI REALLY WORKS (verified live on dev1, K1-3.1.2)
Hebrew RTL UI, Angular + PrimeNG (p-dropdown, p-sidebar, p-tabview, p-contextmenu, p-toast, p-dialog).

ROUTES. Only these are real routes: /auth/login, /dashboard, /workspaces/<id>, /k1admin/... , /settings.
There is NO /events, /map or /cameras route — events table, map and cameras are WIDGETS inside workspaces.
Use the harness helpers k1.workspace('events'|'map'|'cameras'|'אירועים'), which click the sidebar entry
[data-testid="sidebar-workspace-<name>"] (name lower-case, Hebrew as-is).

SHELL
- Navbar: [data-testid=btn-navbar-create-event] (create event), [data-testid=btn-navbar-version-info],
  [data-testid=navbar-language-trigger] (+ [data-automationid^=navbar-language-option-]), [data-testid=navbar-reports-link]
  (דוחות), [data-testid=navbar-role-dropdown] (display only), [data-testid=navbar-user-avatar].
- Sidebar: [data-testid=sidebar-menu-dashboard], [data-testid^=sidebar-workspace-], [data-testid=sidebar-menu-settings]
  (→ /k1admin), #theme-switcher, [data-testid=sidebar-logout-btn].
- Toasts: .p-toast-message (error toast text e.g. 'משהו השתבש, אנא נסה שוב').

EVENTS TABLE (workspace 'events')
- Rows: tr[data-testid^="event-row-"] (data-testid="event-row-<eventId>"), cells td.col-<Key>. Header texts in thead th.
- Search: input.search-input then Enter. Paginator .p-paginator (pages .p-paginator-pages button), page size .events-page-amount
  (p-dropdown, options '5/10/20/50/100 אירועים בדף'). Total text contains 'סך הכל'.
- Filter bar toggle [data-testid=btn-toggle-filter-bar]; chips [data-testid^=filter-toggle-] (e.g. filter-toggle-NotifProcessingStatus),
  popup [data-testid^=filter-popup-] with checkbox labels, apply [data-testid=filter-apply-btn] / bar apply [data-testid=btn-apply-filters],
  more [data-testid=filter-toggle-more] → [data-testid=more-filters-panel]. Hiding the filter bar clears filters.
- Views: [data-testid=template-selector-dropdown] → .p-dropdown-items li. Choosing a view applies its filters/columns and they STAY for
  later tests — note the current view first and switch back to it at the end of the test (or hide the filter bar, which clears filters). Column picker: '.icon-holder .pi-filter'.
  Archive: img.archive-icon. View toggles: .view-toggle-btn (normal/compact). Date: .events-date-filter.
- Row right-click → .p-contextmenu li items: לטפל, עריכה, צור אירוע בן, הוסף אירוע בן, קשר לאירוע אב, פניה חוזרת, אתר על המפה.

EVENT DETAILS (side panel)
- Open: click the FIRST cell of a row (k1.openEvent(id) does search + click + wait). Panel: .event-details-modal.
- Header 'אירוע : <id>', ⊕ menu button (p-button.duplicate-event → שכפל אירוע / קשר לאירוע אב / הוספת אירוע בן), status dropdown.
- Tabs: '.event-details-modal a.p-tabview-nav-link' texts פרטי אירוע, פונה, יומן, אב ובן, הקצאה, איתורים, מדיה, מצלמות.
  Use k1.tab('יומן').
- Footer (.app-p-sidebar-footer): לטפל [data-testid=btn-handle-event], לא לטפל [data-testid=btn-unhandle-event], ערוך, שמור
  [data-testid=btn-save-event], סגור, איפוס. Edit/Save are disabled until the event is handled (לטפל).
- Close the panel with k1.closePanel() (presses Escape).
- LOCK DIALOG (verified): after שמור / סגור / Escape on an event YOU hold, a confirm 'שחרר את האירוע מנעילה?' (כן / לא) pops up
  over everything. The harness answers it automatically with כן (= releases the lock / unhandles) — so after k1.save() the event
  is usually no longer handled; call k1.edit() again before the next change. Never click through it yourself.
- WRITE FLOW (verified 2026-11-18): k1.openEvent(id) → k1.edit() → change fields → k1.save() (PUT 200).
  Comment: k1.panel().locator('[data-testid=event-comment-textarea]').fill(text) after k1.edit(), then k1.save(); the comment
  shows in the table column 'הערה' and the יומן tab.
  Reminder: k1.edit() → k1.setReminder() → k1.save(). The reminder form's own שמור only puts the reminder into the event form
  (verified in code: eventWizardService.setEventReminder); the footer שמור persists it. Date is a calendar popup, the time input
  ignores fill() and is covered by a clock icon — use the helper. After reopening, k1.readReminder() → 'תזכורת הוגדרה … מתוזמן ל: DD-MM-YYYY HH:MM'.
  Link to parent: the ⊕ menu item 'קשר לאירוע אב' is DISABLED unless in edit mode. Use k1.edit() → k1.linkParent(parentId) →
  k1.save(); the parent then shows as a row in the אב ובן tab. The picker (bottom sheet 'חפש אירועים', filter textbox
  'סנן אירועים לפי קוד אירוע:') hides events that are in progress; a plain row click does not select — click the row radio.
- Each test must leave the event unhandled: wrap write steps in try/finally { await k1.unhandle(); }.
- JOURNAL (יומן) ON DEV1 IS ALWAYS EMPTY (verified 2026-11-18 on old and new events; the tab makes no API call). Do NOT verify a
  comment in יומן — verify it in the events table: k1.search(id) then the row's 'הערה' cell (td.col-Comment / row innerText) contains
  the text. You may log the journal content but don't assert on it.
- Do not let one test's edits break the next: never change the status of a shared event to a closed/archived status (it then
  disappears from the live table and search). Write tests that change status or other key fields should create their OWN event
  with k1.createEvent; if k1.search(id) returns no rows later, log it and create a fresh event instead of failing.

CREATE EVENT WIZARD
- k1.openWizard() clicks btn-navbar-create-event and waits for [data-testid=btn-save-event]. Title 'אירוע חדש'.
- Tabs (a.p-tabview-nav-link): פרטי אירוע, פונה, יומן, הקצאה, מדיה. Footer: [data-testid=btn-close-event] סגור, [data-testid=btn-save-event] שמור.
- Fields: status p-dropdown containing text 'סטטוס אירוע' (values בתהליך פתיחה, ממתין לטיפול מלנ"ת, אירוע בטיפול, אירוע במעקב,
  השלמת פרטים, ממתין לטיפול בקר שירות, בחריגה, אירוע נסגר); classification [data-testid=event-type-picker] input (placeholder סיווג);
  traffic disruption radios חסימה מלאה / חסימה חלקית / ללא חסימה; priority [data-testid=priority-picker] p-dropdown (נמוכה/בינונית/גבוהה);
  severity [data-testid=severity-picker] p-dropdown (קריטית/גבוהה/בינונית/נמוכה/נמוכה מאוד); short description
  [data-testid=short-description-input]; long description [data-testid=description-textarea]; comment [data-testid=event-comment-textarea];
  reminder #reminderDate #reminderTime; location #flname #roadnum #lng #lat, [formcontrolname=FLNotificationStartKM|FLNotificationEndKM|Address],
  #sitetype, #equipment, #GeoName, region [data-testid=region-picker], #area, directions [data-testid=event-directions-picker] (2 dropdowns).
- CLASSIFICATION PICKER (verified): an inline searchable accordion, not a dropdown. Fill
  '[data-testid=event-type-picker] input.search-input' (e.g. 'תאונה קלה'), then click the leaf
  '[data-testid=event-type-picker] .selectable-item' with the wanted text (e.g. 'תאונה קלה / בינונית'). Level-1 groups include
  מסעה, שוליים, שירות לקוחות, תאורה, גשר ומנהרות, אירוע תנועתי, מלנ"ת, רמזורים, אירוע חירום, חסימות תנועה, ... Helper: k1.pickType(search, leaf).
- Short description: page.getByRole('textbox', { name: 'תיאור קצר' }). The long description is NOT a plain textbox (fill times out) —
  it is optional, skip it unless the test is about it.
- Location: type longitude/latitude into #lng and #lat (required, they start at 0 and are marked red). Region (מרחב) and area fill
  themselves from the coordinates. The wizard map's right-click menu ('Pin' header, צור אירוע, מידע) does NOT set the location.
- Minimum to save: status, classification, traffic disruption, short description, #lng/#lat, direction ע/י (second
  [data-testid=event-directions-picker]). Saving posts POST /api/v1/events and closes the wizard.
  USE THE HELPER: const id = await k1.createEvent({ short: 'QA-AUTO …' })  (needs writes) — returns the new event id.
- The events-table free-text search did NOT find a new event by its short description (observed 2026-11-18); find new events by id
  (k1.search(id)) or by scanning the newest rows, not by searching the description.
- Another automation (user qa1_all_dev1, '[QA-BOT]' events) also creates events on dev1 — never touch events you did not create.
- Customer tab: מר/גברת, name, service body, [data-testid=customer-phone-input], call-back. Vehicle form [data-testid^=involved-vehicle-form-].
- Empty save → toast 'אנא בחר סטטוס אירוע'. Wizard map right-click → Pin / צור אירוע / מידע.
- IMPORTANT: pressing Escape CLOSES THE WHOLE WIZARD/PANEL. To close a dropdown inside the wizard use k1.closeOverlay()
  (clicks the panel title) — never Escape while you still need the wizard.

WORKSPACE TOOLBAR (every workspace): a switch (edit mode), buttons "הוסף ווידג'ט", "שנה פריסה", "פריסה אוטומטית", and per widget a
heading (e.g. 'מפה', 'טבלת אירועים') with a "Config" button.

MAP (workspace 'map')
- Search: getByRole('textbox') with placeholder 'חפש אובייקטים או כתובות'.
- Tools have accessible names: page.getByRole('button', { name: 'שכבות' }) (layers), getByRole('button', { name: 'Basemap variants' }),
  getByRole('button', { name: 'Config' }). Layers panel: getByRole('textbox', { name: 'חיפוש שכבות' }) and one checkbox per layer
  getByRole('checkbox', { name: 'מרכזיות רמזורים' }) (צמתים ומחלפים, מרכזיית תאורה, פרויקטים נתיבי ישראל בביצוע [checked],
  קטעי כביש לפי תחום אחריות [checked], מרכזיות רמזורים, מצלמות תנועה, שלטים אלקטרוניים, ישובים, גשרים ומבני דרך, עומסי תנועה Decell,
  חסימות כבישים, צי רכב - מיקום אחרון, ניידות סיור ושירות - מסלולים, תחנות דלק, ...), footer 'בחר הכל' / 'איפוס'.
  PrimeNG checkboxes hide the real <input>: read state with
  page.getByRole('checkbox', { name: 'X', includeHidden: true }).isChecked() or the aria-checked attribute; toggle by clicking the
  label text page.getByText('X', { exact: true }). Never wait for the hidden input to be visible.
- Bottom: 'מקרא חומרה' legend, 'אין מיקום' (events without location), zoom +/−. Map canvas: .esri-view-surface.

CAMERAS (workspace 'cameras')
- List 'כל המצלמות (N)', search #cameras_filterquery, items [data-testid^=camera-item-], statuses תקינה / מחוברת — לא מקליטה / לא מחוברת.
- Grid bar [data-testid^=btn-grid-bar-] (layout-<n>, grid-config, saved-views, open-in-window); panes [data-testid^=btn-camera-pane-].
  Video often does not connect on dev ('מתחבר מחדש... ניסיון X מתוך 5').

NEW WORKSPACE: dashboard button 'הוסף סביבת עבודה חדשה' (getByRole('button', { name: /הוסף סביבת עבודה חדשה/ }).first()) opens a side
panel heading 'צור סביבת עבודה חדשה' with combobox 'בחר הגדרה מראש' (preset), textbox getByRole('textbox', { name: 'שם סביבת העבודה' }),
icon combobox, colour textbox 'Select a color', buttons 'בטל' and 'צור' (disabled until a name is typed). New workspaces appear in the
sidebar as [data-testid="sidebar-workspace-<name lower-case>"]; delete through the dashboard tile's Config button.

REPORTS: [data-testid=navbar-reports-link] → dialog heading 'הפקת דוח'. The type picker is a NATIVE <select>:
page.getByRole('combobox', { name: 'Select report type' }) — read options with locator.locator('option').allInnerTexts(), choose with
selectOption({ label: 'אזורים' }). Types: אזורים, משתמשים, בריאות טוטמים ומצלמות - תמונת מצב, בריאות טוטמים ומצלמות - היסטוריה,
יומני ביקורת, ארגונים ותפקידים, משתמשים וארגונים - תמונת מצב, מנהלים, היסטוריית אירועים. Buttons 'הפעל דוח' / 'ביטול', close 'Close modal'.

SELECTOR RULES: never mix CSS and Playwright text engines in one selector string (e.g. 'input[...], text=...' is invalid).
Prefer getByRole(role, { name }) using the accessible names above, then data-testid / ids, then getByText.

ADMIN: /k1admin (lands on /k1admin/users/users). Menu li.sidebar-item: דוחות, לוח ניהול, משתמשים ותפקידים, מצלמות, הרשאות מערכת,
הרשאות משאבים, תצורות PTZ, סימן מים, מרכז נתונים. Direct: /k1admin/system-permissions, /k1admin/resource-permissions,
/k1admin/watermark, /k1admin/data-hub. /settings shows שירותים, אזורים.

DEV DATA NOTES: ~5,000 events, most rows show source 'Sap' with many empty columns; event 19259 exists ('lpr dima test');
GET /events/<id>/detections may return 500 on some events (known).
""".strip()


HARNESS_API = r"""
HARNESS API (already defined — do NOT import, require or launch a browser):
  page, context                 Playwright page/context (viewport 1600x950, he-IL, Asia/Jerusalem)
  CFG.url, CFG.allowWrites      base URL; whether writes are allowed (if false, every POST/PUT/DELETE except reads is answered 418
                                and listed in the report as blocked — design write tests to EXPECT that, or mark them manual)
  await login()                 sign in with the QA account (done once, at the start of the script)
  await test(id, title, fn)     one TEST CASE. Failures inside fn end only that test; the next test still runs. Use one per test case.
  await step(name, fn)          a named step inside a test (screenshot after each). Throw / fail an expect to fail the step.
  expect.visible(sel, ms), expect.hidden(sel, ms), expect.text(words, ms), expect.count(sel, min), expect.ok(cond, msg),
  expect.noFailedRequests(pattern?)  fails if any XHR >= 400 happened since the test started (optional URL substring)
  k1.home()                     go to /dashboard and wait for the shell (call at the start of each test → tests are independent)
  k1.workspace(name)            open a workspace from the sidebar: 'events', 'map', 'cameras', 'אירועים'
  k1.eventsTable()              open the events workspace and wait for rows; returns row count
  k1.search(text)               type in the events search box + Enter, wait; returns visible row ids
  k1.openEvent(id?)             open event details (searches the id first when given, else the first row); waits for the panel
  k1.tab(name)                  click a tab by Hebrew text inside the open panel/wizard and wait
  k1.closePanel()               close details/wizard panel (Escape)
  k1.openWizard()               open the create-event wizard
  k1.closeOverlay()             close an open dropdown inside a panel WITHOUT closing the panel
  k1.dropdownOptions(locator)   click a p-dropdown (locator or selector), return its option texts, close it
  k1.rowMenu(id?)               right-click a row; returns the context-menu item texts (menu stays open; Escape closes it)
  k1.texts(selector)            visible innerTexts of all matches
  k1.pickType(search, leaf)     choose a classification in the open wizard/editor
  k1.choose(dropdown, option)   open a p-dropdown (locator or selector) and click the option with that text
  k1.createEvent({short, typeSearch, typeLeaf, status, traffic, lng, lat, direction})
                                create an event through the wizard (writes must be allowed); returns the new event id.
                                Use it once at the start of a write suite and reuse the id (keep it in a variable shared by tests).
  k1.admin(path)                open /k1admin<path> (or /settings when path starts with /settings)
  k1.toasts()                   current toast texts
  k1.panel()                    locator of the visible event-details panel
  k1.handle() / k1.unhandle()   לטפל / לא לטפל on the open event (unhandle is a no-op when not held; returns true if it released)
  k1.edit()                     handle + click ערוך (fields editable). Needed before comment, reminder, link-to-parent, field edits.
  k1.save()                     footer שמור; waits for PUT /api/v1/events/<id>, returns the HTTP status (expect < 400)
  k1.setReminder(day=15, time='10:30', msg)  in edit mode: pick day of NEXT month + time, press the reminder's own שמור;
                                returns the reminder section text — expect 'תזכורת הוגדרה'. It is NOT stored yet: call k1.save()
                                (footer שמור, PUT) afterwards, otherwise reopening shows 'אין תזכורות פעילות'
  k1.readReminder()             reminder section text of the open event (expands the accordion)
  k1.linkParent(parentId)       in edit mode: ⊕ → קשר לאירוע אב → filter by id → select radio → קשר לאב. Then k1.save().
                                The parent must not be a child, not closed and not 'in progress' (held by someone).
  k1.keepLock = true            answer לא instead of כן to the automatic 'שחרר את האירוע מנעילה?' dialog
  log(...)                      console line in the run log
Rules: create a waitForResponse promise only right before the click that triggers it, and always await it (or .catch(() => null)).
NEVER waitForLoadState('networkidle') (websocket keeps the network busy). Prefer data-testid / ids / Hebrew text from the guide.
Hebrew text: use page.getByText('...') or :has-text("..."). Keep each test focused; 3-8 steps.
""".strip()
