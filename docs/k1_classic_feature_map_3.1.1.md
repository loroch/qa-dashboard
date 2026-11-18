# K1 Classic Web Client: Functional Map ("Shahar Platform" / Nati, Hebrew RTL)

Source: `cityshob.frontend.webclient` and `cityshob.frontend.bff`, branch **origin/release-3.1.1**. Read only from code, no browser was run.
Nati config: `src/assets/project-config/project-config.Nati.json` (defaultLang `he`, branding title "Shahar Platform"). Env config: `src/assets/config/dev1-nati.json`.
Path conventions:
- WC paths are relative to `src/app/modules/` unless they start with `src/` or `domain/` (repo root).
- BFF paths are relative to the BFF repo.
- Most BFF `/api/v1` routes are declared in `app/apidocs/swagger.json`, which swagger-tools routes to `app/controllers/<x>.js`. Only some are in `app/routes/index.js`: events create/update/parent/map, `config/*`, `audittrail`, `cameras-historic`, `watermark/*`, `inactivity/*`.
- "(inferred)" means the code was not followed to the end.

**Contents**
- Part A (this header): route table, how features are gated for Nati, roles and permissions, event state rules, realtime/WS, icon legend highlights, Playwright selector tips, cross-check corrections.
- Part B: events table, event details, context menu, filters, columns.
- Part C: create/edit wizard, form fields, save/SAP flow, customer, vehicles, logs, detections, media, dispatch/responders.
- Part D: shell, navbar, sidebar, workspaces, layouts, widgets, map, cameras/video, reports, auth.
- Part E: admin module (/k1admin) and the detailed permission tables.

---
## A1. Route table

The app is a **widget/workspace shell**. Events, map and cameras have **no routes of their own**. They are widgets placed in `/workspaces/:id` layouts (`events_table`, `map`, `cameras`, `browser`). Event details and the create wizard are global `p-sidebar` dialogs hosted in `root/components/root-layout/root-layout.component.html:27-41`.

| Path | Component | Lazy module | Guards / required permission | Nati |
|---|---|---|---|---|
| `/callback` | AuthCallbackComponent (stub) | eager (`src/app/app-routing.module.ts`) | none | SAML only, unused (`loginOptions.saml=false`) |
| `/auth` → `/auth/login` | AuthLayout → AuthLoginComponent | AuthModule | `IsNotAuthenticatedGuard`, `AuthLoginGuard` (auth/auth-routing.module.ts) | yes (local login: `#email #password #loginFormBtnLocal`) |
| `/auth/organizations` | AuthOrganizationsComponent | AuthModule | `AuthOrganizationGuard` | shown only if the user has more than one org |
| `/logoutSaml` | AuthLogoutComponent | RootModule | none | SAML only |
| `/` | RootLayoutComponent → redirects to `dashboard` | RootModule | `IsAuthenticatedGuard` | yes |
| `/dashboard` | DashboardLayout → DashboardHome | DashboardModule | none | yes |
| `/settings` | SettingsLayout → SettingsHome (uploads services/areas config files, **write**) | SettingsModule | none | reachable by URL only. The sidebar "Settings" item goes to /k1admin |
| `/workspaces` | WorkspacesLayout → WorkspacesHome (My workspaces) | WorkspacesModule | none | yes |
| `/workspaces/:id` | WorkspaceComponent → LayoutContainerComponent (widgets grid) | WorkspacesModule | `WorkspaceGuard`, resolvers `WorkspaceResolver`, `LayoutResolver` | yes. `enableCreateWorkspaces=true`, `defaultWorkspaces=false` |
| `/k1admin` → `users` | AdminLayout (`AuthAdminGuard`, **Management:Access**, + `features.adminModule`) | AdminModule (root/root-routing.module.ts:6 `ADMIN_ROOT_PATH='k1admin'`) | | adminModule=true |
| `/k1admin/admin-panel` | AdminPanelComponent (health) | | parent guard only | yes |
| `/k1admin/users/users` | UsersTableComponent | | Users:View | yes |
| `/k1admin/users/roles` | RoleTableComponent | | Roles:View | yes |
| `/k1admin/users/organizations` (`/add`, `/edit/:id`) | Organizations / OrganizationForm | | Organizations:View (+Add / +Edit) | yes |
| `/k1admin/cameras` → `choose-vms` | CamerasComponent / ChooseVms | | Cameras:LoadModule | yes |
| `/k1admin/cameras/workflow/{upload[/:vmsId], choose-path/:vmsId, progress/:id}` | ChooseVmsHover / ChooseSyncPath / CamerasProcess | | VMS:Edit on the `:vmsId` routes | yes |
| `/k1admin/cameras/{create-vms, manage-vms[/:id], edit/:id, :vmsId, progress-cameras/:id, choose-vms-hover}` | CreateVms / VmsForm / CameraEditForm / ... | | VMS:Edit, Cameras:Edit | yes |
| `/k1admin/system-permissions` | PermissionsComponent | | declares Permissions:LoadModule but **has no guard**, so the requirement is not enforced (bug candidate) | yes |
| `/k1admin/resource-permissions` | ResourcePermissionsComponent | | same, **no guard** | yes |
| `/k1admin/watermark` | WatermarkComponent | | Management:Access | yes |
| `/k1admin/integrations/{data-hub, general}` | IntegrationsComponent → DataHub / GeneralIntegrations | | Management:Access + `DatahubFeatureGuard` | datahub=true. The "General" menu entry is commented out |
| `/k1admin/data-hub` | DataHubComponent | | Management:Access + DatahubFeatureGuard (redirects to `/admin`, not `/k1admin`: bug candidate) | yes |
| `/k1admin/**` | AdminNotFoundComponent | | | |
| `**` | redirect `''` | | | |

The `/admin` link (navbar "Admin Panel") opens the **legacy BFF admin page**, not `/k1admin`. It is shown only for the Mexico project.

### Nati feature flags that change the UI (from project-config.Nati.json)
| Flag | Nati | Effect |
|---|---|---|
| `EventRequestType: "with-detection"` | on | Create and update go to C-Insight `event-with-detection-file` with the SapNati detection (100101). This is **the SAP trigger** (see Part C a.6) |
| `IsLimitedDispatchUnits` | true | Responders: single unit, required field, add button hidden once a unit is dispatched |
| `NotificationStatus` / `notificationNumber` / `merhav` / `area` / `RoadNumber` / `FLNotificationStart/EndKM` / `Customer*` / `equipment` / `geoName` / `guideline` / `subSubType` / `trafficField` / `emergencyField` / `blockageField` | on | Show the matching wizard fields |
| `Source`, `IdTotem`, `CadId`, `Origin` | off | Hide those properties fields and columns |
| `tabs.*` | Properties, Customer, Media, FirstResponder, EventLog, Detection, Procedures, Cameras: create+edit. ParentChild: edit only. History: off | The code also limits tabs (Part C a.2). **Create:** Properties, Customer, Event log, Responder, Media. **Edit:** + Parent/Childs, Detections, Cameras |
| `navbar.enableMonitoring` | false | Monitor link hidden |
| `eventAlarm` | false | Alarm sound / mute button likely hidden (inferred) |
| `video.bookmarks` | false | Player bookmark item hidden |
| `totemEntityEnabled` | false | Totem layer and menus off |
| `datahub` | true | DataHub admin page, TLS info panel on the map |
| `DownloadSystemReports` | true | Navbar "Reports / דוחות" (also needs Report:Access) |
| `isCompactModeAvailable` | true | Compact / normal toggle on the events table |
| `duplicateEventBehavior` | properties + location on by default; customer, media, responders off | Duplicate-event dialog checkboxes |
| `reopenEventsStatusTriplets` | all | Edit save sends `ReopenEvent=true` |
| `newDetectionsTab` | true | New detections component |
| `commentMaxLength` | 1000 | |
| `useEventsWS` (env) | true | The events table updates live over WS (no polling) |

---
## A2. Roles and permissions (summary; full tables in Part E §1)

**Model.**
- A permission is `{Entity, Action}`. Entities and actions are defined in **`domain/permissions.types.ts`** (repo root; Part E could not see this file).
- The user's list arrives from C-Insight at login and is stored as `authService.permissions` (BFF `UserLogin.Permissions`).
- **No role names are hard-coded** in the web client. "Operator", "Supervisor" and the rest are only C-Insight roles mapped to permission sets. To hide a feature for a role, take that permission away from the role in `/k1admin/users/roles` → role form (`#permissions` matrix).

**Enum values** (domain/permissions.types.ts:1-150):
- **Entity** (51): Users, Roles, Organizations, Cameras, Permissions, VMS, Site, Procedure, User, Tasks, Events, Video, Rule, Layer, ShiftManagement, Audit, Suspect, Vehicle, Sensor, Resource, IM, Administration, Report, USAP, Dashboard, Object, Banner, Search, "Data Dashboard", Management, "C-React", Multilanguage, SafetyNetCAD, SuspectList, RedList, SiteList, "External Data", ProceduresWeb, Segment, Profile, WhiteList, Case, Reminder, YasamDispatch, PatrolDispatch, M5Dispatch, DataHub, DataHubConfiguration, Tls, CC.
- **Action** (~90): View, ViewDetection, ExportDetection, Add, Update, Delete, ChangeClientLanguage, ExportToPDF, Share, Login, Joystick, Handle, Reject, "View System Users", "Set User State", …, LoadModule, Access, Create, …, Assign, …, Edit, …, Reassign, Reopen, Close, FalseAlarm, FalseAlarmByOwner, Group, UpdateField, UpdateFieldByOwner, …, "Video screen live", "cameras layer", "responders layer", "video from map", Bookmark, ManageSavedViews.

**Permissions the 3.1.1 UI actually checks:**

| Entity:Action | Hides |
|---|---|
| Events:Create | navbar **Create event** (`btn-navbar-create-event`) |
| Events:LoadModule + Events:View | whole events table (shows `.no-access`) and the `events_table` widget in the catalog |
| Events:Handle | event-details footer **Handle** (`btn-handle-event`). The row context-menu Handle has **no** permission check, only state checks (asymmetry) |
| Events:Update | footer **Edit** |
| Events:UpdateField | footer **Save** (`btn-save-event`) and field editability |
| Events:Close | wraps an empty block: the Close-event and Create-child buttons are commented out in 3.1.1 (verified event-details.component.html:403-460) |
| Events:ViewDetection | detection play and folder buttons |
| Reminder:Add / View / Update / Delete | reminder block, edit, remove |
| Object:Access | Objects tab (and EDIT_TABS has no Objects entry anyway) |
| Site:View | "site" type in objects search |
| YasamDispatch / PatrolDispatch / M5Dispatch : View, Update | which dispatch unit types can be assigned |
| USAP:Access + USAP:LoadModule | map widget and map (`COMMON.NO_ACCESS`) |
| Video:LoadModule + Video:Access | cameras widget, camera tiles, the CAMERAS preset workspace. **Bug candidate:** without Video:Access *all* user workspaces vanish (workspaces.service.ts:662-680, filter has no `return`) |
| Video:Joystick | PTZ |
| Video:Bookmark | player bookmark |
| Video:ManageSavedViews | saved-views save and manage |
| Report:Access | navbar Reports |
| Management:LoadModule | sidebar Settings → /k1admin |
| Management:Access | admin area, watermark, data-hub. Also the Mexico-only monitor, admin link and admin manual |
| Users:LoadModule, Cameras:LoadModule, Permissions:LoadModule, Tls:Update | admin side-menu items (DataHub needs Tls:Update) |
| Users:View / Roles:View / Organizations:View/Add/Edit / VMS:Edit / VMS:Delete / Cameras:Edit | admin routes and buttons |

**Mechanisms:**
- `*appHasPermission="[Entity, Action]"` (**Entity first**; removes the element from the DOM). File: auth/directives/has-permission.directive.ts.
- `AuthService.hasPermission()` (AND of all given). File: auth/services/auth.service.ts:405.
- `AuthAdminGuard`: redirects to `/unauthorized` with a toast "משתמש זה אינו מורשה למשאב זה". File: auth/guards/auth-admin.guard.ts.
- `*appOwnerOnly`.

**Server side.** Only the VMS and camera endpoints check permissions in the BFF. Users, roles, orgs, watermark and DataHub endpoints only check that the user is logged in. A Playwright test that calls the API directly can bypass the UI gating (Part E §12).

### Event state rules (decide which buttons and menu items appear)
`domain/events.models.ts:865-915`. EventState (`domain/events.types.ts:29`): new=0, unhandled=1, inProgress=2, suspended=3, closed=4.

| Rule | Condition | Used by |
|---|---|---|
| `canBeHandled` | `OwnerID === -1` (nobody owns it) | footer Handle |
| `canBeHandledWithStatus` | `OwnerID === -1` OR `State === new` | context-menu Handle |
| `canBeUnhandled` | `OwnerID === me` | footer Unhandle |
| `canBeUnhandledWithStatus` | `OwnerID === me` AND `State === inProgress` | context-menu Unhandle |
| `canBeEdited` | not suspended or closed, AND `OwnerID === me` | Edit. **You must Handle an event before you can edit it.** Also controls the PBX popup |
| `canBeClosed` | `State !== closed` | footer "Close" (which only exits edit mode) |
| `canBeParent` | no parent, and (`inProgress` arg: not inProgress / else: me-owned or new) | Create child, Add children |

**QA flow:** open event → Handle (PUT `events/{id}/handle`) → Edit → change → Save (PUT `events/{id}`, goes to SAP) → Close (exit) → choose Unhandle in the "שחרר את האירוע מנעילה?" prompt.

---
## A3. Realtime (WebSocket)

**Transport.**
- Native WS to `socketUrl` (env, e.g. `ws://…:3001/api/v1/ws`). File: ws/services/ws.service.ts. Reconnect backoff 1–15 s; reconnects when the tab becomes visible.
- Client → server messages are **not** sent on the socket. They are `POST users/ws/notify` (`{request_id, subject, detail}`; ws.service.ts:177).
- `emitWithResponse` waits for `response_<subject>` with a 5 s timeout.
- `CommunicatorService` (communicator/communicator.service.ts) wraps WsService. Every `communicatorService.on(X)` listens to both local cross-module messages and server pushes with the same subject.
- Server pushes come from BFF `app/utils/events-ws-helper.js` (C-Insight publications) and from controllers.

| Subject (server push) | BFF source | WC listener | What refreshes |
|---|---|---|---|
| `refreshEventTable` | events-ws-helper.js:367 (new event published by C-Insight) | events-table.component.ts:361; events-map-layers.component.ts:833 | Adds or updates the row if it passes the active filters (rejects are logged via `logFilterReject`); adds the map point. The wizard also emits it locally after save (event-wizard.service.ts:815,1100) |
| `updateEvent` | events-ws-helper.js:327 (Operation Update) | events-table.ts:439, event-details.ts:529, event-wizard.service.ts:1070 (triggers **pending dispatch** 10 s later), events-map-layers.ts:814 | Row update or removal (e.g. closed while not in archive), open details refresh, map symbol |
| `updateEventState` | same, when RelatedOperation=StateOperation (handle/unhandle/close) | events-table.ts:488, event-details.ts:533, events-map-layers.ts:824 | Owner / state columns, footer Handle/Unhandle buttons |
| `newSapPbxEvent` | events-ws-helper.js:361 (PBX call matched to the user) | root-layout.component.ts:165 | Opens the incoming-event popup or details. If a modal is already open: conflict modal `incoming-call-conflict-modal` (`btn-incoming-call-later` / `btn-incoming-call-open-new`). Dropped if `!canBeEdited` |
| `eventExternalNotification` | controllers/events.js:315 | event-incoming-notifi.component.ts:25 | "New event" toast (`incoming-event-toast`, `btn-view-event`) |
| `eventClose` | controllers/events.js:465 (closeEvent) | events-map-layers.ts:787 | Removes the map point |
| `reminder-time-expired` | events-ws-helper.js:272 | events-table.ts:509 | Fetches the expired events by id and updates the reminder rows |
| `dispatchUnitUpdated` | events-ws-helper.js:281 | events-table.ts:374 (handling-responder / SLA cells), event-dispatch.component.ts:134 (responder cards / milestones) | Responder status, SLA |
| `cameraStatusChange`, `totemStatusChange` | events-ws-helper.js:251 via constants/unit-types.js | cameras.service.ts:631, totem-status.service.ts | Camera health chips and tree status |
| `tls-health-change` (also `tls-change`, `tlc-change`) | services/externalApi/index.js:5255-5443 | arcgis-map.component.ts:823 (`tls-health-change` only), tls.service.ts:19 (`Add-tls`) | TLS map symbol and panel health |
| `permissionChanged`, `cameraPermissionsDelta` | events-ws-helper.js:300, utils/camera-permissions-delta.js:187 | player.component.ts:433, cameras.service.ts:197 | Camera list and player access refetch |
| `cameraLockPtz` / `cameraUnlockPtz` | controllers/cameras.js:251/216 | player.component.ts:407/420 | PTZ locked-by-other indicator |
| `workspaceAdded / workspaceUpdated / workspaceDeleted / workspacesReordered` | controllers/workspaces.js:82-165 | workspaces.service.ts:97-155 | Sidebar workspace list (syncs across tabs and sessions of the same user) |
| `layoutUpdated` | controllers/layouts.js:154 | layout-container.component.ts:269 | Workspace grid |
| `updateUserPrefs` | controllers/users.js:242 | settings.service | Theme, language, sidebar, table prefs |
| `vehiclesReloaded` | controllers/admin.js:1483 | event-vehicles.service.ts:19 | Vehicle lists |
| `focusWorkspace`, `workspaceZIndexChanged`, `cameraOccupancyChanged` | controllers/cross-module.js | via SocketSubjects (domain/sockets.types.ts) | Multi-window coordination (event row click opens GIS/video in other browser windows) |
| `logined`, `logout`, `forbidden`, `refreshToken`, `errorMessage` | routes/websocket.js, ws/index.js, controllers/users.js, auth.js, admin.js:846 | auth.service.ts:119 (forbidden → logout), app.component.ts:56 (error toast) | Session |
| `videoHealthAlert` | utils/video-health-alerts.js:135 | **no WC listener found** | none (inferred: unused) |

**Polling and timers.**
- `eventsPolling` (env 10000) is read in events-table.component.ts:330. With `useEventsWS=true` the table refreshes only on WS messages and user actions; no interval poll was found (inferred).
- `eventTableRandomFetchDelayMilliseconds` = 30000 (Nati) sets the upper bound of the random delay before a refetch (anti-thundering-herd; ts:331).
- `keepAlivePolling` 30000 → `POST users/keepAlive`.
- `detectionsPolling` 15000 → detections tab.
- `reminderTimerInterval` 30000.
- `timeoutForResponderCreateEvent` 10000.

---
## A4. Icon legend highlights (full legends in Parts B §2–3, C (c), D §2.2, 2.3, 7, 8.3, E)

Note: navbar and sidebar icons are CSS-mask SVGs in `src/assets/icons/{navbar,sidebar,figma}/`. Events UI uses PrimeIcons (`pi pi-*`). Hebrew text is from `src/assets/i18n/he.json`.

| Where | Icon | Tooltip / label (en / he) | Action | R/W |
|---|---|---|---|---|
| Navbar | `navbar/search-plus.svg` | Create event / צור אירוע | open create wizard | → W on save |
| Navbar | `navbar/language.svg` | Language / שפה | switch language (POST users/settings) | W prefs |
| Navbar | `navbar/info-circle.svg` | Info / מידע | version panel (GET version) | R |
| Navbar | text link | Reports / דוחות | Generate Report modal | R |
| Navbar | `sidebar/menu-toggle.svg` | aria "Collapse/Expand sidebar" | toggle sidebar | W prefs |
| Sidebar | `sidebar/dashboard.svg` | Dashboard / דאשבורד | /dashboard | R |
| Sidebar | `sidebar/settings.svg` | Settings / הגדרות | /k1admin | R |
| Sidebar | `pi pi-plus-circle` | aria "Add a new workspace / הוסף סביבת עבודה חדשה" (section "Add Widget / הוסף ווידג'ט") | workspace wizard → POST users/workspaces | W |
| Sidebar | `pi pi-sign-out` | Log out / התנתקות | POST users/logout | W session |
| Events toolbar | `pi pi-bars` / `pi pi-align-justify` | Compact / תצורה מקובצת; Normal / תצורה רגילה | view mode | W prefs |
| Events toolbar | `icons/filter.svg` | none | show / hide the filter bar (hiding **clears filters**) | R |
| Events toolbar | `pi pi-filter` | none | **column visibility**, not filters | R |
| Events toolbar | `icons/archive.svg` / `archive-gray.svg` | toast "עכשיו החיפוש הוא בארכיון" | archive (closed events) search | R |
| Events toolbar | `pi pi-calendar`, `pi pi-search` | Search / חיפוש | date range, free text | R |
| Row context menu | `pi pi-lock` | Handle / לטפל | PUT events/{id}/handle | **W** |
| Row context menu | `pi pi-unlock` | Unhandle / לבטל טיפול | PUT …/unhandle | **W** |
| Row context menu | `pi pi-pencil` | Edit / עריכה | open details in edit | R |
| Row context menu | `pi pi-sitemap` | Create child event / צור אירוע בן; Add child events / הוסף אירוע בן; Link to parent event / קשר לאירוע אב | child / parent flows | W on save |
| Row context menu | `pi pi-phone` | Repeat call / פניה חוזרת | link to parent (repeat call) | W on save |
| Row context menu | `pi pi-map` | Locate on map / אתר על המפה | map zoom | R |
| Row context menu | `pi pi-video` | Watch video / צפה בסרטון | **hidden for Nati** | |
| Event details header | `pi pi-plus` → `figma/duplicate_event.svg`, `link_to_parent.svg`, `link_to_child.svg` | Duplicate Event / שכפל אירוע; Link to Parent Event / קשר לאירוע אב; Link to Child Event / הוספת אירוע בן | duplicate → create; link | W |
| Event tabs | `pi-info-circle` / `pi-user` / `pi-calendar` / `pi-sitemap` / `figma/responder.svg` / `pi-share-alt` / `pi-images` / `pi-video` | פרטי אירוע / פונה / יומן / אב ובן / הקצאה / איתורים / מדיה / מצלמות (Properties / Customer / Event log / Parent-Childs / Responder / Detections / Media / Cameras) | tabs | |
| Map context menu | `icons/plus.svg` (edit mode `edit.svg`) | Create event / צור אירוע (Update event / עדכן אירוע) | create wizard prefilled | → W |
| Map context menu | `info-camera-map.svg`, `live-camera-map.svg`, `add-to-grid-map.svg` | Info / מידע; View feed / צפה במצלמה; Add to grid / הוסף לרשת | object info, floating video (POST vmss/token), add camera to grid | R / UI |
| Map rail | `figma/device-layer.svg` → `device-layer-{camera,traffic-light,light,road}.svg` | **no tooltip**. Layers 4 מצלמות תנועה, 5 מרכזיות רמזורים, 3 מרכזיית תאורה, 17 שלטים אלקטרוניים | toggle geonet layers (localStorage) | R |
| Map rail | `figma/responder-layer-responder-menu.svg` → `responder-layer-{waze-car-accident, car-on-road-side, service-car-routes, real-time-service-car-location}.svg` | **no tooltip**. Layers 13 ווייז תאונות, 24 Waze רכב עצר, 16 צי רכב מיקום אחרון, 23 רכבי סיור ושירות מסלולים (icons for 16 and 23 look swapped) | toggle | R |
| Map rail | `esri-icon-basemap`, layers stack svg | aria "Basemap variants"; Layers / שכבות | basemap, layers panel | R |
| Admin side menu | `pi-user` / `pi-users` / `pi-video` / `pi-key` / svg / `pi-video` / database svg | לוח ניהול / משתמשים ותפקידים / מצלמות / הרשאות מערכת / הרשאות משאבים / סימן מים / מרכז נתונים (Admin panel / Users & Roles / Cameras / System Permissions / Resource Permissions / Watermark / DataHub) | admin pages | |

---
## A5. Playwright selector tips (merged; details in each part)
- **Login:** `#email`, `#password`, `#rememberMe`, `#loginFormBtnLocal`. These are template-driven (`name=` + `ngModel`), **not** formControlName. Org picker: `p-dropdown[name=organizations]`, `form.app-org-form button[type=submit]`.
- **Navbar and sidebar:** use `data-testid`: `btn-navbar-create-event`, `navbar-language-trigger` + `[data-automationid=navbar-language-option-he|en]`, `btn-navbar-version-info`, `navbar-reports-link`, `navbar-role-dropdown`, `navbar-user-avatar`, `sidebar-menu-dashboard`, `sidebar-menu-settings`, `sidebar-workspace-<name lower-case>`, `sidebar-logout-btn`, `#theme-switcher`, `button.sidebar-section-add-btn`.
- **Events table:** `[data-testid^=event-row-]`, `td.col-{ColumnKey}`, `btn-apply-filters`, `btn-toggle-filter-bar`, `filter-toggle-{field}`, `filter-apply-btn`, `more-filters-*`, `template-selector-dropdown`, `input.search-input`, `img.archive-icon`, `.view-toggle-btn`. Context menu: `[data-automationid=context-menu-handle-event|unhandle-event|edit-event|create-child|add-children|add-parent|repeat-call|locate-on-map]` (attribute rendering inferred; fall back to `.p-contextmenu .p-menuitem-text:has-text("לטפל")`).
- **Event details:** `.p-sidebar.event-details-modal.view|.edit`, tabs `.event-tabview .p-tabview-nav li` (match by Hebrew text), `btn-handle-event`, `btn-unhandle-event`, `btn-save-event`, Edit = `button.p-button-primary:has-text("ערוך")`. Busy overlay: `.buttons-blocker.on` (wait until gone). Duplicate: `p-button.duplicate-event`, `#linkAsChild`, `#behavior_{properties|location|customer|media|responders}`, `.btn-add`.
- **Create wizard:** `btn-save-event`, `btn-close-event`, `event-type-picker`, `priority-picker`, `severity-picker`, `short-description-input`, `description-textarea`, `event-comment-textarea`, `region-picker`, `event-directions-picker` (`AutomationId="UDUD"/"NSWE"`), `customer-phone-input`, `involved-vehicle-form-{plate,type,engine,brand,model,colour,notes,save,cancel}`. FormControl names to target with `[formcontrolname=…]`: EventType, EventSubType, EventSubSubType, Severity, Priority, Traffic, NotifStatus, Merhav, Ezor, RoadNumber, FLNotificationStartKM, FLNotificationEndKM, CustomerDirectionLong/Lat, Description, Notes, RequiredStart/End, BlockageType, CustomerName, CustomerPhoneNumber (full list in Part C a.3–a.5).
- **Map:** `.map-container[data-uniqid]`, `cscore-search-widget`, `button.layers-panel__trigger`, `.layers-panel__row`, `.device-layers-container .icon-box:nth-child(n)` (position only, no labels), `.wrapper .action-wrapper` (right-click menu). The map is ArcGIS canvas, so click features by coordinates or use search.
- **Cameras:** `#cameras_filterquery`, `[data-testid^=camera-item-]`, `[data-testid^=btn-grid-bar-]`, `[data-testid^=btn-camera-pane-]`, `[data-testid^=btn-saved-views-]`.
- **Admin:** role form `#roleName #roleType #permissions`. Org form `#name #organizationType #priority #roles #users`. VMS and camera forms use field ids. Watermark is fully `data-testid`. The user form and DataHub have no stable attributes, so use label text. Side menu: `li.sidebar-item:has-text(...)`.
- **General:** PrimeNG dialogs → `.p-dialog`, `.p-confirm-dialog-accept/-reject`. Toasts → `.p-toast-message`. The UI is RTL Hebrew by default; switch to English via the language menu for stable text, or select by Hebrew strings taken from he.json.

---
## A6. Cross-check notes and corrections between parts
- Part E §1.3 lists "CLOSE EVENT" (Events:Close) and "CREATE CHILD EVENT" (Events:Update) footer buttons. **Both are commented out in 3.1.1** (verified event-details.component.html:403-460). The permission wrappers render nothing.
- Part E §1.1 says `domain/permissions.types` was missing. It exists at repo-root `domain/permissions.types.ts` (outside `src`), and the full enum is summarised in A2. `EventModel` state rules are in `domain/events.models.ts:865-915` (A2).
- Close event / false alarm, assign / unassign, and PDF export have BFF endpoints but **no UI trigger in 3.1.1** (Part B §9). They can't be tested through the UI.
- The map toolbar (create site / placemark / sensor search / clear map) is never rendered (Part D §7.1, inferred).

---

# PART B: Events table, event details, context menu, filters

# Events module, part 1: Events Table, Event Details, related dialogs (K1 classic WC release-3.1.1, Nati)

Paths are relative to `WC/app/modules`. BFF = `/api/v1/` (`bff/app/apidocs/swagger.json` drives most routes through `x-swagger-router-controller`; only a few are defined explicitly in `app/routes/index.js`). Gateway = C-Insight (`bff/app/services/externalApi/c-insight/CInsightApi.js`).
Legend: **W** = write/state change, **R** = read. (inferred) = deduced from code, not confirmed at runtime.
`EventModel` (state rules such as `canBeHandled`, `canBeEdited`, `canBeParent`) is imported from the `domain/...` path alias, which is **not in the extract**. All rules for which state allows what are therefore (inferred).

---
## 0. Endpoint map for this scope (WC call → BFF route → controller → gateway)

| Action | WC call site | BFF route | Controller (events.js unless noted) | Gateway / notes | R/W |
|---|---|---|---|---|---|
| List events (table) | `events/services/events.service.ts:1164` `fetchEvents` | POST `events/by-filters` (query: limit, offset, order_by, order_dir, parentChild, search, mine, openOnly; body `{filters, appliedFilters}`) | `getEventsSimple` (swagger) | C-Insight `/events/listing` | R |
| List for map | events.service.ts:1201 | POST `events/map` (index.js:161) | `getEventsForMap` | | R |
| Parent/child picker list | events.service.ts:1226 | GET `events/parentChild` | `getEventsByParentChild` | | R |
| Single event | events.service.ts:1239/1253 (`fetchEvent`, `fetchEventsByIdParallel`) | GET `events/{id}` | `getEvent` | | R |
| Handle | events.service.ts:566 | PUT `events/{id}/handle` body `{EventGUID}` | `handleEvent` | C-Insight POST `/events/change-event-state` Operation=Handle (CInsightApi.js:849) | **W** |
| Unhandle | events.service.ts:536 | PUT `events/{id}/unhandle` body `{EventGUID}` | `unhandleEvent` | change-event-state (Reassign/Reject, inferred) | **W** |
| Assign | events.service.ts:288 | PUT `events/{id}/assign/{userId}` | `assignEvent` | change-event-state Assign | **W** (no UI trigger, see §9) |
| Unassign | events.service.ts:399 | PUT `events/{id}/unassign` | `unassignEvent` | | **W** (no UI trigger) |
| Close / false alarm | events.service.ts:435 | PUT `events/{id}/close` or `/close-false-alarm` body = reason | `closeEvent` (also sends WS `eventClose`) / `closeEventFalseAlarm` | change-event-state Close/FalseAlarm | **W** (no UI trigger) |
| Save edited event | `events/services/event-wizard.service.ts:754` `toSave()` | PUT `events/{id}` multipart (index.js:185) | `updateEvent` | Nati (`EventRequestType: with-detection`): C-Insight PUT `/events/event-with-detection-file?SapEventOnly=false&SapDetectionOnly=true`, which **goes to SAP**. The BFF also auto-handles child events (externalApi/index.js:2187) | **W/SAP** |
| Save parent link | event-wizard.service.ts:870 `toSaveParent` | PUT `events/parent/{id}` (index.js:179) | `updateEventParent` | handles the event first, then updateEvent (externalApi/index.js:2376) | **W/SAP** |
| Export PDF | events.service.ts:251 (`<a href>` with `access_token` in the query) | GET `events/{id}/export/{format}` | `exportEvent` (PDFKit) | | R (no UI trigger) |
| History | events.service.ts:1013 | GET `events/{id}/history` | `getEventHistory` | C-Insight `/history/byEntityId/{GUID}` | R |
| Cameras / procedures / reminder | events.service.ts:1033 / 1051 / 1403 | GET `events/{id}/cameras`, `/procedures`, `/reminder` | getEventCameras / getEventProcedures / getEventReminder | | R |
| Org users (Owner column) | events.service.ts:1357 | GET `users/getCurrentOrganizationUsers` | users.js | | R |
| Filter config (dialog) | `events/services/event-filters.service.ts:137` | GET `events/info/filters` | `getEventsFilters` | | R |
| Filter value lists | event-filters.service.ts:288 | GET `filters/configuration/{x}` | **No BFF route found in swagger or index.js; it would return 404** (inferred, legacy) | | R |
| Views/templates | `events/domain/filter-sort-template/filter-sort-templates.service.ts:45` | GET `event-filter-templates` | event-filter-templates.js `getTemplates` | C-Insight `/event-filter-templates` (read-only, no create/update in UI) | R |
| Reference data | events.service.ts:611-904 | GET `events/info/{event-types, event-types-with-subtypes, event-all-types, event-sub-types/{id}, source-type, priority, severity, traffic-disruption, services, areas, directions, closing-reasons, false-alarm-reasons}` | events.js getXxx | | R |
| Prefs (view mode, column order/widths, SLA filter pref) | settings/services/settings.service.ts:97 | POST `users/settings` | (inferred users.js) | also mirrored in the cookie `SettingsStorageId` | **W (user prefs)** |
| Compact toggle audit | audit/services/audit.service.ts:38 | POST `audittrail` | audit.js | EntityName `isCompactView` | **W (audit)** |
| Row click → GIS/video windows | workspaces/services/cross-module.service.ts:987 `showLocationAndVideo` | POST `cross-module/browser/event-location-and-video` | cross-module | moves other browser workspaces | W (UI side effect) |
| Watch video / open cameras | cross-module.service.ts:247 `openNewWorkspaceWithVideo` | POST `cross-module/browser/...` | | | W (UI) |
| Static configs | compact-view.service.ts:161, event-reference-data.service.ts:413 | `assets/config/compact-view.config.json`, `event-table.config.json` (static, not BFF) | | | R |

Client-side persistence: filter rules go to the cookie `eventsFilters` (event-filters.service.ts:108/354). The sort goes to the cookie `filterSort`. The invisible columns go to the cookie `invisibleEventColumns` (events.service.ts:131). The rows-per-page value goes to sessionStorage `eventsTableRows`. The filter-bar toggle goes to localStorage `eventsTableFilters`. The archive flag is saved by `filtersService.updateArchiveStorage`. The scroll position goes to `eventsTableScrollTop`.

---
## 1. widget-events wrapper (`widgets/modules/widget-events`)
- Widget id `events_table`, name "Events table", icon `pi pi-calendar`, preferredSize `lg` (metadata.ts). It is the **only** host of `<app-events-table>` (widget-events.component.html:1). There is no `/events` route. The table lives on a workspace layout.
- It passes the `model` (WidgetModel) and relays `onMenu` / `onMenuOpened` from `app-area-widget-menu` (the widget's ⋮ menu, owned by the layouts module).

## 2. Events Table (`events/components/events-table/events-table.component.*`)
**Purpose:** paged, sortable, filterable tree table of events (parent → children expandable) with live WS updates.
**Access gate:** `hasAccess` = permission Events/LoadModule **and** Events/View (ts:706-730). Without it, `.no-access` shows `COMMON.NO_ACCESS` ("You don't have access to this module" / "אין לך גישה למודול זה") (html:902).
**Config (Nati):** rows=20 (`tables.eventTable.rows`). Filter debounce 500 ms. Random fetch jitter up to 30 000 ms (`eventTableRandomFetchDelayMilliseconds`). `eventsPolling` comes from the env json (staging 3000, prod 5000). Live updates are on when env `useEventsWS: true` (ts:353-420), with listeners for `refreshEventTable`, `eventChildAdded` and `dispatchUnitUpdated`. `isEventsFromCache`=false.

### 2.1 Header toolbar (html:1-118)
| Control | Selector | i18n en / he | Action | API | R/W |
|---|---|---|---|---|---|
| Compact view btn (`pi pi-bars`) | `button.view-toggle-btn` (1st), `.active` | tooltip `EVENTS.FIELDS.COMPACTFIELDS.COMPACT` Compact / תצורה מקובצת | `compactViewService.setViewMode('compact')` | POST users/settings (`viewModePerTable`) + POST audittrail | W (prefs) |
| Normal view btn (`pi pi-align-justify`) | `button.view-toggle-btn` (2nd) | `...NORMAL` Normal / תצורה רגילה | same | same | W (prefs) |
| Title | `.my-events` | `WIDGETS.NAMES.EVENTS_TABLE` Events table / טבלת אירועים | n/a | | |
| Views selector | `app-template-selector`, `[data-testid=template-selector-dropdown]` | see §2.5 | applies a saved template (filters + sort + columns) | GET event-filter-templates | R |
| Filter bar | `app-table-filters` (shown when the filter bar is toggled on) | see §2.4 | | | |
| Apply filters | `[data-testid=btn-apply-filters]` `.apply-filters-btn` | `SYSTEM.BUTTONS.APPLY` Apply / החל | disabled until filters are dirty. Calls `applyFilters()`, which goes to page 0 and refetches | POST events/by-filters | R |
| Filter-bar toggle (mask icon `assets/icons/filter.svg`) | `[data-testid=btn-toggle-filter-bar]` `.filter-icon` / `.filter-icon-unselected` | (no tooltip) | shows or hides the filter bar. **Hiding it clears the applied filters** (ts:2520-2566) and refetches | POST by-filters | R |
| Free-text search (`pi pi-search`) | `input.search-input[type=search]` | placeholder `search_methods.search` Search / חיפוש | debounce 500 ms, then `search` query param | POST by-filters | R |
| Archive toggle | `img.archive-icon`, `.archive-active`; src `assets/icons/archive.svg` / `archive-gray.svg` | toast `SYSTEM.MESSAGES.IN_ARCHIVE_MODE` "Now searching in archive" / "עכשיו החיפוש הוא בארכיון" | flips `openOnly`=false and applies the archive State/OccurrenceTime/IsParked defaults | POST by-filters | R |
| Date range (`pi pi-calendar` + p-calendar `.events-date-filter`) | `app-table-date-picker` | see §2.6 | | POST by-filters | R |
| Column chooser (`pi pi-filter` in `.icon-holder`) | `.icon-holder > .pi-filter` → p-overlayPanel | **Gotcha: the funnel icon opens the column-visibility panel, not filters** | §2.7 | cookie only | R |
| Widget menu | `app-area-widget-menu` | (layouts module) | | | |
| Loader | `p-progressBar.progress-bar-top` | | | | |

### 2.2 Table body / rows (html:121-804)
- `p-treeTable` with `appResizableTable`. Column drag-reorder on `th.draggable-column` saves the order to prefs (POST users/settings, ts:2716). Resized widths are kept per view mode (resizable-table.directive.ts:32).
- Row: `tr.p-selectable-row[data-testid="event-row-{Id}"]`. Child rows get `.child-event`. A locked/hovered row gets `.is-row-locked`. Cells are `td.col-{visibilityKey}` > `.cell-content` (truncation tooltip, `appTruncationTooltip`).
- **Left-click any cell** runs `toEvent()` (ts:1970). It swallows repeat clicks within 800 ms, calls POST `cross-module/browser/event-location-and-video` (locates the event and opens video in other workspaces), and emits `EventsActions.eventDetails`, which opens Event Details (§3). That opening calls GET `events/{id}`. R.
- **Right-click** runs `onContextMenu`, which opens §2.3.
- Expander: `p-treeTableToggler` in the EventID cell (normal mode) or the identification cell (compact). Expanding fetches missing children with GET `events/{id}` (ts:1670/1101).
- Sorting: `ttSortableColumn` on the header. Compact columns open a "Sort by field" dropdown instead (`.compact-sort-dropdown`, header `EVENTS.SORT_BY_FIELD` Sort by field / מיין לפי שדה, `.compact-sort-option[role=option][aria-selected]`, icons `pi pi-sort-amount-up/down`). Sorting by EventSubType or SubSubType is sent as `order_by=EventType` (ts:1577).
- Empty state: `p-messages` with `getNoResultLabel()` / `getNoResultDescription()`.
- Footer: rows dropdown `p-dropdown.events-page-amount` (labels `WIDGETS.NAMES.EVENTS_IN_PAGE` "events in a page {{count}}" / "{{count}} אירועים בדף"), total `WIDGETS.NAMES.TOTAL_ROWS` "Total {{count}} data" / "סך הכל {{count}} פריטים", and a `p-paginator` (first/last icons). The paginator is disabled while loading (`.paginator-disabled`).

**Cell renderers / icons**
| Column | Rendering |
|---|---|
| Severity | `span.status.status-{SeverityObj.Name.en without spaces}` (colored chip) |
| Priority | `i.priority.border-circle.iconbox` with class = Priority Name.en, plus `.priority-label` |
| NotifProcessingStatus | `EVENTS.FIELDS.NOTIFICATION_STATUS.{sapStatus}` (SAP status pipe) |
| Description (Nati) | shows `EventTrafficExtension.NotificationDescription`, not `Description` (ts:2753 `isNati()`) |
| Comment | `span.long-desc` with an HTML tooltip (`[escape]=false`; HTML-injection candidate, inferred) |
| location (compact) | `.location-compact-display` > `.location-name` (road + direction) / `.location-details` (equipment + region) |
| description (compact) | `.description-compact-display` > `.description-sub-sub-type` + `.description-text` |
| identification (compact) | `.identification-event-id` + `.identification-meta` (created-by etc.) |
| handlingResponder (compact) | `.responder-unit-name` + `span.responder-status.dispatch-status-badge.status-{statusType}` + `.responder-outcome` |
| Date formats | OccurrenceTime `dd/MM/yyyy I HH:mm:ss` (literal "I"). ReminderTime `dd/MM/yy HH:mm:ss` in **UTC** (timezone display risk). LastModificationTime/NextSla use `dd/MM/YY` (**`YY` is the week-based year in Angular**, so the year can be wrong around 1 January; bug candidate, inferred). Required times `dd/MM/yyyy HH:mm` |

### 2.3 Row context menu (`events-table/table-context-menu/table-context-menu.component.ts:105-272`)
PrimeNG `p-contextMenu`. Each item's `automationId` is rendered as the **`data-automationid`** attribute (PrimeNG MenuItem, inferred), which makes a good Playwright selector. `showChildMenu` = projectName==='Nati' (ts:57), so **true for Nati**.
| Item | Icon | i18n en / he | Shown when | Action | API | R/W |
|---|---|---|---|---|---|---|
| Handle | `pi pi-lock` | `EVENTS.CONTEXTMENU.HANDLE` Handle / לטפל | `currentEvent.canBeHandledWithStatus(userId)` (inferred: unowned, open state) | emits `EventsActions.handleEvent` (`isNeededModulesLoad:true`). The service PUTs `/handle`, then locates on map and **opens video after 6 s if cameras exist** (events.service.ts:508-528) | PUT events/{id}/handle | **W** |
| Unhandle | `pi pi-unlock` | `...UNHANDLE` Unhandle / לבטל טיפול | `canBeUnhandledWithStatus(userId)` (inferred: owned by me) | `unhandleEvent` | PUT events/{id}/unhandle | **W** |
| Edit | `pi pi-pencil` | `...EDIT` Edit / עריכה | always | `EventsActions.editEvent` opens Details, then `toEdit()` if `canBeEdited`. Otherwise it shows the toast `EVENTS.ERRORS.EDIT_NOT_AVAILABLE` | GET events/{id} | R (opens edit) |
| Create child event | `pi pi-sitemap` | `...CREATE_CHILD` Create child event / צור אירוע בן | Nati && `canBeParent(false,uid)` | fetches the full parent, then emits `createEvent` (opens the **create wizard**, other agent) | GET events/{id} | R→W later |
| Add child events | `pi pi-sitemap` | `...ADD_CHILDREN` Add child events / הוסף אירוע בן | Nati && canBeParent | `searchEvents` opens events-related-search (§7) | | |
| Link to parent event | `pi pi-sitemap` | `...ADD_PARENT` Link to parent event / קשר לאירוע אב | Nati && `canAddParent(uid)` | `searchEventsParent` opens events-add-parent (§7) | | |
| Repeat call | `pi pi-phone` | `...REPEAT_CALL` Repeat call / פניה חוזרת | Nati && canAddParent | `searchEventsParentByRepeatCall` opens add-parent in repeat-call mode | | |
| Watch video | `pi pi-video` | `...WATCH_VIDEO` Watch video / צפה בסרטון | **not Nati** (`!showChildMenu`) and the event has cameras | openNewWorkspaceWithVideo | cross-module | W(UI) |
| Locate on map | `pi pi-map` | `...LOCATE_ON_MAP` Locate on map / אתר על המפה | always | `MapActions.locateOnMap` | none | R |
automationIds: `context-menu-handle-event`, `-unhandle-event`, `-edit-event`, `-create-child`, `-add-children`, `-add-parent`, `-repeat-call`, `-watch-video`, `-locate-on-map`.
There is **no permission-service check** on the context menu, only EventModel state. The footer Handle button in Details requires Events/Handle (asymmetry, inferred QA gap).

### 2.4 Filter bar (`table-filters/*`)
- `[data-testid=visible-filters-row]`. One button per selected column: `button.filter-toggle-btn[data-testid="filter-toggle-{field}"]` with `.filter-count-badge[data-testid="filter-count-{field}"]` and a chevron `pi pi-chevron-down`. The popup is `[data-testid="filter-popup-{field}"]` containing `app-table-filter`.
- Default filter-bar columns (`assets/config/event-table.config.json` defaultFilterColumns): **OwnerID** (Owner / מטפל), **NotifProcessingStatus** (Event Status / סטטוס אירוע), **EventTypeSubSubType** (Sub type / סיווג 3), **RoadNumber** (Road number / מספר כביש), **Region** (Region / מרחב), **RequiredStartTime** (Required Start / זמן תקן התחלת אירוע). Never filterable (`removedFilterColumns`): EventID, OccurrenceTime, Description, FL Start/End KM, the compact columns, ReminderTime, IdTotem, CadId.
- "More" `[data-testid=filter-toggle-more]` (`EVENTS.FILTERS.MORE` More / עוד) opens `app-more-filters` `[data-testid=more-filters-panel]`. Inside: search `[data-testid=filter-search-input]` (`EVENTS.FILTERS.SEARCH` Search / חפש), per-column checkbox `[data-testid="more-filters-checkbox-{field}"]` (inputId `column-{field}`) that adds the column to the bar, and Reset `[data-testid=more-filters-reset-btn]` (`EVENTS.FILTERS.RESET` Reset / איפוס), which clears all rules (TMT0-42840).
- `app-table-filter` (table-filter.component.html):
  - date-period dropdown `[data-testid=filter-date-period-dropdown]` plus custom range `[data-testid=filter-date-range-calendar]`.
  - multi-select checkboxes `[data-testid="filter-checkbox-{value}"]`, grouped `[data-testid="filter-checkbox-group-{group}"]` (responder groups `EVENTS.FIELDS.RESPONDER.{GROUP}`).
  - condition dropdown `[data-testid=filter-condition-dropdown]` and value inputs `[data-testid=filter-value-input]` / `filter-value-calendar`.
  - remove rule `[data-testid="filter-remove-rule-{i}"]` (`pi pi-times`), boolean `[data-testid=filter-boolean-dropdown]`.
  - Reset `[data-testid=filter-reset-btn]` and Apply `[data-testid=filter-apply-btn]` (`EVENTS.FILTERS.APPLY` Apply / החל).
  - The SLA-period choice can be **saved as a user pref** (table-filter.ts:501, POST users/settings).
- Filter changes only mark the filters dirty. The fetch happens on the toolbar **Apply** (ts:1792-1822). Rules are saved to the `eventsFilters` cookie.
- Option sources (ts:2070-2300): event types, severity, priority, directions, areas/regions, org users (GET users/getCurrentOrganizationUsers), dispatch units and statuses.

### 2.5 Views / template selector (`template-selector/*`, TMT0-43286)
- `p-dropdown[data-testid=template-selector-dropdown]` (`.template-selector__trigger`). Trigger icon `pi pi-bookmark`, active name `[data-testid=template-selector-active-name]`. Options are `[data-testid="template-selector-option-{id}"]`, and the active one shows `pi pi-check` (`.template-selector__item--active`). Empty state: `[data-testid=template-selector-empty]` `EVENTS.TEMPLATES.NO_TEMPLATES` No views / אין תצוגות. Placeholder `EVENTS.TEMPLATES.PLACEHOLDER` Views / תצוגות.
- Selecting a view **replaces** all filters (ad-hoc rules, overlays, date range), then applies the template sort/columns and openOnly (events-table.ts:1843). R. Templates are read-only (GET only). Matching the live state back to a template is done in `domain/filter-sort-template/filter-sort-template.match.ts`. Date tokens are resolved in `date-token.ts`.

### 2.6 Date picker (`table-date-picker/*`)
- `p-calendar.events-date-filter`, range mode, 2 months, readonly input, placeholder `EVENTS.FIELDS.DATE.DATE` "Search by date" / "חיפוש לפי תאריך".
- Footer preset dropdown `EVENTS.FIELDS.DATE.DATE_PLACEHOLDER` "Choose Preset Dates" / "בחר מהרשימה". Presets: Today / היום, Yesterday / אתמול, This Week / שבוע זה, Last Week / שבוע שעבר, This Month / חודש זה, Last Month / חודש שעבר.
- `button.clear-date-filter` (`pi pi-times`, `EVENTS.FIELDS.DATE.CLEAR` "Clear date filter" / "נקה סינון תאריך").
- The icon `.icon-holder.offset-top` (`pi pi-calendar`) gets `.filter-active` when a range is set. Selecting both ends refetches.

### 2.7 Column display (`events-column-display/*`)
- Title `EVENTS.TABLE.VISIBLE_COLUMNS_TITLE` "Visible columns" / "עמודות גלויות". One `p-inputSwitch[inputId={colId}]` (`name` = translated title) per column that the project config allows. Toggling calls `setInvisibleColumns`, which saves to the `invisibleEventColumns` cookie. R.

### 2.8 Columns: keys, headers, Nati visibility
Definition: `events/domain/events.helper.ts:63` (`eventTable`). Nati `tables.eventTable.columnVisibility` sets IsParked (not listed), State, Source, IdTotem and CadId to **hidden**. Compact mode hides the compact "source" columns and shows the 4 compact columns. Normal mode hides the compact columns (`domain/compact-view/compact-view.service.ts:215-233`).

| visibilityKey | filter/sort field | Header key | en | he | Nati |
|---|---|---|---|---|---|
| EventID | EventID | EVENTS.FIELDS.EVENT_ID | Event ID | קוד אירוע | N |
| SourceType | SourceType | EVENTS.FIELDS.SOURCETYPE | Source Type | מקור אירוע | N,C |
| OccurrenceTime | OccurrenceTime | EVENTS.FIELDS.OCCURANCE_TIME | Occurence Time | זמן התרחשות | N,C* |
| NotifProcessingStatus | NotifProcessingStatus | EVENTS.FIELDS.SAP_STATUS | Event Status | סטטוס אירוע | N,C |
| Comment (not sortable) | Comment | EVENTS.FIELDS.COMMENT | Comment | הערה | N,C |
| location (compact) | location | EVENTS.FIELDS.ADDITIONAL_COLUMNS.LOCATION | Location | מיקום | C |
| EventSubSubType | EventTypeSubSubType | EVENTS.FIELDS.SUBSUB_TYPE | Sub type | סיווג 3 | N |
| Description (not sortable) | Description | EVENTS.FIELDS.DESCRIPTION | Description | תיאור | N |
| handlingResponder (compact) | handlingResponder | ...ADDITIONAL_COLUMNS.HANDLING_RESPONDERS | Handling Responders | ניידות מטפלות | C |
| description (compact) | description | ...ADDITIONAL_COLUMNS.DESCRIPTION | Description | תיאור | C |
| identification (compact) | identification | ...ADDITIONAL_COLUMNS.IDENTIFICATION | Identification | זיהוי | C |
| DispatchSLAArrival | DispatchSLAArrival | EVENTS.FIELDS.RESPONDERS_FIELDS.UNIT_ARRIVAL | SLA Arrival | SLA הגעה | N,C |
| DispatchSLAEnd | DispatchSLAEnd | ...UNIT_END | SLA End | SLA סיום | N,C |
| CreatedBy | CreatedByUserID | EVENTS.FIELDS.CREATED_BY | Created by | יוצר האירוע | N |
| Severity | Severity | EVENTS.FIELDS.SEVERITY | Severity | חומרה | N,C |
| DirectionUD | Direction | EVENTS.FIELDS.DIRECTION_U | Direction U/D | כיוון ע/י | N |
| LastModificationTime | LastModificationTime | EVENTS.FIELDS.LAST_MODIFICATION_TIME | Last Update | עדכון אחרון | N,C |
| Owner | OwnerID | EVENTS.FIELDS.OWNER | Owner | מטפל | N,C |
| ReportBackToCaller | EventTrafficExtension.ReportBackToCaller | EVENTS.FIELDS.IS_RETURNED | Return to caller? | חזרה לפונה | N,C* |
| Area | Area | EVENTS.FIELDS.EZOR | Area | אזור | N,C* |
| EventType | EventType | EVENTS.FIELDS.TYPE | Type | סיווג | N,C |
| EventSubType | EventTypeSubType | EVENTS.FIELDS.SUB_TYPE | Event Sub Type | סיווג משני | N,C* |
| ReminderTime | ReminderTime | EVENTS.FIELDS.REMINDER_TIME | Reminder Time | זמן תזכורת | N,C* |
| DirectionNSEW | StreetAddress | EVENTS.FIELDS.DIRECTION_N | Direction N/S/E/W | כיוון צ/ד | N |
| NextSla | NextSla | EVENTS.FIELDS.NEXT_SLA | Next Sla | SLA הבא | N,C* |
| Priority | Priority | EVENTS.FIELDS.PRIORITY | Priority | תיעדוף | N,C* |
| RoadNumber | RoadNumber | EVENTS.FIELDS.ROAD_NUMBER | Road number | מספר כביש | N |
| IsParked | IsParked | EVENTS.FIELDS.REMINDER_FILTER_TITLE | Reminder | תזכורת | hidden (filter only) |
| Region | Region | EVENTS.FIELDS.MERHAV | Region | מרחב | N |
| FLNotificationStartKM | same | EVENTS.FIELDS.START_KM | Start KM | ק"מ התחלתי | N |
| FLNotificationEndKM | same | EVENTS.FIELDS.END_KM | End KM | ק"מ סופי | N |
| State | State | EVENTS.FIELDS.STATE | System Status | סטטוס מערכת | hidden |
| DispatchUnitName | DispatchUnitId | ...RESPONDERS_FIELDS.UNIT_NAME | Assigned Unit | הקצאה | N |
| DispatchRequestStatusType | same | ...UNIT_STATUS | Assigned Unit Status | הקצאה – סטטוס טיפול | N |
| DispatchRequestOutcome | same | ...UNIT_RESULT | Resolution | תוצאת טיפול | N |
| Source / IdTotem / CadId | same | EVENTS.FIELDS.SOURCE / IDTOTEM / CADID | Source / Totem ID / CAD ID | מקור / ID TOTEM / CAD ID | hidden |
| RequiredStart | RequiredStartTime | EVENTS.FIELDS.REQUIREDSTART | Required Start | זמן תקן התחלת אירוע | N,C |
| RequiredEnd | RequiredEndTime | EVENTS.FIELDS.REQUIREDEND | Required End | זמן תקן סיום אירוע | N,C |

N = normal view, C = compact view, C* = still visible in compact but not in the compact order list, so appended after it (inferred from column-order.ts: listed keys first, then the rest in declaration order).
Compact headers use `compact-view.config.json` translations: handlingResponder "Handling Responder / גורם מטפל", location "Location / מיקום", description "Description / תיאור", identification "Identification / זיהוי". Note that the compact config and the normal header i18n differ for handlingResponder ("ניידות מטפלות" vs "גורם מטפל").
**Nati default order.** Normal: EventID, CreatedBy, NotifProcessingStatus, Severity, EventSubSubType, Description, RoadNumber, FLNotificationStartKM, FLNotificationEndKM, DirectionUD, Area, NextSla, EventType, EventSubType, Owner, ReportBackToCaller, DirectionNSEW. All other visible columns follow (inferred).
Compact: identification, SourceType, NotifProcessingStatus, Comment, location, description, handlingResponder, DispatchSLAArrival, DispatchSLAEnd, Severity, Owner, RequiredStart, RequiredEnd, EventType, LastModificationTime. Compact widths come from `compactColumnWidths`. Compact is available because Nati sets `features.isCompactModeAvailable: true`. The config `defaultView` is "normal".

---
## 3. Event Details (`events/components/event-details/event-details.component.*`)
**Purpose:** a full-screen `p-sidebar.event-details-modal` (`.view` / `.edit` class), 95vw, modal. Left side: header + tabs. Right side: ArcGIS map (`app-arcgis-map uniqid="event-view-{Id}"`). Opened by `EventsActions.eventDetails` (row click), `editEvent` (context menu), `eventDetailsById` (map popup, incoming toast) and `openIncoming` (PBX). Hosted once in `root/components/root-layout/root-layout.component.html:27`.
**Open flow:** GET `events/{id}` (full event), set the form, then `prepareForEdit` (detections), which sets `notifStatus`.

### 3.1 Header (html:43-96)
| Control | Selector | i18n | Action | API | R/W |
|---|---|---|---|---|---|
| "+" duplicate/link menu (`pi pi-plus`) | `p-button.duplicate-event` → `p-menu.duplicate-event-menu` | n/a | opens the popup menu below | | |
| Duplicate Event (icon css `.duplicate-menu-icon.duplicate_event` → `assets/icons/figma/duplicate_event.svg`) | menu item | `EVENTS.DUPLICATE_EVENT_DIALOG.MENU.DUPLICATE_EVENT` Duplicate Event / שכפל אירוע | opens DuplicateEventDialog (§3.4) | | → create (W) |
| Link to Parent Event (`link_to_parent.svg`) | menu item, **disabled unless editMode**, hidden for child events | `...LINK_TO_PARENT_EVENT` Link to Parent Event / קשר לאירוע אב | `searchEventsParent` (fromEvent) → add-parent | | W on save |
| Link to Child Event (`link_to_child.svg`) | same conditions | `...LINK_TO_CHILD_EVENT` Link to Child Event / הוספת אירוע בן | `searchEvents` → related-search | | W on save |
| Title | `h2 span` | `COMMON.EVENT` Event / אירוע : **{Id}** | | | |
| Notification (SAP) status picker | `app-event-notifstatus-picker` (form control `NotifStatus`), readonly unless edit | Nati `features.NotificationStatus: true` | changes the SAP status as part of the save | via PUT events/{id} | W/SAP |
| Status chip | `.chip` | shown only if `features.status` and NotificationStatus is off (not Nati) | | | |

### 3.2 Tabs (`services/event-tabs/event-tabs.service.ts:166-184`, html:109-267)
`p-tabView.event-tabview`. Tab header = icon + `EVENTS.TABS.{label}`. A tab is shown when `tabs.{Key}.edit` is true in the project config (`isTabEnabled`).
| # | Tab | Icon | en / he | Nati | Component |
|---|---|---|---|---|---|
| 1 | Properties | `pi pi-fw pi-info-circle` | Properties / פרטי אירוע | yes | §4 |
| 2 | Customer | `pi pi-fw pi-user` | Customer / פונה | yes | app-event-customer (other agent). Opens first when the event has a PBX CallId |
| 3 | Reports | `pi pi-fw pi-calendar` | Event log / יומן | yes (EventLog) | app-event-details-logs (other agent) |
| 4 | Related | `pi pi-fw pi-sitemap` | Parent/Childs / אב ובן | yes (ParentChild.edit) | §6 |
| 5 | Responders | img `assets/icons/figma/responder.svg` | Responder / הקצאה | yes | app-event-dispatch (other agent) |
| 6 | History | `pi pi-fw pi-clock` | History / הסטוריה | **NO** (`History.edit:false`) | §5 |
| 7 | Detections | `pi pi-fw pi-share-alt` | Detections / איתורים | yes, uses the new component (`newDetectionsTab:true`) | other agent |
| 8 | Media | `pi pi-fw pi-images` | Media / מדיה | yes | other agent |
| 9 | Cameras | `pi pi-fw pi-video` | Cameras / מצלמות | yes | §8 |
Procedures and Objects are **not** tabs in edit mode (EDIT_TABS has no Procedures or Objects entries). Procedures render inside Properties (§4). A tab with an invalid form shows `.text-pink-500`.

### 3.3 Footer actions (html:302-485)
| Button | Selector | Permission (`*appHasPermission`) | Enabled when | i18n en / he | Action | API | R/W |
|---|---|---|---|---|---|---|---|
| Handle (`pi pi-lock`, `.p-button-warning`) | `[data-testid=btn-handle-event]` | Events / Handle | shown if `model.canBeHandled(uid)` && !edit. Disabled while the request is in flight | SYSTEM.BUTTONS.HANDLE Handle / לטפל | `eventService.handleEvent`. Then map locate + video after 6 s | PUT events/{id}/handle | **W** |
| Unhandle (`pi pi-unlock`) | `[data-testid=btn-unhandle-event]` | **none** | `canBeUnhandled(uid)` && !edit | SYSTEM.BUTTONS.UNHANDLE Unhandle / לא לטפל | emits unhandleEvent | PUT events/{id}/unhandle | **W** |
| Close | `button.p-button-secondary` with the label (no id) | none | `canBeClosed(uid) && editMode` | SYSTEM.BUTTONS.CLOSE Close / סגור | **`toCancel()`: exits edit / closes the panel, not "close event"**. It may ask `EVENTS.CONFIRMS.CHANGES_NOT_SAVED`, then `MAYBE_WANT_TO_CLOSE_WITH_UNHANDLE` "Unhandle?" / "שחרר את האירוע מנעילה?". Yes (כן) means unhandle | PUT unhandle on Yes | W (opt.) |
| Edit | `button.p-button-primary` "EDIT" | Events / Update | shown if `notifStatus` or the NotificationStatus feature is off. Enabled if `!edit && canBeEdited(uid)` | SYSTEM.BUTTONS.EDIT Edit / ערוך | `toEdit()`: wizard edit form, severity computation starts | (POST events/severity/compute, inferred) | R |
| Save | `[data-testid=btn-save-event]` | Events / UpdateField | edit && !saving | SYSTEM.BUTTONS.SAVE Save / שמור | validates (form, NotifStatus required, involved vehicles), may create the customer and vehicles, saves the long description, calls `eventWizardService.toSave()`, then closes | PUT events/{id} (to SAP for Nati) + customer/objects calls (other agent) | **W/SAP** |
| Reset | `button.p-button-secondary` "RESET" | none | edit && form dirty | SYSTEM.BUTTONS.RESET Reset / איפוס | resets the form | none | |
| "Event closed" label | `b.text-danger` | | State==closed | EVENTS.DETAILS.CLOSED Event closed / האירוע נסגר | | | |
Commented out (dead): Close-event (`toDelete`), Export, Create child event. `.buttons-blocker.on` overlays the buttons while busy. Closing the sidebar (X, dismiss) also runs `toCancel()`.

### 3.4 Duplicate dialog (`event-details/duplicate-event-dialog/*`)
- DynamicDialog, 400px, no header. Options come from project `duplicateEventBehavior` (Nati: properties "general-details" default ON, location default ON, customer OFF, media OFF, responders OFF).
- Controls:
  - `input#linkAsChild[name=linkAsChild]` "Link as child event" / "קשר כבן", disabled if the event is already a child.
  - Per-behavior checkboxes `input#behavior_{id}[name=behavior_{id}]`, labels `EVENTS.DUPLICATE_EVENT_DIALOG.VALUES.{NAME}`: General Details / פרטים כלליים, Location Details / פרטי מיקום, Customer Details / פרטי לקוח, Media Files / קבצי מדיה (accordion with media grid), First Responder Details / פרטי הקצאה (accordion listing the units).
  - Buttons `p-button.btn-cancel` (Cancel / ביטול) and `p-button.btn-add` (Create / צור אירוע).
- Title "Duplicate Event / שכפול אירוע". If the config is missing: `.no-configuration`.
- Create emits `EventsActions.createEvent` with `{sourceEvent, tabsToDuplicate, isChildEvent, responders, media}`. The create wizard (other agent) then uses `services/event-duplication/event-duplication.service.ts` `duplicateTabs()`, which copies properties/location/customer/cameras/responders/media. Media files are re-downloaded through `fetch(url)`. The final POST `events` is **W/SAP** (other agent).

---
## 4. Event details: Properties tab (`event-details-properties/*`)
- Nati only: `app-event-comment` (control `Comment`, max 1000 = `commentMaxLength`).
- Reminder accordion. Requires permission Reminder/View in view mode or Reminder/Add in create mode. Header icons `assets/icons/figma/reminder-bell-blue.svg` "Reminder Set / תזכורת הוגדרה" or `reminder-bell.svg` "Set Reminder / הגדר מתזכורת". Contains `app-event-reminder` (GET events/{id}/reminder, R. Writes go through the save, other agent).
- Properties accordion ("Properties / פרטים"):
  - type picker `[data-testid=event-type-picker]`, traffic picker (`trafficField`).
  - priority `[data-testid=priority-picker]` / `priority-display`, severity `[data-testid=severity-picker]` / `severity-display`.
  - guide questions (`guideline`), short description `[data-testid=short-description-editor]`, long description `[data-testid=description-long]`.
  - Origin/Source/IdTotem/CadId rows (`prop-origin`, `prop-source`, `prop-totem-id`, `prop-cad-id`, each with a `-value`). These are **off for Nati**.
  - SLA (`involvedVehicles.sla`), Nati required times `app-event-required-times` (RequiredStart/RequiredEnd).
  - `[data-testid=prop-source-type]` / `prop-source-type-value`, Status (NotificationStatus), Notification SAP number (`notificationNumber`, "Notification SAP number / מזהה SAP"), "reported to police" label.
- Location (`app-event-location-v2`), Blockage (role type 0/1 + `blockageField`), Emergency (`emergencyField`), Involved vehicles (`involvedVehiclesSubTub`). All belong to the other agent.
- **Procedures** accordion, `EVENTS.PROCEDURES.PAGE_TITLE` "Procedures / סדרי פעולות". Gated by `isTabEnabled('Procedures','create')` (Nati true). See §4.1.
- Bookmark badges `bookmark-event-label` / `bookmark-time-badge` are not shown for Nati.

### 4.1 Procedures (`event-details-procedure/*`)
GET `events/{id}/procedures` (R). Step accordion `.step-accordion` / `.step-header` (chevron `pi pi-chevron-up/down`). Result radios `input[type=radio][name="selectedOptionId_{i}"]`, comment `textarea` (placeholder `EVENTS.PROCEDURES.COMMENT_PLACEHOLDER`), `button.btn-next` (Next / הבא), `button.btn-back` (Back / חזור). All are disabled unless editMode. Step results are written with the event save (`setProcedureSteps`; the BFF PUTs C-Insight `/procedures/procedure/updateStep`, inferred) **W**. The "Pending replacement" banner (`pi pi-info-circle`) appears when the type change requires a procedure reset. Its he text is untranslated (English).

## 5. History (`event-details-history/*`)
GET `events/{id}/history`, which goes to C-Insight `/history/byEntityId/{GUID}`. R. `p-table` columns: RecordTime (Record time / זמן קליטה), ActionType (Action type / סוג פעולה), Reason (Action details / פרטי פעולה), ActorType (Actor type / יוזם), ActorName (Actor name / יוזם הפעולה), all with `p-sortIcon`. **Hidden for Nati** (`History.edit:false`).

## 6. Related (Parent/Child) tab (`event-details-related/*`)
- Loads the parent and children with GET `events/{id}` per id. Table `p-table`: Id (Event ID), State (`EVENTS.STATES.{n}`), Owner, Occurrence time, Severity, Priority (colored `.iconbox`). Each row has a delete-child button `button.p-button-danger[icon=pi pi-times]` (edit only), which updates the form `EventsToEventsChild`. That is a W on Save.
- Buttons (only when there is no parent and editMode is on):
  - "Add child events / הוסף אירוע בן" → related-search.
  - "Create child event / צור אירוע בן" → opens the Duplicate dialog with isAddChild.
  - "Link to parent event / קשר לאירוע אב" (when the event has no children) → add-parent.

## 7. Search dialogs: events-add-parent / events-related-search
Both are bottom `p-sidebar`s (95vh), header `EVENTS.SEARCH` "Search events / חפש אירועים". Both use `events-picker-table` (GET `events/parentChild?parentChild=p|c`) plus a criteria panel.
| | add-parent (`events-add-parent/*`) | related-search (`events-related-search/*`) |
|---|---|---|
| Trigger | `searchEventsParent`, `searchEventsParentByRepeatCall` | `searchEvents` |
| Criteria text | "Cannot be a child event / לא יכול להיות בן", "State must not be closed / הסטטוס לא יכול להיות סגור" | "State must be NEW or UNHANDLED", "Can not be PARENT", "Can not be CHILD" |
| Selection | single, excludes in-progress events | multiple (`emitHandleEvents`: the picker handles or unhandles the chosen events, **W**, events-picker-table.ts:93-123) |
| Apply button | "Link to parent / קשר לאב" (`SYSTEM.BUTTONS.SAVE_PARENT_EVENT`) | "Save" from the context menu, otherwise "Add objects / הוסף אובייקטים לאירוע" |
| Apply effect | from Details: emit `parentEventSelected` (saved later). From the table or a repeat call: `eventWizardService.edit` + `toSave()` → **PUT events/{id}** (SAP) | from Details: emit `childEventsSelected`. From the context menu: `toSaveParent` → **PUT events/parent/{id}** (handles, then updates) |
| R/W | **W/SAP** | **W/SAP** |
No ids or data-testid on these buttons. Use the label text or `.p-sidebar-bottom`.

## 8. Cameras tab (`event-details-cameras/*`)
GET `events/{id}/cameras` (R). Proximity is computed client-side.
- `p-accordionTab` "Cameras / מצלמות".
- "Add camera / הוסף מצלמה" (img `assets/icons/figma/Plus.png`), edit only. Opens `CamerasActions.searchCameras` (events-cameras-search, other agent). The camera list is saved with the event, **W**.
- Sort `[data-testid=event-cameras-button-sort]` (`pi pi-sort-alt`) → options `[data-testid="event-cameras-option-sort-proximity|type"]` (Proximity / מרחק, Type / סוג).
- "Open all / פתח הכל" (`assets/icons/figma/add-to-grid.svg`) opens a video workspace.
- Per-camera icons: `.icon-grid` (`add to grid.png`) opens it in the grid, `.icon-location` (`map icon.png`) locates it on the map. Other images: `camera-icon.png`, `Frame.png`. Proximity text is "{n} m" or N/A.
- Empty state: "There are no cameras related to this event / אין מצלמות הקשורות לאירוע זה".

## 9. Root-hosted dialogs (`root-layout.component.html:27-41`)
| Component | Trigger | UI | API | Status |
|---|---|---|---|---|
| event-close (`event-close/*`) | `EventsActions.closeEvent` | p-dialog "Close event / אירוע סגור". Type dropdown (Just close / פשוט תסגור, False alarm / אזעקת שווא). Reasons dropdown (GET events/info/closing-reasons or false-alarm-reasons). Send / שלח. Then the confirm "Are you sure…?" | PUT events/{id}/close or close-false-alarm (**W**, WS eventClose) | **No emitter in the app** (Details `toDelete` is only referenced from commented-out HTML), so it is unreachable in 3.1.1 (inferred) |
| event-assign-form | `EventsActions.assignEvent` | p-dialog "Assignment user to event / הקצאת משתמש לאירוע", `app-user-picker`, Close/Save | PUT events/{id}/assign/{uid} **W** | No emitter, unreachable (inferred). The `unassignEvent` listener in events.service.ts:150 is also never triggered |
| event-to-pdf | `[visible]=preview` in the table/details | p-dialog "Preview" with a printable table. Download is commented out | none (client-only). The real export would be GET events/{id}/export/pdf (no trigger) | Table never sets preview=true. Details `toExport` is not wired, so it is unreachable (inferred) |
| event-incoming-notifi | global `eventExternalNotification` (another client) | `p-toast[key=eventAdded][data-testid=incoming-event-toast]` "A new event has been added to the system / אירוע חדש נוסף למערכת", Type/SubType/SubSubType/Severity/Priority, `[data-testid=btn-view-event]` "View event / צפה באירוע", which opens Details (GET events/{id}) | R | `messageService.add` is called **without key `eventAdded`**, so the toast may never render (bug candidate, inferred) |
| event-report-form | `openReportForm` | sidebar "Create/Edit report", textarea `Content`, Close/Save. Save emits `onReport` | none | No emitter and no `onReport` listener: dead (inferred) |
| event-sidebar-form | `openSidebarForm` | generic sidebar `Content` + Save. Emits `sidebarOptions.emitTo` | none | The only emitter is commented out (event-description-long.ts:74): dead (inferred) |
| events-filters (`events-filters/*`) + events-filters-controls | `EventsActions.openFilters` | p-dialog "EVENTS.DETAILS.HEADINGS.EVENTS_FILTERS" with dynamic controls (event types, severity, priority, condition, multi-select, date, tree-select), OK / Reset | GET events/info/filters, GET filters/configuration/{x} (**no BFF route**) | No emitter, unreachable legacy filter dialog (inferred). The live filters are §2.4 |

---
## 10. Permissions & feature flags summary (Nati values)
| Check | Where | Nati |
|---|---|---|
| Events/LoadModule + Events/View | table `hasAccess` (events-table.ts:706) | role-dependent |
| Events/Handle | Details Handle button (html:310) | role |
| Events/Update | Details Edit button (html:386) | role |
| Events/UpdateField | Details Save button (html:424); `canBeUpdated` passed to `wizard.edit` | role |
| Events/Close | wraps only commented-out buttons | none |
| Object/Access | would add an Objects tab, but there is no Objects entry in EDIT_TABS | no effect |
| Reminder/View, Reminder/Add | properties reminder accordion | role |
| User RoleType 0/1 | blockage section | role |
| `features.isCompactModeAvailable` | compact toggle | true |
| `features.NotificationStatus` | header SAP-status picker; Edit button needs `notifStatus` | true |
| `features.status` | status chip (only when NotificationStatus is off) | true (not shown) |
| `features.EventRequestType` | save goes to the with-detection SAP endpoint | "with-detection" |
| `features.guideline/shortDescription/subSubType/notificationNumber/trafficField/emergencyField/blockageField/involvedVehiclesSubTub/involvedVehicles.sla` | properties | all true |
| `features.Source/IdTotem/CadId/Origin` | properties rows + columns | false |
| projectName==='Nati' | context menu child/parent/repeat-call items (and hides Watch video); comment field; required times; Description column uses NotificationDescription | true |
| `tabs.*.edit` | detail tabs | all true except History=false |
| `newDetectionsTab` | new detections component | true |
| `duplicateEventBehavior` | duplicate dialog options | 5 items |
| env `useEventsWS` | live table updates | true on staging/prod |

## 11. Stable selectors (Playwright cheat-sheet)
- Table: `#context-wrap.new-table`, `.events-header`, `[data-testid=btn-apply-filters]`, `[data-testid=btn-toggle-filter-bar]`, `input.search-input`, `img.archive-icon`, `.events-date-filter`, `.icon-holder .pi-filter` (columns), `.view-toggle-btn` (×2), `[data-testid^=event-row-]`, `td.col-{Key}`, `.p-treetable-toggler`, `.compact-sort-option`, `.events-page-amount`, `.p-paginator`.
- Filters: `[data-testid=visible-filters-row]`, `filter-toggle-{field}`, `filter-count-{field}`, `filter-popup-{field}`, `filter-toggle-more`, `more-filters-panel`, `more-filters-checkbox-{field}`, `more-filters-reset-btn`, `filter-search-input`, `filter-date-period-dropdown`, `filter-date-range-calendar`, `filter-checkbox-{value}`, `filter-checkbox-group-{g}`, `filter-condition-dropdown`, `filter-value-input`, `filter-value-calendar`, `filter-remove-rule-{i}`, `filter-boolean-dropdown`, `filter-reset-btn`, `filter-apply-btn`.
- Views: `template-selector-dropdown`, `template-selector-active-name`, `template-selector-option-{id}`, `template-selector-empty`.
- Context menu: `[data-automationid=context-menu-*]` (inferred rendering of `automationId`).
- Details: `.p-sidebar.event-details-modal.view|.edit`, `p-button.duplicate-event`, `.duplicate-event-menu`, `.event-tabview .p-tabview-nav li`, `[data-testid=btn-handle-event]`, `btn-unhandle-event`, `btn-save-event`, `.buttons-blocker.on`, `b.text-danger` (closed).
- Duplicate dialog: `#linkAsChild`, `#behavior_properties|location|customer|media|responders`, `.btn-cancel`, `.btn-add`.
- Properties: `event-type-picker`, `priority-picker`, `priority-display`, `severity-picker`, `severity-display`, `short-description-editor`, `description-long`, `prop-source-type(-value)`.
- Cameras: `event-cameras-button-sort`, `event-cameras-option-sort-{proximity|type}`, `.icon-grid`, `.icon-location`.
- Incoming: `incoming-event-toast`, `btn-view-event`. Root PBX conflict modal: `incoming-call-conflict-modal`, `btn-incoming-call-later`, `btn-incoming-call-open-new`.

## 12. QA observations / bug candidates (all inferred from code)
1. The Close, Assign, Unassign, Export-PDF, Report-form, Sidebar-form and legacy Filters dialogs have **no UI trigger** in 3.1.1. The BFF endpoints exist but cannot be reached from the UI.
2. The Details footer "Close" button only exits edit mode or closes the panel (with an optional unhandle). It does not close the event, and its label is misleading.
3. Handle in the context menu has no Events/Handle permission check; the Details button does. Unhandle has no permission check anywhere.
4. The `pi-filter` icon opens column visibility, and the separate mask icon toggles filters. Hiding the filter bar silently drops the applied filters.
5. `LastModificationTime` and `NextSla` use `dd/MM/YY` (week-year). `ReminderTime` is shown in UTC.
6. The incoming-event toast uses `key="eventAdded"` but the add call has no key.
7. GET `filters/configuration/{x}` has no BFF route.
8. The Comment column tooltip renders unescaped HTML.
9. The History tab is disabled for Nati. Procedures are reachable only inside Properties.
10. The he string for "Pending replacement" is untranslated. `EVENTS.FORM.EVENT_STATUS_REQUIRED_TITLE` has Hebrew text in its en entry.
11. `exportEvent` puts the access token in the URL query string (security note).

---
# PART C: Event create/edit wizard, SAP save flow, customer, vehicles, logs, detections, media, dispatch

# K1 Classic WC (release-3.1.1), Nati / "Shahar Platform": event create/edit wizard and dispatch

Scope: the create wizard (`events-create`), the form factory, `event-wizard.service`, the Properties-tab controls, location, blockage, customer, involved vehicles, detections, media/files/images, event log, objects, cameras, map pane, and dispatch (responders).
The events table, filters, event-details header, close/assign/handle, related, history and PDF are covered by the other agent.

Conventions:
- Paths are relative to `WC/app/modules`. "ev/" stands for `events/`, so `ev/components/x` means `events/components/x`.
- BFF routes come from `bff/app/apidocs/swagger.json` (swagger-tools router: `x-swagger-router-controller.operationId`). Only a few routes are hard-coded in `bff/app/routes/index.js`, and those are marked "index.js".
- **W** = WRITE call, **R** = READ call.
- "(inferred)" marks a conclusion the code does not state outright.

---

## (a) Wizard structure

### a.1 Shell: `ev/components/events-create/events-create.component.{html,ts}`
- Opens as a PrimeNG `p-sidebar` (`class="event-create-modal"`, width 95vw, modal, `dismissible=true`, html:1-12).
- Left side: header `EVENTS.DETAILS.HEADINGS.CREATE_EVENT` (en "Create event", he "אירוע חדש") plus the **NotifStatus picker** (html:25-29, only if feature `NotificationStatus`). Below it is `p-tabView styleClass="event-tabview"`.
- Right side: an ArcGIS map (`app-arcgis-map uniqid="create-event"`, tools `['event']`), html:145-153.
- Footer buttons:
  - `data-testid="btn-close-event"`: `SYSTEM.BUTTONS.CLOSE`, en "Close", he "סגור". Calls `toCancel()`.
  - `data-testid="btn-save-event"`: `SYSTEM.BUTTONS.SAVE`, en "Save", he "שמור". Calls `toSave()`. It is disabled while `saving`.
- Closing (button, mask click or Esc) calls `toCancel()`. It clears the form, the pending dispatch units and the cameras. **No unsaved-changes confirmation is shown.** `formHasChanges` is computed but never used (inferred).
- The wizard opens from these communicator actions (ts:124-270):
  - `EventsActions.createEvent`: plain create, child create, or duplicate (`tabsToDuplicate` / `duplicateEventBehavior`).
  - `createEventFromLocation`
  - `createEventFromCamera`
  - `createBookmark`: sets `SourceType=3` and OccurrenceTime = the bookmark time. It also reads a localStorage key `pending_bookmark_*`.
  - `CrossEventActions.onCreateEventFromLocation`: a map feature with GIS attributes.
- Map attributes pre-fill these fields (ts:533-688): `Equipment` (PM_EQUNR), `Ezor` (PM_SWERK), `Merhav` (PM_INGRP), `FunctionalLocationDescription` (FL_NAME/PM_TPLNR), `RoadNumber` (ROADNUM), Start/End KM (centre KM point), `FromX/FromY/ToX/ToY`, `GeoName`, `StreetAddressObj`.
- **Authority == 10** (a Nati road) enables dispatching (`toggleEnableDispatchingUnit`). Any other authority removes the pending units and shows the toast `EVENTS.FORM.PENDING_UNITS_REMOVED_TITLE/_MESSAGE` (en "Pending units removed" / "Pending dispatch units have been removed due to location change"; he "יחידות ממתינות הוסרו" / "יחידות הקצאה ממתינות הוסרו עקב שינוי מיקום").

### a.2 Tabs (`ev/services/event-tabs/event-tabs.service.ts`) and Nati config `tabs`
The tab label key is `EVENTS.TABS.<LABEL upper-cased>` (via the `i18ns` pipe).

| Config key | Tab id | Label en / he | Icon | Nati create | Nati edit |
|---|---|---|---|---|---|
| Properties | properties | Properties / פרטי אירוע | `pi pi-fw pi-info-circle` | **yes** | **yes** |
| Customer | customer | Customer / פונה | `pi pi-fw pi-user` | **yes** | **yes** |
| EventLog | reports | Event log / יומן | `pi pi-fw pi-calendar` | **yes** | **yes** |
| ParentChild | related | Parent/Childs / אב ובן | create `pi-link`, edit `pi-sitemap` | no (create:false) | **yes** |
| FirstResponder | responders | Responder / הקצאה | `assets/icons/figma/responder.svg` | **yes** | **yes** |
| History | history | History / הסטוריה | `pi-history` / `pi-clock` | no | **no** (edit:false) |
| Detection | detections | Detections / איתורים | `pi pi-fw pi-share-alt` | **no**: not in CREATE_TABS although create:true | **yes** |
| Media | media | Media / מדיה | `pi pi-fw pi-images` | **yes** | **yes** |
| Cameras | cameras | Cameras / מצלמות | `pi pi-fw pi-video` | **no**: not in CREATE_TABS | **yes** |
| Procedures | procedure | Procedures / סדר פעולות | n/a | not a tab. It is an **accordion inside Properties**, gated by `isTabEnabled('Procedures','create')` (properties ts:148) | not a tab: no EDIT_TABS entry, so the filter drops it |
| Objects | objects | Objects / אובייקטים | n/a | n/a | not shown: `hasObjectsAccess` is checked, but EDIT_TABS has no Objects entry |
| Files / Images | files / images | legacy | n/a | rendered in the create html only if present in tabs, which they never are | n/a |

**Nati create tab order:** Properties, Customer, Event log, Responder, Media.
**Nati edit tab order:** Properties, Customer, Event log, Parent/Childs, Responder, Detections, Media, Cameras.

A tab header turns pink (`text-pink-500`) when the save failed validation and EventType, SubType or SubSubType is invalid (`isInvalidStep`, ts:429-451).

### a.3 Form controls (`ev/services/event-form-factory/event-form-factory.service.ts`)
- `createNewEventForm()` (create, :56-108) = `eventFormControls()` minus `Provider, Reports, Procedures, EventObjectPersonPreviewComponent`, with some controls redefined.
- Group validators: `dateOrderValidator` (RequiredStart <= RequiredEnd) and `allOrNoneRequired('FLNotificationStartKM','FLNotificationEndKM')`.

Required controls and the flags that gate them (Nati values shown):

| Control | Validator | Gate (Nati value) | Missing-field label key → en / he (`ev/domain/utils/invalid-required-fields.ts`) |
|---|---|---|---|
| EventType | required | always | EVENTS.FIELDS.EVENTTYPE → Event type / סיווג |
| EventSubType | required | always | EVENTS.FIELDS.EVENTSUBTYPE → Event Sub Type / סיווג משני |
| EventSubSubType | required | `subSubType` (true) | EVENTS.FIELDS.EVENTSUBSUBTYPE → Event subtype / סיווג 3 |
| Severity | required | always | EVENTS.FIELDS.SEVERITY → Severity / חומרה |
| Priority | required | always | EVENTS.FIELDS.PRIORITY → Priority / תיעדוף |
| Traffic | required | `trafficField` (true) | EVENTS.FIELDS.TRAFFIC → Traffic disruption / רמת הפרעה לתנועה |
| Merhav | required | `merhav` (true) | EVENTS.FIELDS.MERHAV → Region / מרחב |
| CustomerDirectionLong | required | `CustomerDirectionLong` (true) | EVENTS.FIELDS.CUSTOMER_LOCATION.DIRECTION → Directions / כיוון |
| Location.Type / Location.Coordinates | required, min(-180), noEmptyElements | always | EVENTS.FIELDS.LOCATION → Location / מיקום |
| FLNotificationStartKM / EndKM | all-or-none | always | START_KM / END_KM → Start KM / ק"מ התחלתי, End KM / ק"מ סופי |
| RequiredStart / RequiredEnd | dateOrder | always | error `EVENTS.ERRORS.START_AFTER_END` → "Required Start time must be before Required End time" / "תאריך התחלה חייב להיות לפני תאריך סיום" |
| NotifStatus | checked in component code (create ts:793-799), not a validator | `NotificationStatus` (true) | toast `EVENTS.FORM.EVENT_STATUS_REQUIRED_TITLE/_MESSAGE` → **en file holds Hebrew**: "סטטוס אירוע נדרש" / "אנא בחר סטטוס אירוע" |
| BlockageType | required, set dynamically when the blockage section is visible | event type has AdditionalField `Blockage`, user role 0/1, and `blockageField` (true) | "Blockage Type Required" / "חובה להגדיר סוג" |
| InvolvedVehicles[].PlateNumber / VehiclesClass | required (sub-form) | `involvedVehiclesSubTub` (true) | n/a |

The remaining controls are optional. Examples: CustomerName, CustomerPhoneNumber, CustomerComments, IsReturned (default true), PersonCode, ServiceTypeCode/UnitCode, Description, NotificationDescription, Notes, Comment, GuideQuestions, StreetAddressObj{Address, Jurisdiction, PlaceInfo, AreaType, SiteType}, Equipment, GeoName (disabled), Ezor, RoadNumber, FunctionalLocationDescription, LifeDanger, ShualNumber, BlockageOrderId, EventReminder, EventLogs, dispatchUnits, IsSeverityOverridden, ManualSeverity, SeverityRawScore, IsTrafficOverridden, Images, Files, FilesToDelete, Cameras, Objects, EventsToEventsParent, EventsToEventsChild, SourceType, ShouldResetProcedures.

### a.4 Properties tab (`ev/components/event-details-properties/*`), field by field
Html line numbers below are for event-details-properties.component.html.

| UI element (html line) | Control | Label key → en / he | Required | Gate |
|---|---|---|---|---|
| Comment textarea (`app-event-comment`, 6-14) | Comment | placeholder EVENTS.COMMENT.ADD_COMMENT → "Add comment here..." / "הוסף הערה כאן..."; at the limit: EVENTS.COMMENT.LIMIT_REACHED → "Comment limit reached" / "הגעת למגבלת התווים של ההערה" | no. Max length = `commentMaxLength` (1000) | projectName === 'Nati' |
| Accordion "Reminder" (18-49) | EventReminder | header SET_REMINDER "Set Reminder" / "הגדר מתזכורת"; once set, REMINDER_SET "Reminder Set" / "תזכורת הוגדרה" | date and time required and must be in the future; message max 500 | permission Reminder:Add (create) / Reminder:View (edit) |
| Accordion "Properties" (51-380) | n/a | EVENTS.FIELDS.PROPERTIES → Properties / פרטים | n/a | always |
| Type picker `app-event-type-search-picker` `data-testid="event-type-picker"` (88-93) | EventType, EventSubType, EventSubSubType | EVENTS.FIELDS.TYPE → Type / סיווג | yes | always |
| Traffic radio group `app-event-traffic-picker` (100-117) | Traffic (+ IsTrafficOverridden) | EVENTS.FIELDS.TRAFFIC → Traffic disruption / רמת הפרעה לתנועה | yes | `trafficField` |
| Priority `app-event-priority-picker` `data-testid="priority-picker"` (128) | Priority | EVENTS.FIELDS.PRIORITY → Priority / תיעדוף | yes | always. View mode shows `data-testid="priority-display"` |
| Severity `app-event-severity-picker` `data-testid="severity-picker"` (160) | Severity, ManualSeverity, IsSeverityOverridden | EVENTS.FIELDS.SEVERITY → Severity / חומרה | yes | always. View mode shows `data-testid="severity-display"`. Value is auto-computed (see b.3) |
| Guide questions (186-203) | GuideQuestions | EVENTS.FIELDS.GUIDE_QUESTIONS → Guiding Questions / שאלות מנחות | no | `guideline` |
| Short description `data-testid="short-description-editor"` → input `short-description-input` (204) | NotificationDescription | EVENTS.FIELDS.SHORT_DESCRIPTION → Short description / תיאור קצר | no | `shortDescription` |
| Description `data-testid="description-long"` → textarea `description-textarea` (211) | Description | EVENTS.FIELDS.DESCRIPTION → Description / תיאור; placeholder DESCRIPTION_LONG_PLACEHOLDER "Type to add a description..." / "הקלד להוספת תיאור..." | no | always |
| Notes textarea (231-240) | Notes. Sent only if non-empty, prefixed with user and timestamp (wizard :682-690) | placeholder EVENTS.FIELDS.DESCRIPTION_PLACEHOLDER "Enter the event description here" / "הזן כאן את תיאור האירוע" | no | edit/create |
| SLA (read-only) (303-316) | n/a | EVENTS.FIELDS.SLA → SLA | n/a | `involvedVehicles.sla` |
| Required times `app-event-required-times` (320) | RequiredStart (`inputId="requiredStart"`), RequiredEnd (`inputId="requiredEnd"`) | EVENTS.FIELDS.REQUIREDSTART "Required Start" / "זמן תקן התחלת אירוע"; REQUIREDEND "Required End" / "זמן תקן סיום אירוע" | dateOrder | Nati |
| Source type (read-only) `data-testid="prop-source-type"` / `prop-source-type-value` | n/a | EVENTS.FIELDS.SOURCETYPE → Source Type / מקור אירוע | n/a | always |
| Status (read-only) | n/a | EVENTS.FIELDS.STATUS → Status / סטטוס אירוע | n/a | `NotificationStatus` |
| SAP notification number (read-only) | n/a | EVENTS.FIELDS.NOTIFICATION_NUMBER → Notification SAP number / מזהה SAP | n/a | `notificationNumber` |
| "Reported to Police" badge | n/a | EVENTS.FIELDS.REPORTED_TO_POLICE → Reported to Police / דווח למשטרה | n/a | event-log codes |
| Accordion "Location" (383-393) → `app-event-location-v2` | see a.5 | EVENTS.FIELDS.DIVIDER → Location / מיקום | n/a | always; auto-opened in create |
| Accordion "Blockage" (394-408) | BlockageType (`id="blockage-type"`), BlockageOrderId (`id="blockage-order-id"`) | EVENTS.FIELDS.BLOCKAGE.TITLE "Blockage Type" / "סוג חסימה"; ORDER_ID "Order ID" / "מס הזמנה" | type is required | event type AdditionalFields has `Blockage`, user RoleType 0/1, and `blockageField` |
| Accordion "Emergency Details" (411-423) | LifeDanger (`p-inputSwitch id="lifeDanger"`, ariaLabel = LIFE_DANGER), ShualNumber (read-only) | EMERGENCY_DETAILS "Emergency Details" / "פרטי חירום"; LIFE_DANGER "Life-Threatning" (typo in source) / "סכנת חיים"; SHUAL_ID "Shual ID" / "מזהה שועל" | no | event type AdditionalFields has `Emergency`, and `emergencyField`. If hidden, LifeDanger and ShualNumber are **not sent** |
| Accordion "Involved Cars" (426-448) | InvolvedVehicles (FormArray) | INVOLVED_VEHICLES.TITLE "Involved Cars" / "רכבים מעורבים" | plate and type required | `involvedVehiclesSubTub` |
| Accordion "Procedures" (451-461) | EventsToProcedures | EVENTS.PROCEDURES.PAGE_TITLE "Procedures" / "סדרי פעולות" | n/a | isTabEnabled('Procedures','create') |
| Hidden (`display:none`) Origin / Source / IdTotem / CadId rows | n/a | n/a | n/a | flags false on Nati |

NotifStatus picker options (`controls/event-notifstatus-picker` ts:44-98). Keys are `EVENTS.FIELDS.NOTIFICATION_STATUS.*`; placeholder "Notification status" / "סטטוס אירוע".

| Key | en / he |
|---|---|
| OPENED | Opened / בתהליך פתיחה |
| WAITINGFOR | Waiting for / ממתין לטיפול מלנ"ת |
| INPROC | In proc / אירוע בטיפול |
| ONWATCH | On watch / אירוע במעקב |
| ONDETAILS | On details / השלמת פרטים |
| ASSIGNEDTO | Assigned to / ממתין לטיפול בקר שירות |
| OVERDUE | Overdue / בחריגה |
| CLOSED | Closed / אירוע נסגר |

When invalid, the picker gets the class `status-invalid`.

### a.5 Location accordion (`ev/components/event-location-v2`, html 1-305, edit/create part)

| Element | Control / selector | Label → en / he | Gate |
|---|---|---|---|
| Geo-type dropdown (point/polygon/polyline/site/zone…) + entity dropdown + OK | `controls/event-location-picker` html:16-70 | "Location details" / "פרטי מיקום"; SYSTEM.BUTTONS.OK | always |
| Longitude / Latitude number inputs | `id="lng"`, `id="lat"` → Location.Coordinates (`required`) | GEO.LONGITUDE "Longitude" / "קו אורך"; GEO.LATITUDE "Latitude" / "קו רוחב"; error "Location is required" / "מיקום נדרש" | point type |
| Polygon coordinates textarea | `id="polygon-field"` | GEO.COORDINATES "Coordinates" / "קואורדינטות" | non-point type |
| FL name, road number (in the picker) | `id="flname"` → FunctionalLocationDescription, `id="roadnum"` → RoadNumber | FLNAME "FL Name" / "שם FL"; ROAD_NUMBER "Road number" / "מספר כביש" | `FLNotificationFLName`, `FLNotificationRoadnumber` |
| Directions N/S/W/E and U/D/UD (`app-event-directions-picker`, `data-testid="event-directions-picker"`, `id="directions"`, attribute `AutomationId="NSWE"` / `"UDUD"`) | CustomerDirectionLat (type 0), CustomerDirectionLong (type 1, **required**) | DIRECTION_NSWE "Direction N/S/W/E" / "צפ/דר/מז/מע"; DIRECTION_UDUD "Direction U/D/UD" / "עולה/יורד/שני הכיוונים" | `CustomerDirectionLong` |
| Start/End KM | `formControlName="FLNotificationStartKM"`, `id="location-FLNotificationStartKM"`; `…EndKM`, `id="location-FLNotificationEndKM"` (type=number) | START_KM / END_KM | `CustomerDirectionLong` |
| Address / Site type / Jurisdiction / Place info (`controls/event-address-picker`) | `formControlName` Address (`id="location-address"`), SiteType (`id="sitetype"`), Jurisdiction (`id="location-jurisdiction"`), PlaceInfo (`id="location-placeinfo"`) | EVENTS.ADDRESS.* "Address" / "כתובת", "Site Type" / "סוג אתר", "Jurisdiction" / "שיפוט", "Place Info" / "מידע על מקום" | SiteType: `siteType`. The Jurisdiction/PlaceInfo block is behind `showAddress` (false), so hidden |
| Equipment | `id="equipment"` → Equipment | "Equipment" / "ציוד" | `equipment` |
| Geo name | `id="GeoName"` (disabled) | "Geo Name" / "שם גיאוגרפי" | `geoName` |
| Region (Merhav) | `p-dropdown data-testid="region-picker"` → Merhav (**required**) | "Region" / "מרחב" | `merhav` |
| Area (Ezor) | `id="area"` → Ezor | "Area" / "אזור" | `area` |
| Read-only RoadNumber, FL, Lng/Lat (`id="GEO.LONGITUDE"`, `id="GEO.LATITUDE"`), Start/End KM, Directions, Address, siteTypeName | ids as listed | n/a | flags as above |

On save, Ezor and Merhav are encoded to codes (`eventsService.encodeArea`). If the save fails, they are restored (create ts:821-905).

### a.6 Save / submit flow
**Create** (`events-create.toSave` ts:758-918 → `EventWizardService.toCreate` ts:901-1189):
1. Converts XY to lat/long, then calls `markAllAsTouched`.
2. If NotifStatus is empty, shows the status toast and stops. If the form is invalid, shows the toast `EVENTS.FORM.INVALID_TITLE` "Invalid form" / "טופס לא תקין" and `INVALID_MESSAGE_WITH_FIELDS` "To save, please fill in the following required fields: {{fields}}" / "לשמירה יש למלא את השדות הנדרשים הבאים: {{fields}}", then stops.
3. Child create: `setParentEvent({EventID: parent.Id, RelaionType:0,…})`.
4. `handleObjects()` creates or updates the customer person, then the involved vehicles. These are separate **W** calls (see b.4).
5. Encodes Ezor and Merhav, runs `parseDescription`, and clears PersonCode or ServiceTypeCode depending on whether `ServiceTypeCode==='path_user'`. If BlockageType is set, it posts an audit entry.
6. **`POST events`** as `multipart/form-data` built from `FormData`. Contents:
   - every non-null form value (objects are JSON-serialized)
   - `EventReminder` = `JSON.stringify([JSON.stringify(reminder)])`
   - `images` / `files` blobs from the Media tab
   - `InvolvedVehicles` mapped to SAP keys `VEH_ID_SHOB, VEH_ID_SAP, VEH_REG, VEH_TYPE, VEH_ENGINE, VEH_BRAND, VEH_MODEL, VEH_COLOR, VEH_NOTES, VEH_DELETION_FLAG('X'/' '), VEH_UPDATE_FLAG`
   - `coppiedData` when duplicating
   - `requestType=simple` **only** if `EventRequestType` = SIMPLE. Nati uses `"with-detection"`, so the field is not sent.
   - `dispatchUnits` is removed unless dispatch is enabled (Authority 10).
7. BFF: `POST /api/v1/events` (**index.js**:167-177, multer fields images/files ≤50, videos/audios ≤20) → `controllers/events.js:createEvent` → `ExternalApiService.createEvent` → C-Insight `POST {CINSIGHT}/events/event-with-detection-file?SapEventOnly=false&SapDetectionOnly=true` (`CInsightApi.js:761-795`) when `requestType` is "with-detection" (the BFF default).
   - This attaches the **SapNati detection (100101), Action "C", NotificationType "M4"** (`bff/app/models/event/create-event-helper.js:86-107,384-387`).
   - **This is the trigger for sending to SAP.** C-Insight's SapNati plugin sends the MAINTAIN to SAP, outside these repos. See `scratchpad/sap_code.md`.
8. Success toasts:
   - `EVENTS.FORM.SUCCESS_BY_CREATE` "Success" / "Event was created successfully" ("הצלחה" / "האירוע נוצר בהצלחה")
   - for a duplicate or child, also `EVENTS.DUPLICATE_EVENT_DIALOG.TOAST.SUCCESS.*` (key `containerOnly`)
   - file warnings `EVENTS.FORM.FILE_UPLOAD_WARNING` "File '{{fileName}}' failed to upload to storage"
9. LifeDanger audit (POST audittrail). Bookmark audit (EntityName 'Bookmark').
10. On failure: `ERROR_BY_CREATE` "Oops" / "Error by create event" ("אופס" / "שגיאה ביצירת אירוע"), and pending units are cleared.
11. **Pending dispatch:** after `success`, the client waits for the `updateEvent` WS message for the new EventID. It then waits `setTimeout(timeoutForResponderCreateEvent)`, which is **10000 ms** in `assets/config/prod.json` and `dev1-nati.json`, and then calls `dispatchService.dispatchUnit(pendingUnits, {Id, Location}, isReplace)` → **POST dispatch** (wizard ts:1063-1080, 1192-1240).
12. No HTTP timeout is set in ApiService.

**Edit** (`EventWizardService.toSave` ts:592-865; invoked from event-details):
- If a procedure reset is pending, a confirm dialog appears first: `EVENTS.PROCEDURES.CONFIRM_RESET_HEADER/CONFIRM_RESET` "Warning" / "Are you sure you want to reset this procedure?" ("אזהרה" / "האם אתה בטוח שברצונך לאפס נוהל זה?"), accept `SYSTEM.BUTTONS.CONFIRM_SAVE`. Accepting sets `ShouldResetProcedures=true`.
- Request: **`PUT events/{id}`** with FormData (same assembly, plus `ReopenEvent=true` when it matches `reopenEventsStatusTriplets`; Nati = all) → **index.js**:185-196 → `events.updateEvent` → C-Insight `PUT …/events/event-with-detection-file` with the SapNati detection, **Action "U"** (`update-event-helper.js:82-108`).
- Toasts: `SUCCESS_EDIT` "Event was edited successfully" / "האירוע נערך בהצלחה"; `ERROR_EDIT` "Error by edit event" / "שגיאה בעריכת האירוע".
- Parent link only: **`PUT events/parent/{id}`** (JSON) → index.js:179-183 → `events.updateEventParent`.

---

## (b) Components, controls, endpoints

### b.1 Wizard and properties controls
| Component (path) | Purpose | Calls → BFF (controller.op) | R/W |
|---|---|---|---|
| `ev/components/events-create` | create shell (a.1, a.6) | POST events (index.js → events.createEvent); `decodeArea`/`encodeArea` | W |
| `ev/services/event-wizard.service.ts` | owns `eventForm`, create/edit/parent save, customer create/update, guidelines | POST events; PUT events/{id}; PUT events/parent/{id}; POST audittrail (audit.createAuditTrail; swagger path `/auditTrail`, the client sends lowercase `audittrail`, and index.js only defines **GET** audittrail, so the POST matches only if routing is case-insensitive, inferred) | W |
| `ev/services/event-form-factory` | builds the form (a.3) | n/a | n/a |
| `ev/components/event-type-search-picker` (`.event-type-search-picker`, `input.search-input`, items `.selectable-item`, invalid class `.invalid`) | 3-level type tree with search. Selecting an item sets EventType, SubType, SubSubType (sub-sub falls back to subType). It emits `onSelectEventSubSubType` (loads guidelines) and sets the default Traffic to `DefaultTrafficDisruptionLevel` or 3 | type list from reference data: GET events/info/event-types-with-subtypes (events.getEventTypesWithSubTypes); guidelines GET events/guidelines/{type} (events.getEventGuidelinesByType) | R |
| `controls/event-type-picker`, `event-subtype-picker` | legacy dropdowns (placeholders `EVENTS.FORM.CONTROLS.EVENT_TYPE/SUBTYPE.*`); not used by the Properties tab | GET events/info/event-types, event-sub-types/{id} | R |
| `controls/event-traffic-picker` (`.traffic-radio-group`, `.traffic-radio-option`, `input[type=radio]`) | radio group of traffic-disruption levels; a user click sets IsTrafficOverridden | GET events/info/traffic-disruption (events.getTrafficDisruptionList) | R |
| `controls/event-severity-picker` (`data-testid="severity-picker-wrapper"`, classes `.overridden`/`.not-overridden`) | severity dropdown. Shows the auto-score "(raw)". A manual pick sets IsSeverityOverridden and ManualSeverity. The reset button `pi pi-refresh` (tooltip hard-coded "Reset to calculated severity") reverts to the computed value | GET events/info/severity (events.getSeverityList); compute: `EventSeverityService` on Traffic/Road/KM change → **POST events/severity/compute** (events.computeSeverity) | R (compute is a POST but read-only, inferred) |
| `controls/event-priority-picker` (`data-testid="priority-picker-dropdown"` in object mode) | priority dropdown with icon and colour | GET events/info/priority (events.getPriorityList) | R |
| `controls/event-notifstatus-picker` (`.status-dropdown`, `.status-invalid`) | NotifStatus (a.4) | n/a | n/a |
| `controls/event-comment` (`data-testid="event-comment-textarea"`, `.edit-icon` pi-pencil) | Comment, max `commentMaxLength`=1000 | n/a (sent with the event) | n/a |
| `controls/event-description-long-v2` (+ `event-long-description-editor-v2`) | Description textarea. "Add description" button `SYSTEM.BUTTONS.ADD_DESCRIPTION_EVENT` ("Add an event description" / "הוסף תיאור לאירוע") is hidden in Properties (`showDescriptionBtn=false`). In edit it emits `onLongDescription` → `eventService.addDescription` | n/a (event payload) | W (via event save) |
| `controls/event-descriptionshort-editor` | NotificationDescription input | n/a | n/a |
| `controls/event-required-times` | RequiredStart/End `p-calendar` (dd/mm/yy, 24h) with a `pi pi-pencil` hint | n/a | n/a |
| `controls/event-emergency-fields` | LifeDanger switch; `pi pi-exclamation-triangle` with tooltip EMERGENCY_INFO_TOOLTIP "Emergency Event Information" / "מידע חירום". Changes are audited (EntityName 'Emergency Event') | POST audittrail | W |
| `controls/event-reminder` + `reminder-form` + `reminder-display` | reminder date (`label for=reminderDate`), time (`reminderTime`, `pi pi-clock`), message (`id="reminderMessage"`, max 500). Buttons: Remove (`img remove-riminder-btn.svg`, `.remove-btn`), Edit, Cancel, Save/Update. Remove asks to confirm: REMOVE_DIALOG "Remove Reminder" / "הסר תזכורת"…"Delete" / "מחק" | saved in the event payload (`EventReminder`); read via GET events/{id}/reminder (events.getEventReminder) | W (via save) |
| `controls/event-services-picker` | ServiceTypeCode dropdown, placeholder `EVENTS.FIELDS.SERVICES_PLACEHOLDER` "Select Service" / "בחר גורם מקצועי" | GET events/info/services (events.getServiceList) | R |
| `controls/event-directions-picker` | direction dropdown (a.5) | GET events/info/directions (events.getDirectionList) | R |
| `controls/event-location-picker` | geo type, entities, coordinates, flname, roadnum | geo lookups: GET geo/location-types, geo/search… (geo.*, inferred from the geo service) | R |
| `controls/event-address-picker`, `event-customer-address-picker`, `event-simple-input`, `event-respondTo-editor` (Yes/No checkbox) | address / KM / direction sub-forms | n/a | n/a |
| `ev/components/event-location-v2` | location accordion (a.5). On FL change, create ts:336 → `dispatchService.getAuthorityByFL` → `eventsService.searchInLayerByFLName` (geonet layer search, POST geonet/layers/features/search, inferred) | R |
| `ev/components/event-blockage-section` | BlockageType dropdown `id="blockage-type"`, BlockageOrderId input `id="blockage-order-id"`. Changes are audited (EntityName 'Blockage', EntityId = order id or 'N/A'). Note: properties binds `getControl('Blockage')`, which does not exist; the component re-reads `BlockageOrderId` (ts:112) | GET events/info/blockage-types (events.getBlockageTypes); POST audittrail | R / W |
| `ev/components/event-map-pane/event-map-pane.base.ts` | shared kept-alive ArcGIS map. It is re-parented into the sidebar slot after `DebounceTimeForMapLocation` (prod 600 ms; default 400) | n/a | n/a |
| `ev/components/events-dynamic-fields/*` (`app-dynamic-condition-field`, `-multi-select-field`, `-treeselect-field`, `-tristate-checkbox-field`, `-datetime-picker-field`, `app-event-search-query-chip`) | generic field renderers wrapped by the filter and object-search controls. Not in the wizard form | n/a | n/a |
| `ev/services/event-detection-prefill` | `prepareForEdit`: maps `EventTrafficExtension` (SAP fields) to the form: SLA, road/KM/FL/Ezor/Merhav/Equipment, directions (U/D/B; hard-coded direction tables), site type, EventLogs, guidelines, customer, SAP status string (NotifStatus + SystemStatus + NotifInformationStatus). Used by event-details, duplication, the table, related, add-parent | GET events/info/event-types-with-subtypes | R |

### b.2 Customer tab (`ev/components/event-customer`). Active html is lines 1-240; 241+ is commented out.
| Element | Control / selector | en / he | Notes |
|---|---|---|---|
| Mr / Ms radios (`p-radioButton inputId=item.code`) | PersonCode | "Mr" / "מר", "Ms" / "גברת" | shown when ServiceTypeCode is empty or 'path_user' |
| Name | CustomerName (maxlength 40) | NAME "Customer" / "שם הפונה"; placeholder "Name" / "הקלד שם הפונה" | if both name and phone are set, save creates or updates a Person object |
| Professional services | `app-event-services-picker` → ServiceTypeCode | SERVICES "Professional Services" / "גופי שרות" | n/a |
| Phone | `input[type=tel] data-testid="customer-phone-input"` → CustomerPhoneNumber (maxlength 16, digits only; dashes stripped on save) | PHONE_NUMBER "Phone number" / "טלפון הפונה" | debounce 1500 ms → **GET objects/persons/{phone}/events** (events.getPersonEventHistory, R). Badge GENERAL.PHONE_FOUND "Phone found" / "מספר טלפון נמצא", or PHONE_NOT_FOUND / "מספר טלפון לא נמצא" |
| Return to caller | `p-inputSwitch id="IsReturned"` → IsReturned | IS_RETURNED "Return to caller?" / "חזרה לפונה" | n/a |
| Repeat call (edit only, not create) | button → emits `searchEventsParentByRepeatCall` | EVENTS.CONTEXTMENU.REPEAT_CALL "Repeat call" / "פניה חוזרת" | opens the parent search (other agent) |
| Comments | CustomerComments (maxlength 500) | COMMENTS "Comments" / "תיאור הפונה" | n/a |
| Customer events table | rows are buttons → `toEvent()` | CUSTOMER_EVENTS "Customer events" / "היסטוריית פונה"; columns Event ID / קוד אירוע, Parent ID, Occurence Time, Sub Type, Place Info, System Status | empty state: EVENTS.DETECTIONS.NO_RESULTS "No results" / "אין תוצאות" |

Customer save calls (wizard ts:1266-1316), all **W**:
- GET objects/lists/{PERSON}/getObjectsListsByTypeId (objects.getObjectsListsByTypeId)
- POST `objects/CreateEntityAndAddToList/person?listId=` (**index.js**:237-241 → objects.createPersonEntityAndAddToList)
- POST objects/person, a search (objects.getObjects)
- update: PUT objects/UpdateEntity/person (objects.updatePerson)

### b.3 Involved vehicles (`ev/components/event-involved-vehicles` + `controls/event-involved-vehicles-display`)
| Element | selector / formControlName | en / he |
|---|---|---|
| Add vehicle | `p-button` with `pi pi-plus` | DISPLAY.ADD_INVOLEVED_VEHICLE "Add Involved Vehicle" / "הוספת רכב מעורב" |
| Plate (**required**) | `data-testid="involved-vehicle-form-plate"`, `PlateNumber` | "Plate Number" / "לוחית רישוי" |
| Type (**required**) | `involved-vehicle-form-type`, `VehiclesClass` | "Vehicle Type" / "סוג רכב" |
| Engine | `involved-vehicle-form-engine`, `EngineType` | "Engine Type" / "סוג מנוע" |
| Brand (autocomplete) | `involved-vehicle-form-brand`, `Make` | "Brand" / "יצרן" |
| Model (autocomplete) | `involved-vehicle-form-model`, `Model` | "Model" / "דגם" |
| Colour | `involved-vehicle-form-colour`, `Color` | "Color" / "צבע" |
| Notes | `involved-vehicle-form-notes`, `AdditionalInfo` | "Notes" / "הערות" |
| Save / Cancel | `involved-vehicle-form-save` / `-cancel` | "שמירה" / "ביטול" |
| Display row fields | `involved-vehicle-plate/type/engine/brand/model/notes/colour-swatch`; row buttons `button.edit`, `button.delete` | n/a |

Calls:
- **R**: GET config/vehicle/classes, engine-types, brands, colors (config.*); GET objects/vehicles/{vendorId}/models (config.getVehicleModelsByVendorId).
- On create, **W**: POST `objects/CreateEntityAndAddToList/vehicle?listId=` (index.js:242-246); GET objects/vehicles/{id} (index.js → objects.getVehicleById); PUT objects/UpdateEntity/vehicle.
- `config/vehicle/vehicles-by-filter-expression` is not in swagger (dead helper `getVehicleBrandModels`).

### b.4 Event log tab (`ev/components/event-details-logs` + `manage-log-dialog` + `search-event-logs`)
- **List:** title `EVENTS.LOGS.TITLE` "Event log" / "יומן אירועים". Add button `button.add-btn` "+" (edit only). Cards are `app-event-details-log-item` (shows `YOMAN_CODE_DESC`, time, `YOMAN_DESC`, "Created by" / "נוצר ע"י").
- **Dialog** (`p-dialog`). Header is one of DIALOG_TITLE_CREATE "Create event log" / "פעילות חדשה", _UPDATE "Update event log" / "עדכון יומן", _wATCH "Watch event log" / "צפייה בפעילות". Fields:
  - report-type search: `search` control, placeholder "Search report type" / "חפש סוג דיווח"; `eventLogCode` **required**; "Required" / "שדה חובה"
  - `description` ("Description" / "תיאור")
  - `startDate`, `endDate`, `startTime` (`pi pi-clock`), `endTime`
  - buttons Cancel / ביטול, Delete / מחיקה (severity danger; enabled only if `YOMAN_ENABLE_UPDATE` and the event is in edit), Edit / ערוך, "Save and add new" / "שמור והוסף חדש", Save / שמור
  - delete confirm: "Are you sure you want to delete this log?" / "האם אתה בטוח שברצונך למחוק?"
- **Data flow:** entries are written into form control `EventLogs` with ACTION Create/Update/Delete. They are persisted with the event save (W via POST/PUT events; SAP "YOMAN" fields). Codes: GET event/codes (events.getEventLogCodes), R.
- `editableEventLogs` is false in prod config, but `editableFromConfig || true` bypasses it (manage-log-dialog html:143).

### b.5 Detections tab (edit only) (`ev/components/event-details-detections`)
- Accordion header `EVENTS.DETECTIONS.TITLE` "Detections" / "איתורים".
- `app-detections-tab-toolbar`:
  - `button.tab-button` (`.active`, `title`=label, badge `.tab-badge` = count). Labels are cut at 9 characters.
  - Beyond 4 tabs a "More" button (hard-coded English) opens `.overflow-menu` with `.overflow-item` buttons.
  - Tabs come from `assets/config/detection-tab.config.json` (loaded via `apiService.dump`):

| key | typeIds | label en / he |
|---|---|---|
| POI | 2, 210 | POI / חשוד |
| VOI | 1, 10, 11, 13, 15, 402, 18xx, 5514, 5515 | VOI / רכב חשוד |
| SAP | 100101 | SAP / סאפ |
| PBX | 100102 | PBX / מרכזית טלפון |
| C_SHARE | 10001-10004 | C-share / אזרחים מובייל |
| CAD | 10005, 10026, 10031 | CAD / קאד |
| C_REACT | 100041, 100042, 10025 | C-React |
| TLS | 100105 | TLS |
| C&C | 100106 | C&C |
| OTHER | all other type ids | Other / אחר |

  POI, VOI and OTHER have `playback:true`.
- Cards are `app-detection-card` (header badge, title fields, `app-detection-actions`). The "Additional information" toggle (`aria-expanded`) reads `EVENTS.DETECTIONS.ADDITIONAL_INFO` "Additional information" / "מידע נוסף". Clicking an image opens a preview `p-dialog`.
- `detection-actions` (needs permission Events:ViewDetection):
  - `div.btn-play` (`app-play-icon`), shown when `playbackEnabled && sensorId>0 && sensorAccessGranted`. It calls `crossModuleService.openNewWorkspaceWithVideo({camerasId:[sensorId], startTime: t - playbackPreRollSeconds(30 s)})` and audits "Opened playback stream" (EntityName Camera).
  - `div.btn-folder` (`app-folder-icon`) plus `.btn-folder-count`. It opens `MediaFilesDialogComponent` (title `EVENTS.DETECTIONS.MEDIA_DIALOG.TITLE` "Media" / "מדיה"; close button `aria-label="Close"`; `app-media-card` grid) and audits "Opened Detection Files" (EntityName Detection).
  - The SAP files come from `utils/detection-sap-files.util.ts`.
- Endpoints, all **R**:
  - GET events/{id}/detections (events.getEventDetections)
  - GET events/detections/types (events.getEventDetectionTypes), cached in sessionStorage
  - media via `EventMediaService.fetchMediaData` (GET events/{id}/files, POST events/getFiles → events.getFiles)
  - VMS camera list (CamerasService.fetchVms)
  - POST audittrail (W, audit only)

### b.6 Media / Files / Images (`ev/components/event-details-media`, `-files`, `-images`)
- **Media** (Nati create and edit). Accordion `EVENTS.MEDIA.TITLE` "Media Files" / "קבצי מדיה".
  - Drop zone (`img assets/icons/upload.svg`): "Drag & drop files here" / "גרור ושחרר קבצים כאן".
  - File input `id="media-uploader"` (`.media-uploader`, accept = all supported types): "Select Files" / "בחר קבצים".
  - Supported-format icons: `pi-image`, `pi-video`, `pi-volume-up`, `pi-file`.
  - New item `.media-item.new-media-item[data-type][data-id]`:
    - `.preview-btn` (`pi pi-eye`), tooltip `EVENTS.MEDIA.PREVIEW` "Preview" / "תצוגה מקדימה"
    - `.delete-btn` (`pi pi-trash`), tooltip DELETE "Delete" / "מחק", or CANNOT_DELETE_FROM_SAP "Can’t delete files that was originated from SAP" / "לא ניתן למחוק קבצים שנוצרו בSAP"
    - delete confirm `CONFIRM_DELETE_TITLE/MESSAGE` "Delete Media" / "Are you sure you want to remove this media file?"
  - Warning `SAVE_REMINDER` "Don't forget to save the event to upload these files".
  - Size limits from `environment.mediaConfig.maxFileSizesMB`: images 20, videos 1024, audio 15, documents 30 (defaults). Errors INVALID_FORMAT_TITLE / INVALID_SIZE_TITLE (**he missing for INVALID_SIZE_TITLE**).
  - Preview dialog `app-event-media-preview`: download buttons `pi pi-download` ("Download" / "Try Download" / "Download to View").
  - Uploads ride on the event save as FormData `images` / `files` (W). Deletions go through `Files`/`FilesToDelete`.
  - Reads: GET events/{id}/files (events.getEventFiles), GET events/{id}/images (events.getEventImages; only if Media edit is enabled), POST events/getFiles (events.getFiles) for URLs.
- **Files / Images** are legacy and not reachable on Nati:
  - files: `id="files-uploader"`, accept mp4/txt/pdf, "Add file", delete `pi pi-times`
  - images: `id="upload-files"`, accept image/*

### b.7 Objects (`ev/components/event-details-objects`, `events-objects-search`, `events-object-controls/*`)
- Not reachable on Nati tabs (b.2 note), but implemented.
- "Objects" / "אובייקטים" view with button `SYSTEM.BUTTONS.ADD_OBJECT` "Add object" / "הוסף אובייקט".
- Search sidebar:
  - entity dropdown `id="objectTypeDropdown"`, filter input `id="filterField"`, clear `pi pi-times`, Reset, Search
  - dynamic field accordions; result tables `app-objects-persons/sites/vehicles-table`
  - "Add objects" / "הוסף אובייקטים לאירוע"
- Preview cards `app-event-object-person/site/vehicle-preview` with remove (`byRemove`).
- Endpoints, **R**: GET objects/configuration (objects.getObjectsConfiguration), GET objects/configuration/{key}, POST objects/{type} (objects.getObjects), GET events/{id}/objects (events.getEventObjects). Selections are saved through the event `Objects` control (W via save).

### b.8 Cameras (edit tab) (`event-details-cameras`, `events-cameras-search`, `event-camera-display`)
- Tab content:
  - "Add camera" / "הוסף מצלמה" button opens the search (`CamerasActions.searchCameras`)
  - sort button `data-testid="event-cameras-button-sort"` (`pi pi-sort-alt`, options `data-testid="event-cameras-option-sort-<value>"`: Proximity/Type)
  - "Open all" / "פתח הכל"
  - per camera: `img "assets/icons/figma/add to grid.png"` (`.icon-grid`) → open in a video grid (`openNewWorkspaceWithVideo`); `img "assets/icons/figma/map icon.png"` (`.icon-location`) → locate on the map workspace
  - Proximity "m" / "מ"
  - empty: "There are no cameras related to this event" / "אין מצלמות הקשורות לאירוע זה"
- Search: `p-pickList` (source "Cameras" / "מצלמות", target "Selected cameras" / "מצלמות נבחרות", filter "Search camera" / "חפש מצלמה"); error "Failed to load cameras" plus Retry (`pi pi-refresh`); Close; Apply ("Apply" / "החל") → emits `camerasSelected` → form `Cameras`.
- Display: `p-dialog id="frameHolder"`, header = camera name.
- Endpoints: GET events/{id}/cameras (events.getEventCameras) R; camera list from the cached VMS model (CamerasService); save via the event `Cameras` control (W).

### b.9 Dispatch / Responders (`ev/components/event-dispatch/**`, `ev/services/dispatch.service.ts`)
**Flag `IsLimitedDispatchUnits` (Nati = true → `isNati`)** (dispatch-card ts:58):
- the inline unit search is single-select (`multiSelect=!isNati`)
- the unit control is `Validators.required`
- the add button shows only when no units are dispatched
- responder-card dates are shifted by the timezone offset (responder-status-card)
- the `natiSpecificEnabledForFL` restriction applies to the road-type authority

Endpoints (swagger → `bff/app/controllers/dispatch.js` → C-Insight `/dispatcher/*`, `CInsightApi.js:2196-2296`):

| WC call | BFF | Controller | C-Insight | R/W |
|---|---|---|---|---|
| `getUnits` GET dispatch/units (cached) | GET /dispatch/units | dispatch.getUnits | GET /dispatcher/units | R |
| `getUnitsSubTypes` GET dispatch/sub-types (cached) | GET /dispatch/sub-types | dispatch.getSubTypes | /dispatcher/sub-types | R |
| `getUnitTypesSetup` GET dispatch/unitConfiguration (restrictions/permissions per subtype) | GET /dispatch/unitConfiguration | dispatch.getDispatchUnitConfiguration | /dispatcher/unitConfiguration | R |
| `getUnitWithContext` GET dispatch/units/{unitId}/{requestId} (load each `EventsToResources` row) | same | dispatch.GetDispatchUnitWithContext | /dispatcher/units/{u}/{r} | R |
| `dispatchUnit` POST dispatch, body = array of `{RequestId(uuid), DispatchUnitId, DispatchUnitTypeId, DispatchUnitChangeReasonId, Comment, ExternalSubTypeId, EventId, RequestTime, LatLong{Latitude,Longitude}, EventsSons[]}` | POST /dispatch (400 if body[0] lacks DispatchUnitId or EventId) | dispatch.dispatch | POST /dispatcher/dispatch | **W** |
| replace: POST dispatch/replace, body = **single object** (request[0]) | POST /dispatch/replace | dispatch.replaceDispatch | POST /dispatcher/change | **W** |
| `cancelResponder` POST dispatch/cancel `{requestId, dispatchUnitId, dispatchUnitTypeId, eventId}` | POST /dispatch/cancel | dispatch.cancelDispatch | POST /dispatcher/cancel | **W** |
| `getReplaceUnitReasons` GET /dispatch/change-reasons | GET /dispatch/change-reasons | dispatch.getChangeReasons | /dispatcher/change-reasons | R, **unused** |
| `loadExistingDispatchedUnits` GET events/{id}/dispatched-units | **not in swagger or index.js** | n/a | n/a | R, unused in service (dead) |
| `fetchSonsByIds` GET events/{childId} in batches of 5 + `getAuthorityByFL` | events.getEvent | n/a | n/a | R |

Live updates come from the WS message `dispatchUnitUpdated` (filtered by EventId) → `updateUnitFromWebSocket` (event-dispatch ts:129-140). SAP fleet/M5 states arrive through C-Insight's SapDispatchUnitsProvider (inferred; see sap_code.md).

**Flows**
- **Create mode:**
  1. "Add Responder" opens `DispatchDialogComponent`. Picked units are stored as **pending**, and the pending banner shows (`DISPATCH_PENDING_MESSAGE` "Dispatch Pending" / "Units will be dispatched automatically when the event is saved." — "הקצאה ממתינה" / "הניידת תוקצה אוטומטית כאשר האירוע יישמר.").
  2. The units are sent only when Authority==10. They are POSTed 10 s after the new event's WS update (a.6 step 11).
  3. Removing a unit in create mode only deletes it locally.
- **Edit mode, dispatch:** dialog → `onDispatch` → POST dispatch. Errors show hard-coded English toasts "Failed to dispatch unit - …".
- **Replace:**
  1. The responder card `pi pi-pen-to-square` button (title `COMMON.EDIT` "Edit" / "עריכה") opens a confirm: REPLACE_MESSAGE "Are you sure you want to replace this unit?" / "האם אתה בטוח שברצונך להחליף?", Yes / כן, No / לא. Rejecting toasts REPLACE_ERROR "Unit replacement error" / "החלפה ניידת לא הצליחה".
  2. On accept, the card shows `app-search-dispatch-units` limited to the same subtype.
  3. The reason dropdown `.replace-reason-dropdown` (placeholder REPLACE_REASON_LABEL "Reason of change" / "סיבת החלפה") is **required when `restrictions.replacement.reassigningReasonRequired`**. Its options are the children of the **event-log code `ReplaceVehicle`** (GET event/codes), **not** /dispatch/change-reasons.
  4. The chosen reason is also appended to `EventLogs` (YOMAN_* entry, ACTION Create).
  5. Optional son selection (`.son-chip`, `role="checkbox"`, `aria-checked`) and notes.
  6. Save button label REPLACE "Replace" / "החלף" → POST dispatch/replace.
  7. Replace is allowed only with valid coordinates, `replacement.allowed`, the current state not in `forbiddenStates`, and the unit write permission.
- **Cancel:**
  1. Responder card `pi pi-trash` button (title `COMMON.CANCEL` "Cancel" / "בטל").
  2. Blocked when the status is Arrived, OnHold or Done. Toast CANNOT_CANCEL_AFTER_ARRIVAL "Vehicle cannot be canceled after arrival." / "לא ניתן לבטל ניידת לאחר הגעה".
  3. Confirm CANCEL_MESSAGE "Are you sure you want to cancel this unit?" / "האם אתה בטוח שברצונך לבטל?", or for M5 CANCEL_MESSAGE_M5. Then POST dispatch/cancel.
  4. Toast CONFIRMED_CANCEL "Record deleted" / "ניידת בוטלה", or CANCEL_REJECT "You have rejected" / "סירבת לבטל".
  5. Cancel is disallowed for an **M5 from SAP** (event has `M5OrderId`), with `cancellation.allowed`=false, in forbidden states, or when `afterCancellationValidation` fails.
- **Restrictions** (`validateAllRestrictions`, dispatch.service :940-1090). Messages are under `EVENTS.FIELDS.RESPONDER.VALIDATIONS.*` and show as tooltips on disabled units/groups in the dialog. Unit groups are filtered by `MerhavCode` (event-dispatch ts:268-300).

| Restriction | en / he |
|---|---|
| ORGANIZATION | "This organization cannot assign this unit" / "ארגון זה אינו יכול להקצות יחידה זו" |
| EVENT_TYPE | "Cannot select units for this event type" |
| NATI_FL | "Cannot select units for this road type" / "לא ניתן לבחור יחידות עבור סוג כביש זה" |
| MAX_UNITS_EXCEEDED | n/a |
| MAX_OVERALL_UNITS_EXCEEDED | n/a |
| MAX_UNITS_STATUS_EXCEEDED | n/a |
| COEXISTENCE | n/a |
| DEPENDENT_ON_OTHER_UNIT_STATUSES | n/a |
| ENABLED_AFTER_CANCELLATION | n/a |
| EVENT_MUST_NOT_BE_CLOSED | n/a |
| UNIT_WRITE_PERMISSION_NOT_ALLOWED | permission entities YasamDispatch, PatrolDispatch, M5Dispatch with View/Update |

- **Dispatch dialog** (`dispatch-dialog`):
  - search input (`[(ngModel)]=searchText`, label SEARCH.LABEL "Select Responder Type" / "בחר סוג ניידת")
  - M5 row `.m5-unit` (checkbox `name="M5 - <name>"`; alert `CANNOT_ASSIGN_SERVICE_UNIT` "⚠️ Cannot assign Service Unit")
  - other subtypes as accordion groups with header `EVENTS.FIELDS.RESPONDER.<name>` (YASAM "יס"מ", NAYEDET "Service unit" / "ניידת סיור ושירות", M5)
  - unit checkboxes `input[type=checkbox][name=<unit.Name>][id=<unit.Id>]`, `.responder-title`; the default unit (Yasam matching the FL authority `Yasam`, or Nayedet `defaultAssignment`) shows its `getImage(unit)` icon
  - son checkboxes
  - notes `textarea.notes-textarea`, only when one unit per subtype is picked and it is not M5
  - `.btn-cancel` Cancel / ביטול; "Add Responder" button `ADD_RESPONDER` "Add Responder" / "הקצאה"
- **Responder status card** (`responder-status-card`):
  - icon image (spinner placeholder), `.type-id` = name, M5 external name, `#m5OrderId` or vehicle id, `.name` = comment
  - `.status-badge` "Status:" plus label (`STATUSES.*`: Dispatch / הקצאה, Accepted Dispatch / קבלה, Arrived / הגעה, On Hold / המתן, Completed / בוצע, Cancelled / בוטל, …)
  - SLA row `.sla-label`/`.sla-time`: SLA_ARRIVAL "SLA Arrival" / "SLA הגעה", SLA_COMPLETE, SLA_CANCELLED, SLA_UNKNOWN
  - stepper `.horizontal-stepper .step-circle(.completed/.active/.pending)` with steps from `dispatch-steps.service.ts` (`STEPS.*`: Assign / הקצאה, Sent / קבלה, Arrived / הגעה, Completed / הושלם, Cancelled / בוטל…)
  - eye toggle `.watch-btn` (`pi pi-eye` / `pi pi-eye-slash`, title `COMMON.VIEW` "View" / "צפייה") shows `app-dispatch-unit-milestones`: a `.timeline` of `CurrentDispatch.Audit` items, newest first, labelled SLA_ARRIVAL/SLA_END, `<status> at HH:mm` ("ACTION_AT" "at" / "בשעה")
- **Dispatch card** (`dispatch-card`):
  - `.add-responder` p-button `pi pi-plus` (tooltip `EVENTS.BUTTONS.ADD_RESPONDER` "Add responder" / "הוסף מגיב"; text "Add Responder" / "הקצאה")
  - empty state `.empty-state` `pi pi-users` "No responders assigned" / "לא הוקצו מגיבים"
  - notes (`app-event-description-long-v2`)
  - Save button label: SAVE in create, REPLACE, or DISPATCH "Dispatch" / "הקצאה"; Cancel. Form invalid toast: "Form is invalid, please fill in all required fields" / "הטופס לא תקין"
  - load errors: NO_UNITS_FOUND "No Units found", FAILED_GETTING_UNITS "Failed fetching units"
- **`search-dispatch-units`**: `.expand-icon`, `input[pInputText]` (`search` control), `pi pi-search`, accordion per subtype, `.accordion-item` per unit; required error "Required" / "שדה חובה"; empty "No results" / "אין תוצאות".

---

## (c) Icons

| Icon | Where | Tooltip / title key → en / he | Action |
|---|---|---|---|
| `pi pi-fw pi-info-circle`, `pi-user`, `pi-calendar`, `pi-link`/`pi-sitemap`, `pi-history`/`pi-clock`, `pi-share-alt`, `pi-images`, `pi-video`; `assets/icons/figma/responder.svg` | wizard tab headers | tab labels (a.2) | switch tab |
| `assets/icons/figma/reminder-bell.svg` / `reminder-bell-blue.svg` | reminder accordion header, reminder display | SET_REMINDER / REMINDER_SET | open reminder |
| `assets/icons/figma/remove-riminder-btn.svg` | reminder Remove button | BUTTONS.REMOVE "Remove" / "הסר" | remove reminder (confirm) |
| `pi pi-clock` | reminder time, log time | n/a | open time picker |
| `pi pi-refresh` | severity reset | hard-coded "Reset to calculated severity" | revert manual severity |
| `pi pi-pencil` | required-times label, comment edit hint | n/a | visual hint |
| `pi pi-exclamation-triangle` | emergency header | EMERGENCY_INFO_TOOLTIP "Emergency Event Information" / "מידע חירום" | n/a |
| inline SVG magnifier | type search picker | n/a | n/a |
| `assets/icons/upload.svg`; `pi-image`/`pi-video`/`pi-volume-up`/`pi-file` | media drop zone / formats | n/a | n/a |
| `pi pi-eye` | media preview btn / media-card | EVENTS.MEDIA.PREVIEW "Preview" / "תצוגה מקדימה" | open preview |
| `pi pi-trash` | media delete | DELETE "Delete" / "מחק", or CANNOT_DELETE_FROM_SAP | remove (confirm) |
| `pi pi-download` | media preview | DOWNLOAD / TRY_DOWNLOAD / DOWNLOAD_TO_VIEW | download |
| `assets/icons/line.svg` | event log card | n/a | n/a |
| Detection icon components `app-poi-icon`, `app-voi-icon`, `app-c-share-icon`, `app-cad-icon`, `app-sap-icon`, `app-pbx-icon`, `app-tls-icon`, `app-cc-icon` (inline SVG, mapped by `config/detection-icon.config.ts`; default 'other' = letter avatar); plus `app-camera-icon`, `app-location-icon`, `app-time-icon` | detection card thumbnail/body | n/a | n/a |
| `app-play-icon` (`div.btn-play`) | detection actions | none | play video from the detection time minus 30 s pre-roll |
| `app-folder-icon` (`div.btn-folder`) | detection actions | none (count badge) | open media dialog |
| `assets/icons/figma/add to grid.png` (`.icon-grid`), `map icon.png` (`.icon-location`) | camera row | none | open in grid / locate on map |
| `pi pi-sort-alt`, `pi pi-chevron-down` | cameras sort | n/a | sort |
| `pi pi-plus` | add responder / add involved vehicle | EVENTS.BUTTONS.ADD_RESPONDER "Add responder" / "הוסף מגיב" | open dispatch dialog |
| `pi pi-pen-to-square` | responder card | COMMON.EDIT "Edit" / "עריכה" | replace unit |
| `pi pi-trash` | responder card | COMMON.CANCEL "Cancel" / "בטל" | cancel dispatch |
| `pi pi-eye` / `pi pi-eye-slash` | responder card `.watch-btn` | COMMON.VIEW "View" / "צפייה" | toggle milestones |
| `pi pi-check` | stepper completed, dialog checkmark | n/a | n/a |
| `pi pi-clock` (orange) | pending dispatch banner | n/a | n/a |
| `pi pi-users` | dispatch empty state | n/a | n/a |
| `pi pi-angle-left` / `pi-angle-right` (by language) | replace-reason / search expand arrow | n/a | n/a |
| `pi pi-search` | dispatch unit search | n/a | n/a |
| `pi pi-info-circle` | confirm popups (cancel/replace) | n/a | n/a |
| `pi pi-spinner pi-spin` | responder image loading | n/a | n/a |

---

## (d) Playwright selectors

**data-testid**

| Area | data-testid values |
|---|---|
| Wizard | `btn-save-event`, `btn-close-event` |
| Properties | `event-type-picker`, `priority-picker`, `priority-display`, `severity-picker`, `severity-picker-wrapper`, `severity-display`, `short-description-editor`, `short-description-input`, `description-long`, `description-textarea`, `event-comment-textarea`, `prop-source-type`, `prop-source-type-value` |
| Properties (hidden on Nati) | `prop-origin`, `prop-source`, `prop-totem-id`, `prop-cad-id`, plus their `-value` variants |
| Properties (non-Nati) | `bookmark-event-label`, `bookmark-time-badge` |
| Location | `region-picker`, `event-directions-picker` (also attribute `AutomationId="UDUD"` / `"NSWE"`) |
| Customer | `customer-phone-input` |
| Involved vehicles, form | `involved-vehicle-form-plate/-type/-engine/-brand/-model/-colour/-notes/-save/-cancel` |
| Involved vehicles, display | `involved-vehicle-plate/-type/-engine/-brand/-model/-notes/-colour-swatch` |
| Priority (object mode) | `priority-picker-dropdown` |
| Cameras | `event-cameras-button-sort`, `event-cameras-option-sort-<value>` |

**id**

| Area | ids |
|---|---|
| Location | `lng`, `lat`, `polygon-field`, `flname`, `roadnum`, `location-address`, `sitetype`, `location-jurisdiction`, `location-placeinfo`, `location-FLNotificationStartKM`, `location-FLNotificationEndKM`, `directions`, `equipment`, `GeoName`, `area`, `RoadNumber`, `FunctionalLocationDescription`, `GEO.LONGITUDE`, `GEO.LATITUDE`, `CustomerDirectionLong`, `CustomerDirectionLat`, `Address`, `siteTypeName`, `Merhav`, `Ezor` |
| Properties sections | `blockage-type`, `blockage-order-id`, `lifeDanger`, `IsReturned`, `reminderMessage` |
| Calendars (inputId) | `requiredStart`, `requiredEnd` |
| Media | `media-uploader`, `mobile-attach-input` |
| Legacy files/images | `files-uploader`, `upload-files` |
| Objects / cameras | `objectTypeDropdown`, `filterField`, `frameHolder` (camera dialog) |
| Dispatch dialog | `id=<unit.Id>` checkboxes |

**name=**
- Location: `lng`, `lat`, `Coordinates`, `Address`, `Jurisdiction`, `PlaceInfo`, `FLNotificationStartKM`, `FLNotificationEndKM`, `directions`
- Dispatch dialog: `"M5 - <name>"`, `<unit.Name>`

**formControlName**
- Address sub-form: `Address`, `SiteType`, `Jurisdiction`, `PlaceInfo`
- KM inputs: `FLNotificationStartKM`, `FLNotificationEndKM`
- Involved vehicles: `PlateNumber`, `VehiclesClass`, `EngineType`, `Make`, `Model`, `Color`, `AdditionalInfo`
- Most other fields bind with `[formControl]`, so there is no attribute; use testids, ids or classes.

**aria / role**
- `aria-label="Close"` (detection media dialog)
- `ariaLabel` = LIFE_DANGER text on the switch
- `aria-expanded` on the detection additional-info toggle
- `.son-chip[role=checkbox][aria-checked]`

**Distinctive classes**

| Area | Classes |
|---|---|
| Wizard shell | `.event-create-modal`, `.event-tabview`, `.app-p-sidebar-footer`, `.show-form-errors`, `.status-dropdown`, `.status-invalid` |
| Type picker | `.event-type-search-picker`, `.search-input(.invalid)`, `.selectable-item` |
| Properties controls | `.traffic-radio-option`, `.overridden`/`.not-overridden`, `.event-comment-textarea`, `.emergency-accordion-tab`, `.requiredSLAWrapper`, `.report-to-police` |
| Media | `.media-uploader`, `.media-item.new-media-item`, `.preview-btn`, `.delete-btn` |
| Event log | `.add-btn` |
| Detections | `.tab-button(.active)`, `.tab-badge`, `.overflow-menu`, `.overflow-item`, `.btn-play`, `.btn-folder`, `.btn-folder-count` |
| Cameras | `.icon-grid`, `.icon-location` |
| Dispatch card | `.add-responder`, `.empty-state`, `.pending-dispatch-message`, `.replace-reason-dropdown`, `.search-unit`, `.son-chip` |
| Responder card | `.responder-status-card`, `.status-badge`, `.sla-indicator-row`, `.step-circle.completed/.active/.pending`, `.watch-btn`, `.icon-btn` |
| Milestones | `.timeline-row` |
| Dispatch dialog | `.add-responder-modal`, `.m5-unit`, `.responder-title`, `.notes-textarea`, `.btn-cancel` |
| Confirm dialogs | `.confirm-reject-btn` / `.confirm-accept-btn` |

---

## QA notes / suspected defects

1. **Detection and Cameras tabs never appear in create, even though Nati sets `create:true`.** They have no CREATE_TABS entry. **Objects and Procedures never appear as edit tabs**, because they have no EDIT_TABS entry.
2. **Missing or wrong translations:**
   - `EVENTS.FORM.EVENT_STATUS_REQUIRED_*`: the en strings are in Hebrew.
   - `EVENTS.MEDIA.INVALID_SIZE_TITLE`: missing in he.
   - Hard-coded English: "Reset to calculated severity", the detections "More" tab, "Bookmark event", the "Coordinates" toast, "Failed to dispatch/replace unit - …", and the cancel toast summaries "Confirmed" / "Rejected".
3. **Closing the create sidebar discards the form without confirmation.** This includes clicking the mask, since it is `dismissible`.
4. **The replace-reason source is the event-log `ReplaceVehicle` code children.** `/dispatch/change-reasons` is unused. The C-Insight endpoint for replace is `/dispatcher/change`.
5. **Dead or unrouted WC calls:** `events/{id}/dispatched-units` and `config/vehicle/vehicles-by-filter-expression`. Neither is in swagger.
6. **The audit POST goes to `audittrail` (lowercase)**, while swagger defines `POST /auditTrail` (verify routing). The blockage section binds the non-existent control `Blockage`.
7. **Pending responders depend on a WS `updateEvent` message plus a 10 s timer.** If the WS message never arrives, the units are never dispatched (inferred).
8. **LifeDanger and ShualNumber are omitted** from the payload when the emergency section is hidden.
9. **Event-log Delete and Edit are gated** by `YOMAN_ENABLE_UPDATE` and edit mode. The `editableEventLogs` config flag is bypassed (`|| true`).

---
# PART D: Shell, navbar, sidebar, workspaces, widgets, map, cameras, reports, auth

# K1 Classic Web Client (release-3.1.1) — Shell, Workspaces, Widgets, Map, Cameras, Reports, Auth
Deployment: **Nati / "Shahar Platform"**, default lang `he` (RTL). Source-only mapping, no browser.
Paths are relative to `WC/app/modules` unless stated. BFF base = `/api/v1/`. "Swagger" = route is defined in `BFF/app/apidocs/swagger.json` (swagger-tools router → `controllers/<x-swagger-router-controller>.js`); "index.js" = explicit Express route in `BFF/app/routes/index.js`. W = write, R = read. (inferred) = not directly proven by code read.

Nati config facts used below (`assets/project-config/project-config.Nati.json`, `assets/config/dev1-nati.json`):
`features.defaultWorkspaces=false`, `enableCreateWorkspaces=true`, `adminModule=true`, `DownloadSystemReports=true`, `Reports=true`, `navbar.enableMonitoring=false`, `totemEntityEnabled=false`, `datahub=true`, `video.bookmarks=false`, `video.playerFormat=html5`; env `loginOptions={saml:false, local:true}`, `ntlmAuth=false`, `displayCityShobGeoObjectPanel=false`, `map.OnlyEntityLayers=false`, `maxFloatingCameras=3`, `outOfPtzModeMilliseconds=10000`, `keepAlivePolling=30000`, `map.RoadSearchType=KILOMETER`. `projectName=Nati` (≠ Mexico ⇒ `showUserManual=false`).

---
## 0. Routing map
| URL | Component | Guard / notes |
|---|---|---|
| `/auth/login` | AuthLayout → AuthLoginComponent | `IsNotAuthenticatedGuard`, `AuthLoginGuard` (`auth/auth-routing.module.ts:20`) |
| `/auth/organizations` | AuthOrganizationsComponent | `AuthOrganizationGuard` |
| `/callback`, `/logoutSaml` | AuthCallback (stub "auth-callback works!"), AuthLogout | SAML only |
| `/` | RootLayout → redirect `dashboard` | `IsAuthenticatedGuard` (`root/root-routing.module.ts`) |
| `/dashboard` | DashboardHome | — |
| `/settings` | SettingsHome | **not linked from sidebar** (sidebar "Settings" goes to `/k1admin`) — URL-only |
| `/k1admin` | Admin module | other agent |
| `/workspaces` | WorkspacesHome (My Workspaces list) | — |
| `/workspaces/:id` | WorkspaceComponent → LayoutContainerComponent | `WorkspaceResolver`, `WorkspaceGuard`, `LayoutResolver` (`workspaces/workspaces-routing.module.ts:22-35`) |

---
## 1. Auth (login, organization picker, session)
### 1.1 Login page — `auth/components/auth-login/auth-login.component.html`
Template-driven form (`ngModel` + `name=`; **no formControlName**). Local block shown when `loginOptions.local` (Nati: yes); SAML button when `loginOptions.saml` (Nati: **no**). If `ntlmAuth` true, UI hidden + NTLM auto-login (Nati: false).

| Control | Selector | i18n (en / he) | Action | BFF |
|---|---|---|---|---|
| Email | `#email`, `input[name=email]` | AUTH.EMAIL Email / אימייל | username | — |
| Password | `#password`, `input[name=password]` | AUTH.PASSWORD Password / סיסמה | | — |
| Remember me | `#rememberMe` (p-checkbox, inputId `rememberme`) | AUTH.REMEMBER_ME Remember me / זכור אותי | stores creds in cookie `auth_login_data` (`auth-login.component.ts:71`) | — |
| Sign In | `#loginFormBtnLocal` (p-button submit; disabled while form invalid) | AUTH.SIGN_IN Sign In / להתחבר | `authService.login` | **POST `auth/token`** → swagger `auth.token` (W: session) |
| Sign in w/ Microsoft | `#loginFormBtnAzure` | AUTH.SIGN_IN_MICROSOFT / כניסה עם חשבון מייקרוסופט | `initiateSamlLogin()` | GET `auth/saml`, `auth/saml/login/{org}` (auth.saml/samlLogin) — **hidden for Nati** |
| Forgot password | `a[hidden]` | AUTH.FORGOT_PASSWORD | permanently hidden | — |
Layout extras (`auth-layout.component.html`): `#loginThemeSwitcher` (theme switcher), `#loginLanguageDropdown` (p-dropdown of languages), heading AUTH.WELCOME_BACK "Welcome Back / ברוך שובך". Customer logo `img.customer-logo`.

### 1.2 Organizations picker — `auth/components/auth-organizations/auth-organizations.component.html`
Loads orgs via **GET `tenants/login/options`** (swagger `tenants.getLoginOptions`, R) (`auth.service.ts:175`). 0 orgs ⇒ logout; **1 org ⇒ auto-login, page skipped**; >1 ⇒ form.
| Control | Selector | i18n | Action / BFF |
|---|---|---|---|
| Org dropdown | p-dropdown `inputId="orgl"`, `name="organizations"` | AUTH.YOUR_ORGANIZATION "Your organization / ארגון שלך" | choose org |
| Sign In | `form.app-org-form p-button[type=submit]` | AUTH.SIGN_IN | **POST `users/login/{organization_id}`** (users.login, W) → navigate `/` |
| "Other user?" link | `form.app-org-form a` | AUTH.OTHER_USER / AUTH.СOME_BACK (key has Cyrillic С) | logout |

### 1.3 Session services
| Service | Behavior | BFF |
|---|---|---|
| keep-alive (`auth/services/keep-alive.service.ts:20-37`) | every `keepAlivePolling` (30 s) | **POST `users/keepAlive`** (users.keepAlive, W-heartbeat) |
| inactivity (`auth/services/inactivity.service.ts`) | loads settings; if `enabled`, toast warning 60 s before timeout (INACTIVITY.SESSION_TIMEOUT_WARNING "Session Timeout Warning / אזהרת פקיעת הפעלה"; click toast = extend), then logout. Stores `cityshob_timeoutMinutes` in localStorage | GET `inactivity/settings` (index.js → `inactivityController.getSettings`, R) |
| token refresh / alive | `auth.service.ts:293,582` | POST `auth/token/refresh`, HEAD `auth/token/alive`, POST `auth/token/connect-ws` (swagger auth.*) |
| logout | `auth.service.ts:671` | **POST `users/logout`** (users.logout, W) |
| roles/org in navbar | from auth state | — |

---
## 2. Application shell
### 2.1 Root layout — `root/components/root-layout/root-layout.component.html`
Hosts navbar, sidebar, router outlet, global dialogs (event details/create/close/filters, geo form, workspace wizard, background-downloads panel). Offline banner (`.no-connection`, "No internet connection – Check connection", `pi pi-wifi`). Incoming-call conflict modal: `data-testid="incoming-call-conflict-modal"`, buttons `btn-incoming-call-later` (EVENT_INCOMING_MODAL_LATER "Later, skip / מאוחר יותר, דלג") and `btn-incoming-call-open-new` (EVENT_INCOMING_MODAL_NEW_EVENT "Open new event / פתח אירוע חדש").

### 2.2 Navbar — `navbar/components/navbar/navbar.component.html` (ICON LEGEND)
| # | Icon | Selector | Tooltip/label key → en / he | Action | Gate / Nati |
|---|---|---|---|---|---|
| 1 | CSS mask `assets/icons/sidebar/menu-toggle.svg` (`i.sidebar-toggle-icon`) | `button.navbar-sidebar-toggle`, `aria-label="Collapse sidebar"/"Expand sidebar"`, `aria-pressed` | (hard-coded EN aria) | toggle sidebar; persists pref **POST `users/settings`** (users.updateSettings, W) `{sidebarOpened}` (`sidebar/services/sidebar.service.ts:38`) | always |
| 2 | — | `h2.navbar-page-title` | current workspace name | display | when in workspace |
| 3 | `pi pi-volume-up` / `assets/icons/figma/mute-sound.svg` | `[data-testid=btn-navbar-sound-toggle]`; options panel `[data-testid=mute-options-panel]`, `[data-testid=mute-option-{1,5,10,15,30,60}]`; `[data-testid=alarm-remaining-time]` | NAVBAR.MUTE_ALARMS Mute / השתק; NAVBAR.UNMUTE_ALARMS Unmute / בטל השתקה | mute alarm sound for N min / unmute (local AudioAlarmService) | `audioAlarmService.isEnabled` — Nati `eventAlarm=false` ⇒ likely hidden (inferred) |
| 4 | `pi pi-building` | text block | NAVBAR.ORGANIZATION Organization / ארגון | shows current org | only if user has >1 org |
| 5 | p-dropdown | `[data-testid=navbar-role-dropdown]` (`.navbar-roles-dropdown`) | placeholder SYSTEM.MESSAGES.NO_ROLES | **display-only**: items have `pointer-events:none` | always |
| 6 | mask `assets/icons/navbar/search-plus.svg` (`.navbar-icon-search-plus`) | `[data-testid=btn-navbar-create-event]` | SYSTEM.BUTTONS.CREATE_EVENT Create event / צור אירוע (aria-label+title) | opens Create Event dialog (EventsActions.createEvent) | perm Events+Create |
| 7 | mask `assets/icons/navbar/language.svg` | `[data-testid=navbar-language-trigger]`; menu items `[data-automationid=navbar-language-option-{code}]` (p-menu, appended to body, `.navbar-language-menu`) | NAVBAR.LANGUAGE Language / שפה | switch UI language; persists **POST `users/settings`** `{language…}` (`i18n/services/i18n.service.ts:476`) W | always; languages from SUPPORTED_LANGUAGES (i18n files present: en, he, es, ru) |
| 8 | mask `assets/icons/navbar/info-circle.svg` | `[data-testid=btn-navbar-version-info]` (`.app-version-container`) | NAVBAR.INFO Info / מידע | toggles version panel: `appVersion` (env, e.g. "K1-3.1.1 1211-1504"), "C-Insight x" (GET `version` → swagger version.getVersion, R), "Web Client x"; manual links NAVBAR.OPERATOR_MANUAL / ADMIN_MANUAL | manuals only Mexico ⇒ **hidden for Nati** |
| 9 | text link | `[data-testid=navbar-reports-link]` (`app-report-menu`) | REPORTS.REPORTS Reports / דוחות | opens Generate Report modal (§9) | `DownloadSystemReports` (Nati **on**) && perm Report+Access |
| 10 | link | `[data-testid=navbar-monitor-link]` | SYSTEM.BUTTONS.MONITOR_SYSTEM | window.open(`monitorPanelUrl`) | `enableMonitoring && showUserManual` ⇒ **hidden for Nati** |
| 11 | link | `[data-testid=navbar-admin-link]` | SYSTEM.BUTTONS.ADMIN_PANEL | window.open(`adminPanelUrl` "/admin") | `showUserManual` (Mexico) ⇒ **hidden for Nati** |
| 12 | coloured circle w/ initials | `[data-testid=navbar-user-avatar]` (`title`=user FullName) | — | display only (no menu) | always |
| 13 | hamburger | `button.hamburger-btn[aria-label=menu]` | — | mobile panel (reports/monitor/admin) | Mexico only |
| 14 | customer logo | `[data-testid=navbar-customer-logo]` | — | — | if logo configured |
Removed/commented: Zones overlay (`navbar.component.html:305-326`).

### 2.3 Sidebar — `sidebar/components/sidebar/sidebar.component.html` (ICON LEGEND)
Container `#app-sidebar`. Items render `<app-sidebar-menuitem>` with `<i [class]=icon>`; icons are CSS masks (`sidebar.component.scss:265-296`).
| Item | Icon class → svg | Selector | Label key → en / he | Action | Gate / Nati |
|---|---|---|---|---|---|
| Section header "Management" | `pi pi-chevron-down/right` | `header.sidebar-section-header-clickable` (role=button, aria-expanded) | SIDEBAR.SECTIONS.MANAGEMENT Management / ניהול | collapse/expand (localStorage) | always |
| Dashboard | `sidebar-icon sidebar-icon-dashboard` → `assets/icons/sidebar/dashboard.svg` | `[data-testid=sidebar-menu-dashboard]` | SIDEBAR.ITEMS.DASHBOARD Dashboard / דאשבורד | `/dashboard` | always (`app_config.ts:6`) |
| Each user workspace | `workspace.icon` (user-chosen `pi pi-map`/`pi-map-marker`/`pi-calendar`/`pi-camera`/`pi-video`/`pi-desktop`, or preset icon e.g. `sidebar-icon-events`/`-camera`(`fix-cam.svg`)/`-map`(`map-marker-1.svg`)/`-kanban`(`kanban.svg`) (inferred for presets)) | `[data-testid=sidebar-workspace-{name lower-case}]` (default presets: events/map/cameras/standard; user-created ⇒ user's name lower-cased) | workspace name (raw or translated) | `/workspaces/{id}` | per user (GET `users/workspaces`) |
| Settings | `sidebar-icon sidebar-icon-settings` → `assets/icons/sidebar/settings.svg` | `[data-testid=sidebar-menu-settings]` | SIDEBAR.ITEMS.SETTINGS Settings / הגדרות | `/k1admin` (admin module) | `features.adminModule` (Nati on) + perm Management+LoadModule |
| "Add Widget" section "+" | `pi pi-plus-circle` | `button.sidebar-section-add-btn` (aria-label WORKSPACES.ADD_NEW_WORKSPACE "Add a new workspace / הוסף סביבת עבודה חדשה") | header SIDEBAR.SECTIONS.ADD_WIDGET "Add Widget / הוסף ווידג'ט" | opens **Workspace wizard** (create workspace — despite the label) | `!defaultWorkspaces` ⇒ **visible for Nati** |
| Theme switcher | `i.icon-light` / `i.icon-night` | `#theme-switcher` (checkbox) inside `.sidebar-theme-switcher`; aria-label "Switch to light/dark theme" | — | toggles theme; **POST `users/settings`** `{theme}` W (`theme-switcher/services/theme-switcher.service.ts:31`) | always |
| Log out | `pi pi-sign-out` | `[data-testid=sidebar-logout-btn]` (`a.sidebar-logout`) | SIDEBAR.LOG_OUT Log out / התנתקות | POST `users/logout` W, → `/auth` | always |
Logo: `app-logo` in `.app-sidebar-logo-area`. "Latest Events" section commented out.

---
## 3. Dashboard & Settings
| Page | Purpose / controls | BFF |
|---|---|---|
| Dashboard `/dashboard` (`dashboard/components/dashboard-home/dashboard-home.component.html`) | H1 DASHBOARD.TITLE "Dashboard / דאשבורד"; H2 WORKSPACES.MY_WORKSPACES.TITLE "My Workspaces / סביבות העבודה שלי"; `app-add-workspace-btn` (button `.app-workspace-add-btn.style-button`, `pi pi-plus-circle`, "Add a new workspace") shown if `enableCreateWorkspaces` (Nati on); `app-my-workspaces` cards | see §4 |
| Settings `/settings` (`settings/components/settings-home/settings-home.component.html`) | SETTINGS.TITLE; two config blocks "SETTINGS.SERVICES.TITLE" & "SETTINGS.AREAS.TITLE": p-fileUpload (basic, `.file-uploader-0` / `.file-uploader-1`, accept json) + toggle "SETTINGS.SERVICES.CURRENT_FILE" shows JSON (`pre.serv-conf-data`) | read GET `config/services` (index.js → `eventController.getServicesConfig`, R); upload **POST `config/services`**, **POST `config/areas`** (index.js → `setServicesConfig`/`setAreasConfig`, multer `config`, **W**). NB upload URL hard-coded relative `api/v1/config/...` (`settings-home.component.ts:23,30`) — goes to WC origin, not `apiUrl` (inferred risk when WC/BFF on different hosts). |

---
## 4. Workspaces
Service `workspaces/services/workspaces.service.ts`. Nati: `defaultWorkspaces=false` ⇒ no auto-created presets; user creates workspaces from presets/wizard.

| Endpoint (BFF swagger → controllers/workspaces.js unless noted) | Used for | R/W | WC ref |
|---|---|---|---|
| GET `workspaces` (workspaces.getPresets) | preset list for wizard/presets picker | R | `:175` |
| GET `users/workspaces` (getUserWorkspaces) | sidebar + My Workspaces | R | `:203` |
| GET `users/workspaces/{id}` (getUserWorkspace) | resolver | R | `:581` |
| POST `users/workspaces` (createUserWorkspace) | create | **W** | `:541` |
| PUT `users/workspaces/{id}` (updateUserWorkspace) | rename / icon / color (wizard edit), toast "SUCCESS" | **W** | `:438` |
| DELETE `users/workspaces/{id}` (deleteUserWorkspace) | delete (after confirm WORKSPACES.MESSAGES.CONFIRM_DELETE_WORKSPACE "Are you sure you want to delete {{name}} workspace?") | **W** | `:595`,`:619` |
| POST `users/workspaces/reorder` (reorderUserWorkspaces) body = id array | drag-sort cards | **W** | `:572` |
| GET `cross-module/browser/workspaces`, `.../workspaceswithcameras`, `.../preferred-video-workspace` (controllers/cross-module.js) | multi-window state | R | `:686-712` |

### 4.1 Components
| Component (file) | Controls | Selectors | Notes |
|---|---|---|---|
| My Workspaces (`workspaces/components/my-workspaces/my-workspaces.component.html`) | sortable card grid (`app-sortable-box`, `.wp-box`, card `.app-workspace-card`, link `a.fulllink`→`/workspaces/{id}`), per-card gear menu; empty state `icon icon-desk` + WORKSPACES.NO_WORKSPACES.TITLE + add button | `.app-workspace-card-name`, `.app-workspace-card-controls` | reorder ⇒ POST reorder (W). Gear menu visible only if `!defaultWorkspaces` (Nati yes) |
| Workspace config menu (`workspace-config-menu.component.html`) | gear `button.btn.btn-control` (`pi pi-cog`, sr "Config"); dropdown: **Edit** (`pi pi-pencil`, SYSTEM.BUTTONS.EDIT Edit / ערוך) → wizard edit (PUT); **Delete** (`pi pi-trash` red, SYSTEM.BUTTONS.DELETE Delete / מחק) → confirm → DELETE; optional `clear` action → `clearWorkspace` (W layout) | `.app-workspace-config-menu` | `workspace-config-menu.component.ts:46-98` |
| Workspace wizard (`workspace-wizard.component.html`, p-sidebar in root layout) | header WORKSPACES.WIZARD.CREATE_NEW_WORKSPACE "Create new workspace / צור סביבת עבודה חדשה" / UPDATE_WORKSPACE / CHOOSE_PRESET; preset picker (p-dropdown placeholder "Choose preset / בחר הגדרה מראש"); name `#workspace_name` `input[name=name]` (required); icon p-dropdown `#workspace_icon` `name=icon` (WORKSPACE_ICONS: `pi pi-map`, `pi pi-map-marker`, `pi pi-calendar`, `pi pi-camera`, `pi pi-video`, `pi pi-desktop` — `app_config.ts:469`); color `p-colorPicker inputId=workspace_color name=color`; Cancel (`system.buttons.cancel`) / Create or Update (submit, disabled if invalid) | ids above | Create ⇒ POST `users/workspaces` (W); Update ⇒ PUT (W) |
| Presets picker (`presets-picker.component.html`) | p-dropdown of presets (icon + name) | `[inputId]` from wizard | GET `workspaces` |
| Add workspace btn (`add-workspace-btn.component.html`) | `button.app-workspace-add-btn` | | gate `enableCreateWorkspaces` (Nati on) |
| Workspaces home `/workspaces` | H2 "My Workspaces" + my-workspaces | | |
| Workspace `/workspaces/:id` (`workspace.component.html`) | wraps layout container; `.virtual-wp` when opened as virtual window | `.app-workspace-page` | |
| cross-module.service (`workspaces/services/cross-module.service.ts`) | multi-browser-window coordination: open widget/grid in new window, locate entity on map, locate cameras in video workspace, occupied cameras | POST `cross-module/browser/{id}/update` (W), DELETE `cross-module/browser/{id}?windowId=` & `/all` (W), POST `.../locate-entity-on-map`, `.../locate-cameras-in-video-workspace`, `.../{id}/locate-camera`, `.../{id}/focus`, `.../event-location-and-video` (W-signal via WS), GET/POST `.../occupied-cameras` (R/W) — all swagger `cross-module.*` |

---
## 5. Layouts (inside a workspace) — `layouts/`
Layout endpoints (swagger → controllers/layouts.js): GET `users/workspaces/{id}/layout` (getUserWorkspaceLayout, R, `layouts.service.ts:47`); **PUT `users/workspaces/{id}/layout`** (updateUserWorkspaceLayout, **W** — every save: add/move/resize/delete area/widget, change layout, auto-layout, edit-mode/toolbar-lock options) (`layouts.service.ts:235`); GET `layouts` (layouts.getPresets, R, `:186`) for layout presets (also `LAYOUT_PRESETS` in `app_config.ts:22`, icons `icon icon-layout-1/3/...`).

| Control (file:line) | Icon / selector | i18n en / he | Action | R/W |
|---|---|---|---|---|
| Edit-mode switch (`layout-container.component.html:12-19`) | `pi pi-lock` (title "Readonly") / `pi pi-lock-open` (title "Edit mode"); `p-inputSwitch` in `.app-workspace-page-header` | — | toggles editable grid (drag/resize) | W (layout option, inferred via updateLayoutOption→save) |
| Height/width screens (`:22-35`) | `pi-arrows-v`/`pi-arrows-h` p-inputNumber 1-10 | — | `screenSizeControls=false` ⇒ hidden | — |
| Add widget (`:38`) | p-button `icon=pi pi-box` | SYSTEM.BUTTONS.ADD_WIDGET Add widget / הוסף ווידג'ט | opens Widget wizard | W on submit |
| Change layout (`layout-picker.component.html:1`) | p-button `icon=pi pi-table` | LAYOUTS.PICKER.CHANGE_LAYOUT Change layout / שנה פריסה | p-sidebar: layout dropdown `name=layout` (icons `icon-layouts_5`), warning LAYOUTS.MESSAGES.ATTENTION_LAYOUT_CHOOSE; Cancel / Save | W |
| Auto layout (`:43`) | p-button `icon=icon icon-magic_wand` (`.p-button-success`) | LAYOUTS.BUTTONS.AUTO_LAYOUT Auto layout / פריסה אוטומטית | compacts grid | W |
| Header collapse (`:53`) | `button.switch-visible-wp-top` | — | show/hide header bar | local |
| Empty-layout CTA (`:82`) | `pi pi-plus` | LAYOUTS.BUTTONS.CHOOSE_PRESET Choose preset / בחר הגדרה מראש; title LAYOUTS.NO_WIDGETS.TITLE "This workspace has no widgets" | choose preset | W |
| Right-click on layout bg (`layout-container.component.ts:390-405`) | p-contextMenu: `pi pi-box` Add widget; `pi pi-table` Change layout | as above | | |
| Area header (`area.component.html:4-8`) | `.topbar-area.grid-handle-draggable` h2 WIDGETS.NAMES.{name}; hidden for "Events table" | | drag handle | W |
| Area empty (`area.component.html:13`) | `button.app-workspace-layout-area-add-widget` `pi pi-plus-circle` | SYSTEM.BUTTONS.ADD_WIDGET | add widget to this area | W |
| Area drag zone | `.app-workspace-layout-area-dragzone` `pi pi-arrows-alt` | | move area | W |
| Area widget menu (`area-widget-menu.component.html`, ts `:43-77`) | `button.btn.btn-control` (mask `assets/icons/figma/widget-menu.svg`, sr "Config") → dropdown: | | | |
| ↳ Edit widget | `pi pi-pencil` (`.only-edit-mode`) | SYSTEM.BUTTONS.EDIT_WIDGET Edit widget / ערוך ווידג'ט | widget wizard (config) | W |
| ↳ Open in new window | `pi pi-external-link` (green); not in virtual WP | SYSTEM.BUTTONS.TO_VIRTUAL_WP Open in new window / פתח בחלון חדש | opens virtual workspace window (cross-module) | W (cross-module) |
| ↳ Delete widget | `pi pi-trash` red | SYSTEM.BUTTONS.DELETE_WIDGET Delete widget / מחק ווידג'ט | confirm → remove | W |
| ↳ Delete area | `pi pi-trash` red | SYSTEM.BUTTONS.DELETE_AREA Delete area / מחק אזור | confirm `layouts.messages.confirm_delete_area` → remove | W |

---
## 6. Widgets — `widgets/`
Registered widgets (`widgets/services/widgets.service.ts:31-34`) — **4 in picker** (Video player widget exists but is NOT registered):
| Widget id | Name key → en / he | Icon | Settings | Content / gate |
|---|---|---|---|---|
| `browser` | WIDGETS.NAMES.BROWSER Browser / דפדפן | `icon icon-browser` | `url` (required) | `<iframe>` of URL |
| `map` | WIDGETS.NAMES.MAP Map / מפה | `pi pi-map` | none | `app-map-module` (§7); perm USAP Access+LoadModule else COMMON.NO_ACCESS |
| `events_table` | WIDGETS.NAMES.EVENTS_TABLE Events table / טבלת אירועים | `pi pi-calendar` | none (preferredSize lg) | events agent |
| `cameras` | WIDGETS.NAMES.CAMERAS Cameras / מצלמות | `pi pi-camera` | none | `app-cameras-container` (§8); perm Video+LoadModule else "You don't have access to this module / אין לך גישה למודול זה" |
| `video_player` (not registered) | WIDGETS.NAMES.VIDEO | `pi pi-video` | url | template commented out |

Widget wizard (`widget-wizard.component.html`, p-sidebar): header WIDGETS.WIZARD.ADDING_A_WIDGET "Adding a Widget / הוספת ווידג'ט" or WIDGET_CONFIGURATION; picker p-dropdown placeholder WIDGETS.BUTTONS.CHOOSE_WIDGET "Choose widget / בחר ווידג'ט" (`widget-picker.component.html`); size radios **formControlName="preferredSize"** inputIds `widget_size_xs|sm|md|lg` (only when adding w/o target area); formly config form (`.app-widget-config-form`, browser `url` field label "URL address"); Cancel / Add|Update (submit). Submit ⇒ PUT layout (W). Widget container shows `WIDGETS.MESSAGES.UNSUPPORTED_WIDGET` for unknown ids.

---
## 7. Map (widget `map` → `maps/components/map` → `app-arcgis-map`)
`maps/components/map/map.component.html:19` mounts `<app-arcgis-map [availableTools]="['event']" [mainmap]=true>`; Geo-object search panel (`app-map-search`) only if `displayCityShobGeoObjectPanel` (**Nati false ⇒ hidden**). Container `div.map-container[data-uniqid]`, map view `#mapbox` (`arcgis-map.component.html:114`). No-access message if missing perm **USAP Access/LoadModule** (`arcgis-map.component.ts:2605`). Loading overlay `.map-loading-overlay`.

### 7.1 Map control rail (ICON LEGEND) — `arcgis-map/arcgis-map.component.html:18-80`
| Control | Icon | Selector | Label (en / he) | Action | BFF / gate |
|---|---|---|---|---|---|
| Search widget | from external lib `cityshob-core` (`csui-search-widget`) | `cscore-search-widget.map-obstacle` | groups: Cameras, TLS (TLS.TITLE "Traffic light control / מרכזיית רמזורים"), Address, Events, each Geonet layer title, Totems (COMMON.TOTEMS) | free-text search → ArcGIS feature queries on layer 4 (cameras) & 5 (TLS) + geonet layers; road search by KM (Nati `RoadSearchType=KILOMETER`); select → zoom/highlight | ArcGIS (esri) + BFF `geonet/layers*` GETs (`map-generic-search.service.ts:1003-1921`, swagger geonet.*) R |
| Measurement | lib `cscore-map-measurement-widget` | `cscore-map-measurement-widget` | MAPTOOLS.TOOLS.DISTANCE_MEASUREMENT_TOOL "Distance Measurement Tool / מדידת מרחק", AREA_MEASUREMENT_TOOL "מדידת שטח", CLEAR_MEASUREMENT "נקה מדידות" (inferred keys used by lib) | measure distance/area | client-only |
| Basemap | `span.esri-icon-basemap` | `button.map-basemap-button[aria-label="Basemap variants"]` | — | opens ESRI BasemapGallery panel `.map-basemap-panel` | client/ESRI |
| Layers panel | inline SVG (stacked layers) | `button.layers-panel__trigger` aria-label MAP.LAYERS "Layers / שכבות" | see §7.2 | toggles layers panel | localStorage (per user) |
| Device layers fast menu | `assets/icons/figma/device-layer.svg` (+ `fast-layer-arrow.svg`; `-dark` variants) | `.device-layers-container` (hover expands `.show`), items `.icon-box` (`.selected`) | **no tooltip/text** | toggle geonet layer visibility | gate `!OnlyEntityLayers` (Nati shown) |
| ↳ id 4 Traffic cameras (מצלמות תנועה) | `device-layer-camera.svg` / `-selected` / `-dark` | `.device-layers-container .icon-box:nth-child(1)` | | toggle | |
| ↳ id 5 Traffic-light centrals (מרכזיות רמזורים) | `device-layer-traffic-light.svg` | nth-child(2) | | toggle | |
| ↳ id 3 Lighting exchange (מרכזיית תאורה) | `device-layer-light.svg` | nth-child(3) | | toggle | |
| ↳ id 17 Electronic signs (שלטים אלקטרוניים) | `device-layer-road.svg` | nth-child(4) | | toggle | |
| Responder layers fast menu | `assets/icons/figma/responder-layer-responder-menu.svg` (+dark) | `.responder-layers-container .icon-box` | no tooltip | toggle | Nati shown |
| ↳ id 13 Waze accidents (ווייז תאונות) | `responder-layer-waze-car-accident.svg` | nth-child(1) | | | |
| ↳ id 24 Waze car stopped (Waze - רכב עצר) | `responder-layer-car-on-road-side.svg` | nth-child(2) | | | |
| ↳ id 16 Fleet last location (צי רכב - מיקום אחרון) | `responder-layer-service-car-routes.svg` | nth-child(3) | | icon name says "routes" but id 16 = last location (inferred mismatch) | |
| ↳ id 23 Patrol/service vehicle routes (רכבי סיור ושירות - מסלולים) | `responder-layer-real-time-service-car-location.svg` | nth-child(4) | | icon says "location" but id 23 = routes (inferred mismatch) | |
| ESRI zoom +/-, coordinate conversion (bottom-left), attribution | ESRI default | `.esri-zoom`, `.esri-coordinate-conversion` (inferred classes) | | | client |
| Severity legend | `.severity-legend` (draggable, `cdkDragHandle`), toggle `.severity-legend__toggle` | MAP.SEVERITY_LEGEND "Severity Legend / מקרא חומרה" | Critical/High/Medium-low-verylow dots | when events layers visible & `eventsMap.enabled` & global map | |
| TLS info panel | `app-tls-info-panel.tls-info-panel-overlay` | close `button.tls-panel__close-btn`; `[data-testid=tls-info-row-derived-status]`, `[data-testid=tls-info-row-inventory-status]`; toggles "Active Faults / תקלות פעילות", "More Info / מידע נוסף"; `Create event` button | on TLS (layer 5) feature click | gate `features.datahub` (Nati **on**); data from TLS/datahub (`cameras/services/tls.service.ts` GET `tls/{id}` swagger tls.getTlsById R) |
| Totem layer | `app-totem-layer` | | | | `OnlyEntityLayers && totemEntityEnabled` ⇒ **off for Nati** (`shared/utils/totems-feature-policy.ts`) |
| Map toolbar (`arcgis-map/components/map-toolbar/*`) | buttons `.map-toolbar-btn` with bg-image `/assets/map/no-bg/{id}.png`, title MAPTOOLS.TOOLS.{title} (Event "Create event / יצירת אירוע", 4 "Create site", 8 "Create placemark", search_sensors "Search sensors / חיפוש חיישנים", SYSTEM_CLEAR "Clear map / נקה מפה", CUSTOM_POINT/POLYGON/POLYLINE/CIRCLE/RECTANGLE) | — | — | **`<app-map-toolbar>` is not referenced in any template in this branch ⇒ not rendered** (dead code; inferred) | — |

### 7.2 Map layers panel — `maps/components/map-layers-panel/map-layers-panel.component.html`
| Control | Selector | i18n | Action |
|---|---|---|---|
| Search layers | `input.layers-panel__search-input` | MAP.SEARCH "Search layers / חיפוש שכבות" | filter list |
| Layer row (checkbox) | `.layers-panel__row[role=checkbox][aria-checked]`, label `.layers-panel__label`; spinner when loading | layer `labelKey` or ArcGIS title | toggle visibility |
| Group header | `.layers-panel__group-header[role=button][aria-expanded]` + group checkbox `.layers-panel__checkbox[role=checkbox]` | e.g. MAP.EVENTS_GROUP "Events / אירועים" | expand / check all in group |
| Select all | `button.layers-panel__select-all` | MAP.SELECT_ALL "Select all / בחר הכל" | |
| Reset | `button.layers-panel__clear` | MAP.RESET "Reset / איפוס" | |
Persistence: `localStorage` key = user name (`map-layers-panel.component.ts:234,267`; `map-layers-list.component.ts:224`) — **client-only, no BFF write**.

Layer catalogue (from `assets/config/map-layers.config.json` + ArcGIS web map; Geonet ids in `events/domain/map.helper.ts:34-80`):
| id | Layer (he → en) | Context-menu actions (`layerActions`) |
|---|---|---|
| 0 | קטעי כביש לפי תחום אחריות — Road sections by responsibility | Create event, Info |
| 1 | שותצים מנהרות 531 — Tunnel partners 531 | Create event, Info |
| 2 | מערכות CTMS שותצים מנהרות — CTMS tunnel systems | Create event, Info |
| 3 | מרכזיית תאורה — Lighting exchange | Create event, Info |
| 4 | Cameras (config title "Cameras"; popupFields Camera ID, Status, Health State, Model, Address, IP, SAP ID, Description, FL Name, Road Number, From KM, Merhav, Ezor, From X/Y, SharePoint URL, Authority) | **Create event, Info, View feed, Add to grid** |
| 5 | TLS.TITLE "Traffic light control / מרכזיית רמזורים" (TLS feature layer; fields tls_id, status_code, tech_num, SAP_ID…) | Create event, Info |
| 6 | גינות — Gardens | Create event, Info |
| 7–16, 19–30 | 7 Junctions/interchanges, 8 Settlements, 9 Netivei Israel projects, 10 KM stones, 11 Maintenance areas, 12 Maintenance zones, 13 Waze accidents, 14 Real-time speeds, 15 Traffic disturbances, 16 Fleet last location, 19 Decell jams, 20 Decell exceptional jams, 21 Gas stations, 22 Bridges, 23 Patrol routes, 24 Waze car stopped, 25 Totems, 26-30 (unnamed) | Info only (`[1,1]`) |
| 17, 18 | 17 Electronic signs, 18 Variable public-transport signs | Create event, Info |
| events-critical / events-high / events-medium-low-verylow | MAP.SEV_CRITICAL "Critical / קריטית", MAP.SEV_HIGH "High / גבוהה", MAP.SEV_MEDIUM_LOW_VERYLOW "Medium, low and very low / בינונית, נמוכה ונמוכה מאוד" (group "Events"); `eventsMap.enabled=true` | events layers (POST `events/map` index.js → eventController.getEventsForMap, R; events agent) |

### 7.3 Map context menu (right-click) — `arcgis-map/components/map-context-menu/map-context-menu.component.html` / `.ts`
States: **NoObjects** (empty map) → header `assets/icons/pin.svg` "Pin" + [Create event, Info]; **HasOneObject** → header = object title + actions per `layerActions`; **HasManyObjects** → MAP_CONTEXT_MENU.MULTI_OBJECT_TITLE "Choose object / בחר אובייקט" p-accordion grouped by layer, each item with layer icon; right-click item opens nested menu. Rows: `.action-wrapper` (img + span), selectors `.wrapper .actions-wrapper .action-wrapper`.
| Action id | Icon | Key → en / he | What it does | BFF |
|---|---|---|---|---|
| 0 | `assets/icons/plus.svg` (update mode: `assets/icons/edit.svg`) | MAPTOOLS.MENUS.CREATE_EVENT "Create event / צור אירוע" (in event-view map: UPDATE_EVENT "Update event / עדכן אירוע") | opens Create Event prefilled with location/object attributes (+ nearby cameras) | none until event saved (POST `events` — events agent) |
| 1 | `assets/icons/info-camera-map.svg` | MAPTOOLS.MENUS.INFO "Info / מידע" | opens Object Info dialog (§7.4) | R |
| 2 | `assets/icons/live-camera-map.svg` | MAPTOOLS.MENUS.VIEW_FEED "View feed / צפה במצלמה" | open floating live video (if camera not already displayed; else toast) | VMS token POST `vmss/token` (vms.VmsToken) |
| 3 | `assets/icons/add-to-grid-map.svg` | MAPTOOLS.MENUS.ADD_CAMERA_TO_GRID "Add to grid / הוסף לרשת" | add camera to video grid (cross-module) | POST `cross-module/browser/locate-cameras-in-video-workspace` (W-signal) (inferred) |
| 100-103 (totems only; off for Nati) | info-camera-map.svg / plus.svg / map.svg / figma/video.svg | TOTEM_CONTEXT_MENU.INFO_PANEL "Information", CREATE_EVENT, LOCATE_ON_MAP "Locate on map / אתר על המפה", LOAD_ALL_CAMERAS "Load all cameras in video / טען את כל המצלמות" | | |
Multi-object layer icons (`map-context-menu.component.ts:340-365`): layer 0 `road-context-menu.svg`, 3 `lighting-context-menu.svg`, 4 & totems `camera-context-menu.svg`, 5 `traffic-context-menu.svg`, 17 `signs-context-menu.svg`, 6 `gardens-context-menu.svg`, 1/2 `531-context-menu.svg`, 18 `transport-signs-context-menu.svg` (all `assets/icons/`).

### 7.4 Popups / dialogs
Popup action list rendered by `base-popup-menu` (label MAPTOOLS.MENUS.{ACTION}).
| Popup (dir under `arcgis-map/components/`) | Trigger | Actions / content | Notes |
|---|---|---|---|
| event-popup | drawn event point (tool) | CREATE_EVENT "Create event", PICK_EVENT_LOCATION "Pick event location / בחר מיקום אירוע", DELETE_GRAPHIC "Delete graphic / מחק גרפיקה"; shows MAPTOOLS.COORDINATES | toolbar not rendered ⇒ mostly reachable from event create/edit maps (inferred) |
| site-popup | site geometry | PICK_SITE_LOCATION, CREATE_SITE "Create site / צור אתר", VIEW_SITE_DETAILS, DELETE_GRAPHIC | create site → POST `geo/sites` (index.js geoController.createSite, W) |
| placemark-popup | placemark | PICK_PLACEMARK_LOCATION, CREATE_PLACEMARK, VIEW_PLACEMARK_DETAILS, DELETE_GRAPHIC | |
| transportation-popup | transportation feature | shows description, coords, MAPTOOLS.DATA; CREATE_EVENT, DELETE_GRAPHIC | |
| common-popup | generic feature / event graphic | title, parent/child event hierarchy buttons (`button.event-hierarchy-graphic-box` → open event), actions (UPDATE_EVENT in event view, DELETE_GRAPHIC), accordion ESRI_POPUP.OTHER_FIELDS | |
| multi-common-popup | click with several features | `button.map-toolbar-btn` UPDATE_EVENT_FROM_LOCATION "Update event from location / עדכן אירוע ע''ב דקירה" or CREATE_EVENT_FROM_LOCATION "Create event from location / צור אירוע ע''ב דקירה"; list of objects | |
| radius-popup | radius pick (search_sensors tool) | title GEO.RADIUS_POPUP.TITLE "Radius / רדיוס"; links GEO.EVENTS_IN_RADIUS "Show events in radius" (he untranslated), GEO.ACTION_SENSORS_IN_RADIUS "Show sensors in radius / הצג חיישנים ברדיוס" | GET `events/by-radius` (events.getEventsByRadius), GET `sensors/by-radius` (cameras.getSensorsByRadius) R (`maps/services/map-search.service.ts:43,72`) |
| sensor-popup / zone-popup | sensor / zone | debug-ish: name, coordinates, raw JSON / "Options Menu" placeholder | unfinished UI (inferred) |
| object-info-dialog (`object-info-dialog.component.html`) | Info action | p-dialog header=title; OBJECT_INFO_DIALOG.NAME "Name / שם", DESC "Description / תיאור", sections; buttons `MAPTOOLS.MENUS.VIEW_EVENT_DETAILS` "View event details" (event objects) / `MAPTOOLS.MENUS.CREATE_EVENT` (camera); totem variant "Load all cameras" (`pi pi-video`) | geonet name lookup GET `geonet/equipment/{id}` (geonet.nameByEquipment) R |
| map-floating-videos (`map-floating-videos.component.html`) | View feed | up to `maxFloatingCameras`=3 draggable p-dialogs (`.video-dialog`): header buttons close `pi pi-times`, minimize `pi pi-minus`, open-in-new-screen `img.new-screen` (`assets/icons/new-screen.svg`); bottom tabs `.tabs .tab` (camera / PTZ icon, name, close `pi pi-times`) | player as §8.4; localStorage |
| map-entity-tooltip | hover | `.map-entity-tooltip__title` | client |

---
## 8. Cameras / Videos
Cameras widget → `cameras/components/cameras-container` → (perm) `app-cameras` page (`cameras/components/cameras-page/cameras.component.html`) else CAMERAS.HAVE_NOT_CAMERA_PERMISSIONS.

### 8.1 Camera list (tree) — `cameras/components/cameras-search-picker/cameras-search-picker.component.html`
| Control | Icon | Selector | Key → en / he | Action | BFF |
|---|---|---|---|---|---|
| Tree header title | — | `.tree-title` | CAMERAS.TREE.ALL_CAMERAS "All cameras ({{count}}) / כל המצלמות" | | |
| Hide list | `pi pi-angle-double-left` | tree header button (title/aria CAMERAS.HIDE_LIST "Hide cameras / הסתר מצלמות") | | collapse list | |
| Show list | `pi pi-angle-double-right` | `[data-testid=btn-cameras-show-list]` | CAMERAS.SHOW_LIST "Show cameras / הצג מצלמות" | expand | |
| Search | — | `#cameras_filterquery` (`input.video-search-input`) placeholder CAMERAS.TREE.SEARCH_PLACEHOLDER "Search cameras... / חיפוש מצלמות..." | | debounce search | GET `cameras/search` (swagger cameras.getCameras) R |
| Clear search | `pi pi-times` | aria-label CAMERAS.CLEAR_SEARCH "Clear search / נקה חיפוש" | | | |
| Status legend | (button) | `app-camera-status-legend button` aria/pTooltip CAMERAS.STATUS_LEGEND.TITLE "Camera Status / סטטוס מצלמה" | | legend popover `.legend-panel[role=dialog]` | |
| Group folder | `pi pi-folder` / `pi pi-folder-open`, chevron `pi pi-chevron-right/down`; Favourites group `pi pi-star-fill` | `.folder-item-text[title=GroupName]` | | load group | GET `cameras/groups` (getCamerasGroups), GET `cameras/groups/{id}` (getCamerasByGroupId) R |
| Load more | `pi pi-angle-down` | button text CAMERAS.LOAD_MORE "Load more cameras / טען עוד מצלמות" | | paging | R |
| Resizer | — | `.camera-list-resizer[role=separator]` | | width | local |
| List right-click (p-contextMenu) | `pi pi-pencil` | | SYSTEM.BUTTONS.CREATE_EVENT_FROM_CAMERA "Create event / צור אירוע" | open Create Event from camera | events |
| ↳ totem items (hidden, totems off) | `pi pi-camera`; `.locate-on-map` | | SYSTEM.BUTTONS.LOAD_ALL_CAMERAS; CAMERA_CONTEXT.LOCATE_ON_MAP | | |

Camera item (`cameras/components/camera-item/camera-item.component.html`, selector `app-sensor-item`):
| Interaction | Selector | Action | BFF |
|---|---|---|---|
| click | `[data-testid=camera-item-{UnitId}]` (`.camera-item`, `.selected`) | select for routing preview (shows banner/pane indicator where it will load) | — |
| double-click | same | add camera to grid (next free slot / replace oldest); if already shown in another window ⇒ redirect | WS/cross-module |
| drag (cdkDrag) to pane | same | load into specific pane | — |
| type icon | `.camera-icon` / `.camera-ptz-icon` | fixed vs PTZ | |
| favourite star | `.star-empty-icon` (title "Add to favorites") / `.star-full-icon` (title "Remove from favorites") | toggle favourite | **POST `users/favorites/camera`** (users.addFavoriteCamera, W) / **DELETE `users/favorites/camera/{id}`** (removeFavoriteCamera, W) (`cameras/services/favorite.service.ts:16,31`) |
| health chip | `app-camera-health-chip` | CAMERAS.HEALTH.* : OPERATIONAL "Operational / תקינה", VIEWING_ISSUE "Online — viewing issue / מחוברת — בעיית צפייה", NOT_RECORDING "Online — not recording / מחוברת — לא מקליטה", MALFUNCTIONING "Malfunctioning / תקולה", OFFLINE "Offline / לא מחוברת", UNRECOGNIZED "Unrecognized / לא מזוהה" (`cameras/utils/camera-health-chip.utils.ts`) | statuses GET `sensors/statuses` (cameras.getSensorsStatuses) R |
| right-click | `app-camera-context-menu` | CAMERA_CONTEXT.LOCATE_ON_MAP "Locate on map / אתר על המפה" (`.locate-on-map`) → cross-module locate | POST `cross-module/browser/locate-entity-on-map` (W-signal) |

### 8.2 Grid & grid bar
| Control | Icon | Selector | Key → en / he | Action | R/W |
|---|---|---|---|---|---|
| Fast layout buttons (projected to topbar) | `videoLayout.iconSrc` (`assets/icons/figma/one-camera.svg`, `two-cameras`, … `six-cameras`, `layout_*.svg`) (inferred mapping) | `button.video-layout-btn` (`.active`) | — | switch grid layout | local + last-workspace snapshot PUT `users/video-workspace` (W) |
| Grid chip N | — | `[data-testid=btn-grid-bar-layout-{cells}]` (`.grid-chip`) | label CAMERAS.GRID_BAR.LABEL "Grid: / גריד:" | quick grid size | W (snapshot) |
| Occupancy | — | `.grid-occupancy` "x/y" | | | |
| Grid configuration | `pi pi-th-large` | `[data-testid=btn-grid-bar-grid-config]` | CAMERAS.GRID_CONFIG.TITLE "Grid Configuration / תצורת רשת" | modal: PREDEFINED tab, NUMBER_OF_CAMERAS dropdown, AVAILABLE_LAYOUTS (1x…2x4…, names CAMERAS.GRID_CONFIG.LAYOUTS.*), close `button.close-btn` | W (snapshot) |
| Saved views | `pi pi-eye` | `[data-testid=btn-grid-bar-saved-views]` (also `[data-testid=btn-saved-views-open-drawer]` in fast-grids) | CAMERAS.SAVED_VIEWS.OPEN_DRAWER "Open saved views / פתח תצוגות שמורות" | drawer §8.5 | |
| Open grid in window | `pi pi-external-link` | `[data-testid=btn-grid-bar-open-in-window]` `[data-action=open-grid-in-window]` | CAMERAS.GRID_BAR.OPEN_IN_WINDOW "Open grid in a new window / פתח את הגריד בחלון חדש" | new browser window | POST `saved-views/window-open` (audit, W) (inferred) |
| Active pill | — | `.active-pill` | CAMERAS.GRID_BAR.ACTIVE "Active · loads land here / פעיל · טעינות נוחתות כאן" | | |
| Pane overlay remove | (×) | `[data-testid=btn-camera-pane-remove-{i}]` aria CAMERA_CONTEXT.REMOVE_CAMERA "Remove camera / הסר מצלמה" | | remove from pane | W snapshot |
| Pane fullscreen | | `[data-testid=btn-camera-pane-fullscreen-{i}]` aria CAMERAS.GRID.FULLSCREEN "Full screen / מסך מלא" | | maximize pane | |
| Unavailable pane | | `[data-testid=btn-camera-pane-choose-another-{i}]` CAMERAS.RESTORE.CHOOSE_ANOTHER "Choose another camera / בחר מצלמה אחרת" | | | |
| Load-target picker dialog | | `[data-testid=btn-load-target-picker-candidate-{gridId|workspaceId}]`, `[data-testid=btn-load-target-picker-cancel]`; title CAMERAS.LOAD_TARGET_PICKER.TITLE "Choose where to load this camera / בחר היכן לטעון את המצלמה הזו" | | choose window/grid | cross-module |
| Routing preview banner | | `[data-testid=btn-routing-preview-change-target]` CAMERAS.ROUTING_PREVIEW.BANNER.CHANGE | | change target pane | |
Empty pane shows CAMERAS.GRID.EMPTY_SLOT / SLOT n; legacy grid empty pane `.dropcell h2` = index.

### 8.3 Player controls (ICON LEGEND) — `videos/components/player/player.component.html`
Header: `assets/icons/cal.svg` (time), `assets/icons/locat.svg` (location), camera name `.responsive-text[title]`, type icon, health label. Alert `.locked-camera-alert` CAMERAS.CAMERA_IN_USE "This Camera is in use by another user / מצלמה זו נמצאת בשימוש על ידי משתמש אחר".
| Control | Icon | Selector | Tooltip | Action | BFF |
|---|---|---|---|---|---|
| Fullscreen | `assets/icons/fs.svg` / `expand-in.svg` | `.controls .control-icon` (1st) | — | toggle fullscreen | |
| Snapshot | `assets/icons/figma/camera-snapshot.svg` | `[data-testid=btn-watermark-take-snapshot]` | — | download watermarked snapshot | watermark context GET `watermark/context` (index.js, R) (inferred) |
| Zoom out / in | `assets/icons/search-minus.svg` / `search-plus.svg` | `.control-icon` (`.disabled` if PTZ unsupported; wrapper pTooltip CAMERAS.CONTROL_NOT_SUPPORTED "Not supported by this camera's system / לא נתמך על ידי מערכת המצלמה הזו") | | PTZ zoom (enter PTZ mode 10 s) | **POST `cameras/ptz/lock/{id}`** (cameras.lockPtzCamera, **W**) on any PTZ action; **POST `cameras/ptz/unlock/{id}`** (W) on release (`cameras/services/cameras.service.ts:1151,1183`; `player.component.ts:936-955`) |
| PTZ presets | `assets/icons/pin.svg` (`.presets-control`) title CAMERAS.PTZ_PRESETS "PTZ presets / עדיפויות PTZ" | list `li` per preset; empty CAMERAS.NO_PTZ_PRESETS | | go to preset | GET `cameras/{id}/ptz/presets` (R), **POST `cameras/{id}/ptz/presets/{preset}/goto`** (W), GET `cameras/{id}/ptz/capabilities` (R) |
| Pan/tilt | drag on `.camera-holder` (pointerdown/move), wheel = zoom, keyboard +/- & arrows | `.camera-holder.camera-{i}` `[data-index][data-grid-id]` | | `webPlayer.startPanTilt` | PTZ lock as above |
| Control entity | — | — | — | who controls camera | GET `camera/{id}/control-entity` (R) |
| Stream token | — | — | — | | **POST `vmss/token`** (vms.VmsToken) |
Player right-click (`videos/components/player-context-menu`): CAMERA_CONTEXT.LIVE "Live / שידור חי" (`.live`), FAST_PLAYBACK "Fast playback / פלייבק מהיר" (`.fast-playback`), CUSTOM_PLAYBACK "Custom playback / פלייבק מותאם אישית" (`.custom-playback`), REMOVE_CAMERA (`.minus-circle`), ADD_BOOKMARK (`.bookmark`; requires perm Video+Bookmark **and** `video.bookmarks` ⇒ **hidden for Nati**). Playback bar: `assets/icons/playback-forward.svg`, `playback-back.svg`, `playback-play.svg`/`playback-pause.svg`. Custom playback dialog: header CUSTOM_PLAYBACK.TITLE, date range / start / end time, Cancel (EVENTS.LOGS.CANCEL) / Apply (CUSTOM_PLAYBACK.APPLY "Apply / החל").

### 8.4 Saved views (cameras grid) — `saved-views/`
Endpoints (swagger → controllers/saved-views.js): GET `saved-views` (R), GET `saved-views/{id}` (R), **POST `saved-views`** (W), **PUT `saved-views/{id}`** (W: rename/edit/update-to-current), **DELETE `saved-views/{id}`** (W), POST `saved-views/window-open` (W audit). Last grid arrangement auto-persisted: GET/PUT `users/video-workspace`, POST `users/video-workspace/restore-audit` (controllers/video-workspace.js) (`saved-views/services/video-workspace.service.ts:42-62`).
| Control | Selector | i18n en / he |
|---|---|---|
| Drawer title / close | `#saved-views-title`; `[data-testid=btn-saved-views-close]` | CAMERAS.SAVED_VIEWS.TITLE "Saved Views / תצוגות שמורות" |
| Save current view | `[data-testid=btn-saved-views-save-current]` | SAVE_CURRENT "Save current view / שמור תצוגה נוכחית" |
| Scope filters | `[data-testid=btn-saved-views-filter-{All|Organization|SpecificRoles|Personal}]` | FILTERS: All/הכל, Organization/ארגון, Roles/תפקידים, Personal/אישי |
| Row | `[data-testid=saved-views-row-{id}]`; buttons `[data-testid=btn-saved-views-row-{open|openInWindow|updateToCurrent|rename|edit|delete}]`; rename input `[data-testid=saved-views-rename-input]` | ACTIONS: Open/פתח, New window/חלון חדש, Update to current arrangement/עדכן לסידור הנוכחי, Rename/שנה שם, Edit/ערוך, Delete/מחק (manage buttons only when user can manage) |
| Form dialog | `[data-testid=saved-views-name-input]` (formControlName=`name`), radios `[data-testid=saved-views-scope-radio-{scope}]` (formControlName=`visibilityScope`), roles `[data-testid=saved-views-roles-select]` (formControlName=`roleIds`), `[data-testid=btn-saved-views-form-cancel]`, `[data-testid=btn-saved-views-form-save]` | FORM.* |
| Delete dialog | `[data-testid=btn-saved-views-delete-cancel]`, `[data-testid=btn-saved-views-delete-confirm]` | DELETE.* |
| Error retry | `[data-testid=btn-saved-views-retry]` | ERROR.RETRY |

### 8.5 Other camera/totem endpoints referenced
GET `cameras/map/layer` (camerasMapLayer), GET `cameras/by-unit-ids`, GET `cameras/{camera_type}`, GET `camera/{id}`, GET `prepare-vms` (vms.prepareVMS), GET `cameras-historic` (index.js reportsController.getCamerasHistoric). TLS service: GET `tls/all`, `tls/{id}`, `tls/count/size`; **PUT `tls/{id}`, DELETE `tls/{id}`, DELETE `tls/reset/cache`** (admin usage, W). Totems (`totems/services/totems.service.ts`): GET `totems`, `totem/{id}`, `totems/groups`, `totem/{id}/cameras`, `totems/search`, POST `geo/totems/delta`, GET `geo/totems` — **all inactive for Nati** (`totemEntityEnabled=false`).

---
## 9. Reports — `reports/` (navbar "Reports")
Gate: `features.DownloadSystemReports` (**Nati on**) && perm Report+Access. Modal `reports/components/report-modal/report-modal.component.html`: title REPORTS.TITLE "Generate Report / הפקת דוח", close `button.close-btn[aria-label="Close modal"]`, type `select[aria-label="Select report type"]` placeholder "Choose report type / בחר סוג דוח", start/end date inputs `[aria-label="Start date"]`/`[aria-label="End date"]` → calendar popup (`.calendar-popup`, apply `button.calendar-popup-btn` REPORTS.CALENDAR-POPUP.APPLY-BUTTON), Cancel `button.btn.cancel` "Cancel / ביטול", Execute `button.btn.save` REPORTS.EXECUTE-BUTTON "Execute Report / הפעל דוח" (disabled until valid). Export runs in background (`app-background-downloads-panel`), output XLSX/PDF generated client-side (`excel-export.service.ts`, `pdf-export.service.ts`) — **all READ**.
| Report (id, icon) | en / he | Date range | Data source BFF (R) |
|---|---|---|---|
| zones `pi pi-globe` | Zones / אזורים | no | GET `geo/zones` (geo.getZones) |
| users `pi pi-users` | Users / משתמשים | no | GET `tenants/users` (tenants.getTenantsUsers) |
| cameras `pi pi-sliders-h` | Totem & Cameras Health - Snapshot / בריאות טוטמים ומצלמות - תמונת מצב | no | VMS + cameras (GET `prepare-vms`, `cameras/*`) |
| cameras-historic `pi pi-calendar-clock` | Totem & Cameras Health - History / … - היסטוריה | yes | GET `cameras-historic` (index.js reportsController) |
| audit `pi pi-list` | Audit Logs / יומני ביקורת | yes | GET `audittrail` (index.js auditController.getAuditTrail) |
| orgRoles `pi pi-building` | Organization & Roles / ארגונים ותפקידים | no | GET `tenants/organizations` |
| orgUsers `pi pi-building` | Users & Organizations - Snapshot / משתמשים וארגונים - תמונת מצב | no | GET `tenants/organizations` + `tenants/users` |
| tenants `pi pi-sitemap` | Tenants / מנהלים | no | GET `tenants` |
| events `pi pi-calendar` | Events History / היסטוריית אירועים | yes | events fetch (events agent) |
(`reports/config/report-menu.config.ts:40-220`)

---
## 10. Quick Playwright selector cheat-sheet
Login: `#email`, `#password`, `#rememberMe`, `#loginFormBtnLocal`; org: `#orgl` / `p-dropdown[name=organizations]`, `form.app-org-form button[type=submit]`.
Navbar: `button.navbar-sidebar-toggle`, `[data-testid=btn-navbar-create-event]`, `[data-testid=navbar-language-trigger]` + `[data-automationid=navbar-language-option-he|en]`, `[data-testid=btn-navbar-version-info]`, `[data-testid=navbar-reports-link]`, `[data-testid=navbar-role-dropdown]`, `[data-testid=navbar-user-avatar]`.
Sidebar: `[data-testid=sidebar-menu-dashboard]`, `[data-testid=sidebar-workspace-<name>]`, `[data-testid=sidebar-menu-settings]`, `button.sidebar-section-add-btn`, `#theme-switcher`, `[data-testid=sidebar-logout-btn]`.
Workspace/layout: `#workspace_name`, `#workspace_icon`, `[inputId=workspace_color]`, `.app-workspace-config-menu button`, `p-inputSwitch` in `.app-workspace-page-header`, `.app-area-widget-menu button`, `button.app-workspace-layout-area-add-widget`; widget wizard radios `#widget_size_md` etc.
Map: `.map-container[data-uniqid]`, `#mapbox`, `cscore-search-widget`, `button.map-basemap-button`, `button.layers-panel__trigger`, `.layers-panel__row`, `.device-layers-container .icon-box`, `.responder-layers-container .icon-box`, `.wrapper .action-wrapper` (context menu).
Cameras: `#cameras_filterquery`, `[data-testid^=camera-item-]`, `[data-testid^=btn-grid-bar-]`, `[data-testid^=btn-camera-pane-]`, `[data-testid=btn-watermark-take-snapshot]`, `.presets-control`, `[data-testid^=btn-saved-views-]`.

## 11. Notable findings / QA risks
1. Map toolbar component exists (create event/site/placemark/sensors/clear) but `<app-map-toolbar>` isn't used in any template ⇒ not reachable (inferred dead code).
2. Sidebar "Add Widget" section's "+" actually opens **Create Workspace** wizard (label/behavior mismatch).
3. Sidebar "Settings" → `/k1admin`; legacy `/settings` (services/areas JSON upload, a WRITE) is URL-only and uses a hard-coded relative upload URL `api/v1/config/...`.
4. Responder fast-layer icons vs ids look swapped for ids 16/23 (routes vs last-location) (inferred).
5. Device/responder fast layers have no tooltip/aria labels (a11y + test-selector gap; only positional selectors).
6. `GEO.EVENTS_IN_RADIUS` and `SYSTEM.BUTTONS.LOAD_ALL_CAMERAS`, `SYSTEM.BUTTONS.UPDATE` have English text in he.json; `MAPTOOLS.POPUPS_GEO_TITLES.CONTEXT_MENU_TITLE` untranslated in he.
7. sensor-popup / zone-popup render raw JSON / "Options Menu" placeholder.
8. Language/theme/sidebar prefs POST `users/settings` and silently fall back to local on API failure (`settings/services/settings.service.ts:97-105`).
9. PTZ lock (`cameras/ptz/lock`) is triggered by any zoom/pan/key action; conflicting user sees "Camera in use" alert.
10. Map layer visibility is localStorage-only (per user name), not server-persisted.

---
# PART E: Admin module (/k1admin) and permission model

# K1 classic WC (release-3.1.1), Admin module (/k1admin) and app-wide permission model

Source: code only. Paths are relative to `WC/app/modules` unless prefixed `BFF:`. All HTTP goes through ApiService with base `/api/v1/`. BFF routes are mostly **swagger-routed** (`BFF:app/apidocs/swagger.json` -> `x-swagger-router-controller` -> `BFF:app/controllers/<ctrl>.js`). Only watermark (and events/geo/objects) live in `BFF:app/routes/index.js`. Every swagger route has `Bearer token` security (`auth.verifyBearerToken`), which checks authentication only. Server-side permission checks exist only where the table says `assertPermission*` (`BFF:app/utils/assert-permission.js`, which checks `{Entity,Action}` on the UserLogin doc and returns 403 "Insufficient permissions"; the `Audited` variant also emits a `denied_<event>` audit). **No** BFF permission check exists for users, roles, orgs, permissions, sensors, datahub, or watermark, so those depend on C-Insight upstream (inferred).

Nati config (`assets/project-config/project-config.Nati.json`): `features.adminModule=true`, `datahub=true`, `totemEntityEnabled=false`, `video.bookmarks=false`, `navbar.enableMonitoring=false`, `DownloadSystemReports=true`.

---

## 1. Permission model (app-wide)

### 1.1 Definitions
- `EnumPermissionAction`, `EnumPermissionEntity`, `Permissions` (`.entities` / `.actions`), `Permission`, `InlinePermission` are imported from **`domain/permissions.types`**. This is a path-mapped lib that is **NOT in the extracted copy**, and neither are tsconfig or package.json, so the enum source can't be read. The key lists below are **every key referenced anywhere in WC src** (complete for what the UI uses; the enum may have more).
- Permission object = `{ Entity: string, Action: string }`. The user's list comes from C-Insight at login (`authService.permissions`). The BFF stores it on `UserLogin.Permissions`.

| Kind | Keys referenced in WC |
|---|---|
| **EnumPermissionAction** | Access, Add, Bookmark, Delete, Edit, ExportDetection, Joystick, LoadModule, ManageSavedViews, Update, UpdateField, View, ViewDetection |
| **Permissions.actions** (same enum, used in templates) | Access, Close, Create, Delete, Edit, Handle, LoadModule, Login, Update, UpdateField, View, ViewDetection |
| **=> union of Actions** | Access, Add, Bookmark, Close, Create, Delete, Edit, ExportDetection, Handle, Joystick, LoadModule, Login, ManageSavedViews, Update, UpdateField, View, ViewDetection (17) |
| **EnumPermissionEntity** | Administration, Cameras, Events, M5Dispatch, Management, Object, Organizations, PatrolDispatch, Permissions, Reminder, Report, Roles, Site, USAP, Users, VMS, Video, YasamDispatch |
| **Permissions.entities** | CC, Cameras, Events, Management, Organizations, Permissions, Tls, User, Users, VMS |
| **=> union of Entities** | Administration, CC, Cameras, Events, M5Dispatch, Management, Object, Organizations, PatrolDispatch, Permissions, Reminder, Report, Roles, Site, Tls, USAP, User, Users, VMS, Video, YasamDispatch (21) |
| String literals seen | `"USAP"` (role-form.ts:350 comment), `'Video'`/`'Bookmark'` (specs). BFF uses `"Cameras"`, `"VMS"`, `"Management"`, `"Access"`, `"Edit"`, `"LoadModule"`, so the enum values equal the key names (inferred). |
| Permission-matrix entity labels | `admin/components/permissions/permissions-table/permissions-table.component.ts:440` `labelMap()` → i18n `PERMISSIONS-TABLE.ENTITY.{VIDEO,ADMINISTRATION,EVENTS,USERS,ROLES,ORGANIZATIONS,CAMERAS,PERMISSIONS,VMS,MANAGEMENT}`. Other entities show the raw name. |
| Unit (camera) control levels | `UnitControlLevel` (BFF:app/constants/unit-control-level.js): None, Indication, RestrictedRead, Read, ReadAndSettings, FullControl (priority 1..6; numeric 0,5,9,...) |

### 1.2 Mechanisms
| Item | File:line | Behaviour |
|---|---|---|
| `AuthService.hasPermission(p \| p[])` | auth/services/auth.service.ts:405 | **AND** of all given perms. Returns false if the user has no permissions. |
| `*appHasPermission` directive (standalone) | auth/directives/has-permission.directive.ts:8-59 | Input is `[Entity, Action]` (note the order: **Entity first**) or `[[E,A],[E,A]]`. Removes the element from the DOM (not disabled). Re-evaluates on `AuthActions.logined`. Quirk: a flat `[E,A]` pushes the same perm twice (harmless). |
| `*appOwnerOnly` directive | auth/directives/owner-only.directive.ts | Renders only if `id === current User.Id`. |
| `AuthAdminGuard` | auth/guards/auth-admin.guard.ts:10-80 | (1) If `features.adminModule` is false: toast `TOAST-MESSAGE.WARN.MODULE-DISABLED` ("This Module Is Disabled" / "מודול זה מושבת"), redirect `/dashboard`. (2) If `route.data.required` is empty: allow. (3) If `hasPermission(required)` is false: toast `TOAST-MESSAGE.ERROR.UNAUTHORIZED` ("This User Is Not Authorized For This Resource" / "משתמש זה אינו מורשה למשאב זה"), telemetry, redirect `/unauthorized`. |
| `DatahubFeatureGuard` | auth/guards/datahub-feature.guard.ts | If `isFeatureEnabled('datahub')` is false: `router.navigate(['/admin'])`. **Bug candidate:** this goes to `/admin`, not `/k1admin` (ADMIN_ROOT_URL = `/k1admin`, root/root-routing.module.ts:6-7). |
| Other guards | auth/guards/{auth,auth-login,auth-organization,auth-saml,private-zone}.guard.ts | Authentication or login only. No Entity/Action checks. |
| Hard-coded role names | none found | No `Operator`/`Admin`/`Supervisor` role-name checks in WC. The legacy BFF `/admin` pages treat `IsAdmin` as `Management:Access` (BFF:app/controllers/admin.js:193-207). |
| Telemetry perm context | admin/services/admin-telemetry.service.ts:169-183 | `const {hasPermission}=this.auth` detaches `this`, so every flag is always false (bug candidate, telemetry only). |

### 1.3 Where permissions hide UI **outside admin**
| File:line | Permission (Entity:Action) | What is hidden / changed |
|---|---|---|
| navbar/components/navbar/navbar.component.html:119 | Events:Create | Navbar **Create Event** button (`data-testid="btn-navbar-create-event"`) |
| navbar/.../navbar.component.html:207 | User:Login | User-menu **Operator Manual** item (`NAVBAR.OPERATOR_MANUAL`) |
| navbar/.../navbar.component.html:222 | Management:Access | User-menu **Admin Manual** item (`NAVBAR.ADMIN_MANUAL`) |
| navbar/.../navbar.component.html:257 | Management:Access | **Monitor System** link (`data-testid="navbar-monitor-link"`, opens `config.monitorPanelUrl`) |
| navbar/.../navbar.component.html:274 | Management:Access | **Admin Panel** link (`data-testid="navbar-admin-link"`) opens the **legacy BFF `/admin`** in a new tab (`adminPanelUrl` or `<api origin>/admin`), not /k1admin |
| navbar/.../navbar.component.html:351, :366 | Management:Access | Same Monitor and Admin items in the hamburger (compact) menu |
| navbar/.../navbar.component.ts:353 (+html:249,345) | Report:Access (+ feature `DownloadSystemReports`) | Download system reports button |
| sidebar/components/sidebar/sidebar.component.html:133 | Management:LoadModule (+ `isAdminModuleEnabled()`) | Sidebar **Settings/Admin** item (menu item id `'9'`, routerLink to /k1admin, `data-testid="sidebar-menu-<label>"`) |
| events/components/event-details/event-details.component.html:310 | Events:Handle | **HANDLE** button (pi-lock) in event footer |
| event-details.component.html:386 | Events:Update | **EDIT** button |
| event-details.component.html:404 | Events:Close | **CLOSE EVENT** button (p-button-danger) |
| event-details.component.html:424 | Events:UpdateField | **SAVE** button (edit mode) |
| event-details.component.html:446 | Events:Update | **CREATE CHILD EVENT** button |
| event-details.component.ts:126 `canBeUpdated` | Events:UpdateField | Field-level editability of the event form |
| event-details.component.ts:954 | Object:Access | **Objects** tab is omitted from the event tabs (`buildEditTabs({hasObjectsAccess})`) |
| events/.../detection-actions/detection-actions.component.html:4, :11 | Events:ViewDetection | Detection **play video** (`.btn-play`) and **folder** (`.btn-folder`) buttons |
| events/components/controls/event-reminder/event-reminder.component.ts:245/257/269 (html:39/19/10) | Reminder:Add / Reminder:Update / Reminder:Delete | Reminder form (add), **edit** button, **remove** button (img `remove-riminder-btn.svg`) |
| events/.../event-details-properties/event-details-properties.component.ts:354-372 (html:18) | Reminder:Add (create mode) / Reminder:View (view/edit) | Whole reminder block in event properties |
| events/components/events-objects-search/events-objects-search.component.ts:191 | Site:View | `site` entity type is removed from the objects-search entity list |
| events/components/events-table/events-table.component.ts:706, :722 (html:2, :902) | Events:LoadModule AND Events:View | Whole events table; otherwise `.no-access` panel |
| events/services/dispatch.service.ts:226-262, :1092 | YasamDispatch / PatrolDispatch(nayedet) / M5Dispatch : View & Update | Per-unit-type dispatch `permissions.{view,write}` on the unit setup. `unitTypePermissionsByRole()` returns `write` (default true), which gates assigning dispatch units of that type |
| maps/components/arcgis-map/arcgis-map.component.ts:2605 (html:115) | USAP:Access AND USAP:LoadModule | Map shows `COMMON.NO_ACCESS` ":(" panel instead of the map |
| widgets/services/widgets.service.ts:68-111 | USAP:Access+LoadModule / Events:LoadModule / Video:LoadModule+Access | Removes the **map**, **events_table**, and **cameras** widgets from the widget catalog |
| widgets/modules/widget-cameras/widget-cameras.component.ts:38 (html:1,3) | Video:LoadModule AND Video:Access | Cameras widget content, otherwise `.no-access` |
| cameras/components/camera-container/camera-container.component.ts:67 (html:1,23) | Video:LoadModule AND Video:Access | Single camera tile, otherwise `.no-access` |
| cameras/components/cameras-container/cameras-container.component.ts:180 (html:2) | Video:Access | Camera grid content |
| videos/components/player/player.component.ts:677-686 | Video:Joystick (+ camera `PermissionLevel` undefined or FullControl) | PTZ controls (`PTZPERM`) |
| videos/components/player-context-menu/player-context-menu.component.ts:82 | Video:Bookmark | **Bookmark** item in the player context menu (Nati also has `video.bookmarks=false`) |
| saved-views/components/saved-views-drawer/saved-views-drawer.component.ts:41,86 (html:38,101) | Video:ManageSavedViews | **Save current view** button (`data-testid="btn-saved-views-save-current"`) and per-view manage actions |
| workspaces/services/workspaces.service.ts:81, 180, 208, 662-680 | Video:Access | Preset workspace `CAMERAS` is filtered out. **Bug candidate:** `userVideoPerm()` filter callback (`{ ...!== ... ; }`, no `return`) returns undefined, so **all user workspaces disappear** when a user lacks Video:Access |

Admin-module UI gating is listed per page below.

---

## 2. Admin routing (`admin/admin-routing.module.ts`)
| Path (/k1admin/...) | Component | Guards / `data.required` |
|---|---|---|
| (layout) | AdminLayoutComponent | AuthAdminGuard: **Management:Access** |
| `admin-panel` | AdminPanelComponent | (parent only) |
| `users` → `users`/`roles`/`organizations` | UsersComponent → UsersTable / RoleTable / OrganizationsComponent | Users:View / Roles:View / Organizations:View |
| `users/organizations/add`, `edit/:id` | OrganizationFormComponent | Organizations:Add / Organizations:Edit |
| `cameras` | CamerasComponent | Cameras:LoadModule |
| `cameras/workflow/{upload, upload/:vmsId, choose-path/:vmsId, progress/:id}` | CamerasWorkflowLayout + ChooseVmsHover / ChooseSyncPath / CamerasProcess | `upload/:vmsId` and `choose-path/:vmsId` need **VMS:Edit**. `upload` and `progress` have no extra guard |
| `cameras/{choose-vms, create-vms, choose-vms-hover, progress-cameras/:id}` | legacy routes | none extra |
| `cameras/manage-vms` | VmsFormComponent (create) | AuthAdminGuard with **no** `required` (only the adminModule flag) |
| `cameras/manage-vms/:id` | VmsFormComponent (edit) | VMS:Edit |
| `cameras/edit/:id` | CameraEditFormComponent | Cameras:Edit |
| `cameras/:vmsId` | ChooseVmsHover | VMS:Edit |
| `system-permissions`, `resource-permissions` | PermissionsComponent / ResourcePermissionsComponent | `data.required` Permissions:LoadModule but **no `canActivate`**, so it is **not enforced**. A direct URL works for anyone with Management:Access (bug candidate) |
| `watermark` | WatermarkComponent | Management:Access |
| `integrations/{data-hub, general}` | IntegrationsComponent → DataHub / General | Management:Access (+ DatahubFeatureGuard on data-hub) |
| `data-hub` | DataHubComponent | Management:Access + DatahubFeatureGuard |
| `''` → `users`. `**` → AdminNotFoundComponent ("This page doesn't exist." + `Back to Admin Home` button, pi-compass) |

---

## 3. Admin layout + side menu (`admin/components/admin-layout/admin-layout.component.html`)
Side list `ul.sidebar-list > li.sidebar-item` (routerLinkActive `.active`). Labels come from i18n `ADMIN-LAYOUT.*`. The admin layout also applies dark/light theme classes to `<html>`.

| Line | Item (en / he) | Icon | Gate | Route |
|---|---|---|---|---|
| 5 | section header `SECTION-MAIN` "MAIN" | none | | |
| 6 | Admin panel / לוח ניהול | `pi pi-user` | none | ./admin-panel |
| 14 | Users & Roles / משתמשים ותפקידים | `pi pi-users` | Users:LoadModule | ./users |
| 26 | Cameras / מצלמות | `pi pi-video` | Cameras:LoadModule | ./cameras |
| 38 | System Permissions / הרשאות מערכת | `pi pi-key` | Permissions:LoadModule | ./system-permissions |
| 50 | Resource Permissions / הרשאות משאבים | inline svg (grid + key) | Permissions:LoadModule | ./resource-permissions |
| 70 | Watermark / סימן מים | `pi pi-video` (reused) | none | ./watermark |
| 78 | label Integrations / אינטגרציות | none | | |
| 82 | DataHub / מרכז נתונים | inline svg (database) | `isDatahubEnabled` AND **Tls:Update** | ./data-hub |
| 99 | General (pi-cog) is **commented out** | | | |

Note: the menu gate (Users:LoadModule) differs from the route gate (Users:View). Selector: `li.sidebar-item:has-text("...")`. There are no ids or test ids.

---

## 4. Admin panel → Health (`admin-panel`, `health-monitor`, `health-widget`)
- **Purpose:** DataHub health dashboard. Tabs bar `.ap-tabs > button.ap-tab` (`.ap-tab--active`). Only tab: `ADMIN_PANEL.TAB.HEALTH` (Health / בריאות). The placeholder tabs are commented out.
- **Endpoint:** `GET datahub/health` → BFF datahub.getDataHubHealthStatus (no perm check). READ. Auto-refresh every 30 s, "updated ago" ticker every 1 s.
- **Cards** (`.hm-grid .hm-health-card`): TLS Inventory per UnitId (pi-wifi, Reachable/Unreachable chip, ResponseTimeMs, LastSyncUtc, LastSyncOutcome); TLS PubSub and CC PubSub (pi-wave-pulse, Healthy/Disconnected, LastMessageUtc, ConsumerLag). Overall chip `.hm-chip--{healthy|degraded|error}` (pi-check-circle / pi-exclamation-triangle / pi-times-circle). Footer: `HEALTH.ALL_OPERATIONAL / SOME_DEGRADED / SYSTEM_ERRORS`. Empty state: pi-exclamation-circle `HEALTH.NO_DATA_TITLE`.

| Control | Icon | Action |
|---|---|---|
| `button.hm-btn` #1 (health-monitor.html:31) | `pi pi-sync` (`.hm-btn--spin` while refreshing) | Refresh, re-fetches GET datahub/health |
| `button.hm-btn` #2 (:34) | `pi pi-window-minimize` | Float: `HealthOverlayService.open(HealthWidgetComponent)` mounts a draggable floating widget at app root and hides the inline card |
| Floating widget header `.hw-header` (mousedown drag, `pi-th-large .hw-drag`, title `HEALTH.TITLE` Health/בריאות) | | Drag |
| `button.hw-btn` pi-refresh / pi-window-maximize / pi-times (health-widget.html:19,22,25) | | Refresh / expand back inline (closes overlay) / close |

No tooltips. All buttons are icon-only with no title or aria-label (accessibility gap).

---

## 5. Users & Roles shell (`users/users.component.*`, `tabs/tabs.component.html`)
- Tabs `app-tabs .tabs-container > .tab-item` (`.active`). Tabs: Users / משתמשים, Roles / תפקידים, Organizations / ארגונים (`TAB-HEADER.*`). Each tab is hidden unless **<Entity>:View** (tabs.html:4). Clicking navigates to `/k1admin/users/<tab>`. Content `div.tab-content` is gated by the current tab's Entity:View (users.html:15).

### 5.1 Generic table (shared by users / roles / orgs) `generic-table/generic-table.component.html`
- `table.admin-table`. Sortable headers have `pi-sort-alt` / `pi-sort-amount-up-alt` / `pi-sort-amount-down`. Extra column header `ORGANIZATIONS-TABLE.ACTIONS`. Rows with `IsActive=false` get class `.inactive-row` and disabled actions (`.btn-disabled`).
- Row actions (title text is a hard-coded English literal, not i18n):

| Button | Icon | Title | Gate | Action |
|---|---|---|---|---|
| `button.btn.edit` | `pi pi-pencil` | "Edit" | `<Entity>:Edit` (Users/Roles/Organizations/Cameras) | emits edit |
| `button.btn.delete` | `pi pi-trash` | "Delete" | `<Entity>:Delete` | opens the `app-confirmation-modal` (`.dialog-title` "Are you sure you want to delete this item?"; buttons **"Eliminar" / "Cancelar"**, Spanish defaults, bug candidate) then emits delete |
- The view-toggle (pi-list "List view" / pi-th-large "Grid view") is shown by default. Pagination: `.pagination-wrapper button.nav-btn` with aria-label `GENERIC-TABLE.PREV/NEXT` (Previous/קודם, Next/הבא), page buttons, and an ellipsis. Empty state: "No data available." (hard-coded). Page size is 10.

### 5.2 Users table (`users/components/users-table`)
| Item | Detail |
|---|---|
| Filters | `app-organization-multi-select` placeholder `USERS-TABLE.PLACEHOLDERS.FILTERS.BY-ORGANIZATION` (By Organization/לפי ארגון). `p-multiSelect` roles `BY-ROL` (By Role/לפי תפקיד). Search `app-search-input input[pInputText]` (pi-search, "Search..."/"לחפש...") filters FirstName/LastName/Username/Email |
| Button `button.add-btn` (pi-sync) **Synchronize Users / סנכרן משתמשים** | `GET users/iam` → BFF users.GetTenantUsersFromIAMSystem. **WRITE-ish** (imports from IAM). No UI gate |
| Columns | First Name, Last Name, Username, Roles (first role + `+N` with tooltip) (`USERS-TABLE.*`). Title "Users List" (he is untranslated) |
| Load | `GET users/getTenantUsers` (users.getTenantUsers), `GET tenants/organizations` (tenants.getTenantOrganizations), READ |
| Edit | opens User form sidebar |
| Delete | `DELETE users/{user_id}` → users.deleteUserById, WRITE. Toast "User deleted successfully." / "Error deleting user." (hard-coded EN) |

### 5.3 User form (`users/components/user-form/user-form.component.html`), `p-sidebar` (right in LTR, left in RTL)
Header hard-coded "Update User" (edit only, no create). **USERS-FORM i18n has no Hebrew** (he = en strings).

| Field | Selector | Validation |
|---|---|---|
| Username (read-only) | `input[formcontrolname="username"]` (readonly, `.p-disabled`) | |
| First / Last name | `input[pInputText]` bound via `[formControl]` (**no formControlName**), so use label text `USERS-FORM.FIRST-NAME` / `LAST-NAME` | required |
| Email | `input[type=email]` | required + email: "Invalid email format", "Email is required" |
| Phone | `input[type=number].no-arrows` | |
| Organizations | `p-multiSelect` placeholder "Multi choose items in dropdown", filter | |
| Role | `input.form-control` showing "N roles selected", click toggles `.accordion-wrapper` → `p-accordionTab` per org → `p-checkbox` per role | legends: `USERS-FORM.ORG-WITHOUT-ROLES`, `ORG-NO-ROLES-SELECTED` (org will not be added) |
| Save | `p-button[label="Save"]` (pi-check) | `PUT tenants/users/update` → tenants.updateUser, WRITE. Toast "User Updated" |
| Cancel | `p-button[label="Cancel"]` (pi-times) | close |

### 5.4 Roles table (`roles/components/role-table`)
- Button `button.add-role-btn` (**pi-cog**) **Add Role / הוסף תפקיד** opens the role form. **Not permission-gated** (no Roles:Add check, bug candidate).
- Columns: Organization, Name, Assigned Users Count, Permissions Count, Last Updated (`ROLES-TABLE.*`). Title "Roles List" (he untranslated).
- Load: `GET tenants/roles/1` (**tenant id hard-coded 1**) → tenants.getTenantRoles; `GET permissions/roles`; `GET users/getTenantUsers`; `GET tenants/organizations`. READ.
- Delete: if AssignedUsersCount>0, toast "Cannot delete role ... unassign all users". Otherwise `DELETE tenants/{role_id}/roles/` → tenants.deleteTenantRoles, WRITE. The call is **not awaited**, so the success toast always shows (bug candidate).

### 5.5 Role form (`roles/components/role-form/role-form.component.html`), `p-sidebar.role-form-sidebar` 600px, with `p-confirmDialog`
Title `ROLE-FORM.TITLE-CREATE` "Add new Role"/"הוסף תפקיד חדש" or `TITLE-UPDATE` "Update Role"/"עדכן תפקיד".

| Field | Selector | Rules |
|---|---|---|
| Role Name / שם התפקיד | `#roleName` / `[formcontrolname=roleName]` | required, 3..50 |
| Role type / סוג התפקיד | `p-dropdown#roleType` `[formcontrolname=roleType]`, options from `GET tenants/organizations/types` (optionLabel `OrgnizationTypeIdName`) | required |
| Organization | `app-organization-multi-select[formcontrolname=organizations]` single mode, label "Organization *" (hard-coded). Hidden when opened from an org form | required |
| **Permissions** (the "permission matrix" for a role) | `p-multiSelect#permissions` `[formcontrolname=permissions]`, display chip, `panelStyleClass=compact-dropdown`, custom header search (pi-search, `ROLE-FORM.FIELD.PERMISSIONS.SEARCH-PLACEHOLDER`), single group "All Permissions" (pi-sitemap), items "`<Entity> - <Action>`". Source `GET permissions` | required. **Dependency logic**: adding a perm with `RequiredPermissions` opens confirm `ROLE-FORM.CONFIRMATION.REQUIRED.HEADER` "Required Permissions Detected"/"זוהו הרשאות נדרשות" (accept adds them, reject reverts). Removing a perm that others need opens `CONFIRMATION.DEPENDENT.HEADER` "Dependent Permissions Detected" (accept also removes the dependents) |
| PTZ priority / עדיפות PTZ | `#ptzPriority` number | required, 1..10 (default 5) |
| PTZ timeout / זמן השהיה PTZ | `#ptzTimeout` number | required, >=0 |
| Buttons | `p-button.cancel-button` `ROLE-FORM.BUTTON-CANCEL` (Cancel/בטל); `p-button.submit-button` type=submit `BUTTON-CREATE` "Add role"/"הוסף תפקיד" or `BUTTON-UPDATE` "Update role"/"עדכן תפקיד" (disabled while invalid) | Create: `POST tenants/roles` (tenants.createTenantRole). Update: `PUT tenants/roles` (tenants.updateTenantRole). WRITE. Payload: `{RoleId, Name, OrganizationId, TenantId:1, RoleTypeId, Enabled:true, Permissions:[ids], RolePriority, TimeOut}` |

### 5.6 Organizations (`organizations/*`)
- Page body is gated by Organizations:View (organizations.html:2).
- Button `button.add-btn` (pi-plus) **Add Organization / הוסף ארגון** navigates to `/k1admin/users/organizations/add`. The button is not gated (the route needs Organizations:Add).
- Columns (`ORGANIZATIONS-TABLE.*`): ID, Name, Type, Description, Num of users, Organizational roles (count), Priority, Is active (`.isActive.active-status` / `.inactive-status` "Active"/"Inactive", hard-coded). Title "Organizations List"/"רשימת ארגונים".
- Load: `GET tenants/organizations`, `GET tenants/organizations/types`, `GET users/getTenantUsers`. READ.
- Edit navigates to `edit/:id` and passes the row through BehaviorService. **Opening edit/:id by direct URL** shows toast "Invalid Access – Please select an organization from the list to edit" and redirects.
- Delete: `DELETE tenants/organizations/{organization_id}` → tenants.deleteTenantOrganization, WRITE. Toast `ORGANIZATIONS-TABLE.TOAST.DELETE-SUCCESS/ERROR`.

**Organization form** (`organizations/components/organization-form`). All labels are **hard-coded English** (no i18n). Header "Add Organization" / "Edit Organization".

| Field | Selector | Rules |
|---|---|---|
| Organization ID/Code (edit only, disabled) | `p-inputNumber#organizationId` `[formcontrolname=OrganizationId]` | |
| Name | `#name` `[formcontrolname=Name]` | required, 3..50 ("3–50 characters"); duplicate name gives toast "Duplicate Name" |
| Organization Type | `p-dropdown#organizationType` `[formcontrolname=OrganizationTypeId]` | required. **Options are hard-coded mock data** (Police / Fire / Intelligence / Federal, organization.service.ts:25-33; comment "replace with API call when endpoint is ready"). Bug candidate |
| Priority | `p-inputNumber#priority` `[formcontrolname=Priority]` | validator 0..100, but help text says "from 1 to 100" (mismatch) |
| Active / Visible | `p-inputSwitch[formcontrolname=IsActive]`, `[formcontrolname=IsVisible]` | |
| Description | `#description` `[formcontrolname=Description]` | max 500 |
| Organizational Roles | `p-multiSelect#roles` `[formcontrolname=OrganizationalRoles]` (from `GET tenants/roles/1`) | |
| Assign Users | `p-multiSelect#users` `[formcontrolname=SelectedUsers]` (from `GET users`) | |
| Hidden | `OrganizationGuid` (auto GUID) | |
| Buttons | `p-button[label="Add New Role"]` (pi-plus, edit only) opens the embedded `app-role-form` with organizationId; `p-button[label="Cancel"]`; submit `"Create Organization"` / `"Update Organization"` (disabled if invalid) | Create: `POST tenants/organizations` (tenants.createTenantOrganization). Update: `PUT tenants/organizations` (body includes OrganizationId), then `POST tenants/organizations/{id}/roles` (addRolesToOrganization). WRITE. Partial failure toast "updated, but roles could not be linked" |
| Unused | `OrganizationService.getTenantOrganizations()` → `POST organizations`. **No such swagger path** (only `/tenants/organizations`), so it would 404. Not wired to UI (inferred) |

---

## 6. Cameras / VMS (`admin/components/cameras/*`)
All server-side checks in this section are real (`assertPermission*`).

### 6.1 Choose VMS (`cameras/choose-vms`, default `/k1admin/cameras`)
- Card `app-ui-card` title `CHOOSE-VMS.TITLE` "Select VMS"/"בחר VMS". Load: `GET vmss` → vms.getVMSs, READ.
- Each VMS is a `.vms-card` (pi-cloud, "Available"/"Inactive", `h3.vms-name`, "Type: <LogicalName>", host URL). **Click the card** to go to `workflow/choose-path/:vmsId`.

| Control | Icon / title | Gate | Endpoint |
|---|---|---|---|
| `button.add-btn.export` "Export" (hard-coded) | pi-download (pi-spinner while loading, "Loading...") | none | `GET vmss/cameras/all` → vms.getAllVmsCameras (**BFF: VMS:Edit**), then the Export popup (xlsx). READ |
| `button.add-btn.create` "Create VMS" | none | none (route is unguarded) | navigates to `manage-vms` |
| `button.btn.edit` title "Edit" | pi-pencil | VMS:Edit | navigates to `manage-vms/:id` |
| `button.btn.delete` title "Delete" | pi-trash | **VMS:Delete** (UI) | confirmation modal, then `DELETE vmss/{vms_id}` → vms.deleteVMS (**BFF requires VMS:Edit**, a mismatch). WRITE |
- Empty state (no VMS): two cards "VMS Configuration" and "Camera and Totem Upload" with disabled Import/Export `p-button`s and "Create VMS" (pi-plus). All text is hard-coded EN.

### 6.2 Workflow layout (`cameras-workflow-layout`, inline template)
`app-process-stepper` steps UPLOAD → PROCESSING → EXPORT (literal labels, not translated) + `app-view-toggle` (pi-list "List view" / pi-th-large "Grid view").

### 6.3 Choose sync path (`workflow/choose-path/:vmsId`, VMS:Edit)
| Control | Detail |
|---|---|
| `button.back-link` (pi-arrow-left) `ADMIN-CAMERAS.SYNC-PATH.BACK` | back to choose-vms |
| `.path-card` #1 (pi-sync, badge "recommended") **Sync Existing Cameras / סנכרון מצלמות קיימות**, `button.path-btn` "Sync Now / סנכרן כעת" | confirmation modal `SYNC-PATH.EXISTING.CONFIRM_MODAL` ("Confirm Camera Synchronization"/"אישור סנכרון מצלמות") with a checkbox `.modal-checkbox-input` (overwrite properties). Then `POST vmss/{id}/cameras/sync` {nameSource, overwriteProperties} → vms.triggerCameraSync (**VMS:Edit**), WRITE. Then poll `GET vmss/{id}/cameras/sync/status` → vms.getCameraSyncStatus. Then the `app-camera-sync-dialog` (`ADMIN-CAMERAS.CAMERA-SYNC.*`: running / success / failed / no-changes, summary Created/Updated/..., table Camera/Action/Reason/Timestamp, export csv/xlsx, `button.ghost-btn` Close) |
| `.path-card` #2 (pi-plus) **Create & Sync Cameras / יצירה וסנכרון מצלמות** (non-VXG: `_OTHER` texts + `vendor-note`), `button.path-btn` "Upload Excel / העלה אקסל" | navigates to `workflow/upload/:vmsId` |
- VMS details come from `GET vmss` (getVMSById filters the list).

### 6.4 Upload (`workflow/upload/:vmsId` = ChooseVmsHover)
| Control | Detail |
|---|---|
| Info banner (non-VXG) pi-info-circle `ADMIN-CAMERAS.VMS-HOVER.FILE-UPLOAD.PLATFORM-IMPORT-NOTE` | |
| Card title "Camera and Totem Upload", subtitle "Upload **Excle** files..." (typo, hard-coded) | |
| `<a href="assets/camera-import-template.xlsx" download>` + p-button `CHOOSE-VMS.BUTTON.DOWNLOAD-TEMPLATE` "Download Template"/"הורד תבנית" (pi-download) | static download |
| p-button "Import" (pi-upload) / "Export" (pi-download) | **No click handler, dead buttons** (bug candidate). Disabled until a file is chosen |
| `app-file-upload-area`: drop zone (dragover/drop), hidden `input[type=file]` accept `image/*,.xlsx,.xls`, max 5 MB (toast `PROCESS-FILE-FORMAT.ERROR-MESSAGE.SIZE`), button `ADMIN-CAMERAS.VMS.UPLOAD-BUTTON` (pi-folder-open); remove `button.remove-btn` (pi-trash, pTooltip "Remove file") | `POST vmss/upload` multipart `file` → vms.upload (**VMS:Edit**), WRITE (server-side cache). Then the validation results |
| `app-cameras-table` existing cameras (from `GET vmss/{id}/cameras` → vms.getVmsCameras, **VMS:Edit**). Row buttons: `title="Edit"` pi-pencil (**Cameras:Edit**) → `cameras/edit/:UnitID`; `button.icon-btn title="Download"` pi-download → per-row Export popup | |
| After upload: `app-summary-card` (Total processed / Successful / Failed / success rate) + results table (permission-group hover) + `app-alert-banner` buttons Abort (pi-times), Continue (pi-arrow-right, disabled with no valid rows), Exit | Abort: `DELETE vmss/upload/cache/{id}` → vms.clearUploadCache, WRITE. Continue: if rows have permission issues, a confirmation modal `CHOOSE-VMS.PERMISSIONS-WARNING.CONTINUE-DIALOG`, then `workflow/progress/:id` |

### 6.5 Processing / results (`workflow/progress/:id` = CamerasProcess)
- On init `PUT cameras/import` {IdUploadedFile} → cameras.importCameras (**BFF VMS:Edit**), WRITE. Then refreshes VMS cache, `GET cameras/by-unit-ids`, and `POST audittrail` (inferred from auditService.createAuditTrail).
- Header `CAMERAS-PROCESS-TABLE.HEADER-TITLE`. Button `button.export-btn` "Export Results / ייצוא תוצאות" opens the Export popup. Columns: Unit ID, Device type, Name, Totem ID, VMS ID, physical-id (VXG UUID), K1 Safety status (`.failed-text`), Comments. Pagination with rows-per-page `<select>`.

### 6.6 Export popup (`components/export`)
`EXPORT.TITLE` "File Information"/"מידע על הקובץ". `input#fileName` (auto `<prefix>_<timestamp>.xlsx`, forces the .xlsx extension). `<select>` device or folder (folder uses `showDirectoryPicker`). `button.btn.cancel` / `button.btn.save` (pi-download). Client-side XLSX, no API.

### 6.7 Camera edit form (`cameras/edit/:id`, Cameras:Edit)
- Load: `GET cameras` → cameras.getCameras (**BFF Cameras:Edit**, returns credentials), `GET tenants/roles/{tenantId}`, `GET tenants/organizations`, `GET permissions/units/roles`. READ.
- Fields (ids = formControlName): `#Name` (required, not blank), `#Latitude` (-90..90, needs Longitude), `#Longitude` (-180..180, needs Latitude), `#Altitude`; Device access (`ADMIN-CAMERAS.EDIT-FORM.DEVICE-ACCESS.*`): `#IpAddress`, `#Username`, `#Password` (type=password). Inline errors `#<field>-error` with aria-invalid and aria-describedby.
- Permissions section (pi-shield `ADMIN-CAMERAS.EDIT-FORM.PERMISSIONS.TITLE`): table Organization / Role / Level / Actions. Each row has a level `p-dropdown` (UnitControlLevel) and `p-button` REMOVE (pi-trash). Add row: org `p-dropdown` → role `p-dropdown` → level `p-dropdown` → `p-button` "Add/הוסף" (pi-plus).
- Buttons: SAVE "Save/שמירה" (pi-save) / CANCEL "Cancel/ביטול" (pi-times). Save: `PUT camera/{unitId}` → cameras.updateCamera (**Cameras:Edit**), WRITE. Payload includes `permissions[{RoleId,OrganizationId,permissionLevel}]` only if the grants were touched. On cancel or success it returns to `workflow/upload/:vmsId`.

### 6.8 VMS form (`manage-vms` create, `manage-vms/:id` edit)
- Load: `GET tenants` (tenants.getTenants), `GET vmss`, `GET vmss/types`. READ.
- Toolbar p-buttons: `SYSTEM.BUTTONS.SAVE` (pi-save, disabled if invalid); `SYSTEM.BUTTONS.EDIT` (pi-pencil) is a **stub (console.log only)**; `CANCEL` (pi-times) goes to choose-vms; `SYSTEM.BUTTONS.PERMISSIONS` "Permissions/הרשאות" (pi-key) is a **stub (console.log)**; `TEST_CONNECTION` "Test Connection/בדוק חיבור" (pi-bolt, disabled without host) → `POST vmss/test-connection` → vms.testVmsConnection (**BFF Cameras:LoadModule**), READ, result banner pi-check-circle / pi-times-circle; `HISTORY` (pi-history, edit only) → `GET audittrail?...&entityType=vms`, history table Date/Action/Actor/Reason (`VMS-FORM.HISTORY.*`).
- Fields (id = formControlName): `#VmsName` (required, duplicate check `ADMIN-CAMERAS.VMS-HOVER.CREATE.DUPLICATE_NAME_ERROR`), `#VmsUserName`, `#VmsPassword` (required on create; hint on edit), `p-dropdown#VmsTypeDescription`, `#VmsHostAddress` (validated `INVALID_HOST_ERROR`), `#ExternalVmsHostAddress`, `#MaxConnections`, `p-dropdown#TenantId` (owner tenant, required), `#WorkingStatusCheckInterval`, `p-checkbox#IsForSpecialOperations` ("Deploy on edge"). Vendor-specific (pi-sliders-h `VMS-FORM.ADDITIONAL_FIELDS`): Genetec/VXG `#MediaGatewayUri` (required); Genetec `#Certificate` (Web SDK App Id, required), `#Viewer`, `#ViewerPassword`, `#Controller`, `#ControllerPassword`; VXG `#AccessKey` / `#LicenseKey` (one required), `#InternalApiUri`; Milestone `#ConfigPort`.
- Save: create `POST vmss` → vms.createVMS; edit `PUT vmss` → vms.updateVMS (both **VMS:Edit**), WRITE. Then it refreshes and returns to choose-vms.

---

## 7. System Permissions (`/k1admin/system-permissions`)
- `app-tabs` with a single tab "Roles" → `app-permissions-table`. **The route is not guarded** (see §2).
- Load: `GET permissions` (permissions.getPermissions), `GET tenants/roles/1`, `GET tenants/organizations`. READ.
- Matrix `table.permissions-table`: rows are grouped by Entity (`tr.category-row`, click to toggle ▲/▼, label `PERMISSIONS-TABLE.ENTITY.*`). Each row is `.perm-name` = Action. Columns = roles (`.org-name` + `.role-name` + link `a.select-all-link` "Select All/בחר הכל"). Cells are `input[type=checkbox]`.
- Filters: two `app-search-input` (`SEARCH-INPUT.PLACEHOLDER.BY-ROLE` "By Role/לפי תפקיד", `BY-PERMISSION` "By Permissions/לפי הרשאה").
- Dependency confirms (`p-confirmDialog`): `PERMISSIONS-TABLE.CONFIRMATION.{REQUIRED,DEPENDENT,MISSING}.*`.
- Buttons: `button[pButton].p-button-outlined` `SYSTEM.BUTTONS.CANCEL` reverts (toast "Canceled – Changes discarded"). `button[pButton].p-button-primary` (pi-save) `PERMISSIONS-TABLE.SAVE-CHANGES` "Save Changes/שמור שינויים" sends one `PUT permissions/roles/{roleId}` (body = [permissionIds]) **per changed role** → permissions.updateRolePermissions, WRITE. Toast detail "Permissions updated", summary "**Sucess**" (typo, hard-coded).
- No UI gate on Save. There is no BFF perm check.

## 8. Resource Permissions (`/k1admin/resource-permissions`), also unguarded
Tabs "Roles" (Roles:View) | "Organizations" (Organizations:View).
- **Roles tab** `app-roles-units-permissions` → `app-generic-permissions-table`. Role filter: `input` showing `ROLES-UNITS-PERMISSIONS.ALL-ROLES` "All Roles/כל התפקידים" or "N Roles Selected" (pi-chevron-down), accordion per org with role `p-checkbox`. Rows = sensors grouped by sensor type (`tr.type-row` ▲/▼, `.row-name`, `.row-id` "ID: n"). Columns = roles. Cell = `<select>` UnitControlLevel. Row pager `button` pi-chevron-left/right. Save `button.p-button-primary` (pi-save) `UNITS-PERMISSIONS-TABLE.SAVE-CHANGES` / `SAVING`.
  - Load: `GET sensors/all?limit&offset&search` (cameras.getSensorsAll), `GET sensors/types`, `GET tenants/roles/1`, `GET tenants/organizations`, `GET permissions/units/roles` (permissions.getRoleUnitsPermissions, Mongo), `GET sensors/permissions`. READ.
  - Save: `PUT permissions/units/roles/bulk` → permissions.updateRoleUnitsPermissions (Mongo upsert), WRITE.
- **Organizations tab** `app-units-permissions-table`: rows = sensors, columns = organizations, same select. Save: `PUT sensors/permissions/bulk` → cameras.UpdateMultipleUnitPermissions (C-Insight + Mongo floors + cache patch), WRITE.
- Search placeholders: `SEARCH-INPUT.PLACEHOLDER.BY-SENSOR`/`BY-RESOURCE`/`BY-ROLE`/`BY-ORGANIZATION`.

## 9. Watermark (`/k1admin/watermark`, Management:Access); this page has **data-testid** attributes
- Load: `GET watermark/settings`, `GET watermark/context` (routes/index.js:90-124 → watermarkController, `verifyHeaderToken` only, **no permission check, so any logged-in user can PUT settings via the API**).
- Header: `WATERMARK.PAGE-TITLE` "Watermark/סימן מים", badge `BADGE-ORG-WIDE`. Buttons: `[data-testid=btn-watermark-discard]` "Discard/בטל" reverts; `[data-testid=btn-watermark-save]` "Save policy/שמור מדיניות" → `PUT watermark/settings`, WRITE. Error state: `[data-testid=btn-watermark-retry]`. File-managed callout `FILE-MANAGED-TITLE` (fields locked by a config file show the `FILE-MANAGED-BADGE`).
- **Template composer**: tokens ORG / USER / OPERATOR-ID / IP / DATE-TIME (`WATERMARK.TOKEN.*`: Organization name/שם הארגון, Operator name/שם המפעיל, Operator ID/מזהה מפעיל, Operator IP / hostname, Date & time/תאריך ושעה). `[data-testid=btn-watermark-add-field]` → `[data-testid=btn-watermark-add-field-<key>]`; remove `[data-testid=btn-watermark-remove-token-<key>]` (✕, aria-label from `removeAriaLabel`); `[data-testid=watermark-static-text-input]`, `[data-testid=btn-watermark-remove-static-text]` (aria `WATERMARK.COMPOSER.REMOVE-STATIC-ARIA`).
- **Appearance**: `input[type=range][data-testid=watermark-slider-{opacity|rotation|fontSize|lineSpacing}]` (0-100 %, 0-360°, 8-96 px, 0-5), `[data-testid=watermark-color-input]` (type=color), contrast chip.
- **Surfaces** (checkbox toggles): `[data-testid=watermark-toggle-entire-client]` (enabledGlobal), `-live-video` (enabledVideo), `-exported-clips` (enabledExternal, "vendor dependent"), `-snapshots` (enabledSnapshot).
- **Logo**: `[data-testid=watermark-logo-pick-file-input]` (png/svg/jpeg) + `[data-testid=btn-watermark-logo-upload]` → `POST watermark/logo` (multipart, memory); `[data-testid=watermark-logo-replace-file-input]` / `btn-watermark-logo-replace`; `[data-testid=btn-watermark-logo-remove]` → `DELETE watermark/logo`. WRITE. Low-contrast warning (ratio < 3).
- **Preview**: debounced 300 ms `POST watermark/preview`, dark and light panes. `POST watermark/apply-outcome` is telemetry from the client renderer.

## 10. Integrations → DataHub (`/k1admin/data-hub` or `integrations/data-hub`)
Gates: route Management:Access + feature `datahub`. Menu item needs Tls:Update.
- Tabs `.tabs-bar .tab-item` (`.active`, `.tab-disabled`): **TLS Catalog** (`DATAHUB.TABS.TLS_CATALOG`, he untranslated; disabled unless `DataHubTlsServer.IsEnabled`) and **Configuration** "Configuration/תצורה" (default). TLS Status and C&C are commented out ("Coming soon...").
- Load: `GET datahub/configuration` → datahub.getDataHubConfiguration. READ.

| Control | Icon | Gate | Endpoint |
|---|---|---|---|
| `button.export-btn` "Export CSV/ייצוא CSV", "Export Excel/ייצוא Excel" (TLS tab only) | pi-download | none | client-side export |
| `button.btn-edit` (`.active` in edit mode) | inline svg pencil (no title) | (Tls:Update OR CC:Update) and Configuration tab | toggles edit mode |
| TLS Catalog `button.primary-btn` "Get all TLCs / קבל את כל ה-TLC" | pi-sync | **none** | `GET datahub/tls/inventory/fetch` → datahub.syncTlsInventory (a **GET that writes**; no BFF perm check). Then poll `GET datahub/tls/inventory/fetch/status`, then the `app-tls-sync-dialog` (`DATAHUB.TLS-CATALOG.RESULTS.*`). The list comes from `GET datahub/tls/inventory`. Columns: TechNum, SAP ID, Description, FL Name, Ezor (Area), Merhav (District), Location ("road/km"), Status. `p-paginator` |

**Configuration** (`datahub-configuration.component.html`):
- Disabled alert if DataHub is off. `p-accordionTab`s:
  - **DataHub Server**, visible with Tls:View. Fields: ProjectId, GcpApiEndpoint, GcpAuthenticationMethod, WifCredentialsPath, BucketName.
  - **TLS Server**, Tls:View. Fields: Subscription, WifCredentialsPath, GcpAuthenticationMethod, InboundCadenceSeconds, HttpTimeoutMs, YellowThreshold, GrayThreshold, StormSuppressionCount, StormSuppressionWindowSeconds, CollisionWindowMinutes, VerifyCert toggle.
  - **TLS Inventory Server**, Tls:View. Fields: InventoryApiBaseUrl, WifCredentialsPath, GcpAuthenticationMethod, HealthcheckIntervalMs, HttpTimeoutMs, VerifyCert.
  - **C&C Server**, CC:View. Fields: Subscription, WifCredentialsPath, GcpAuthenticationMethod, DeconflictionTimeMinutes, HttpTimeoutMs, DeconflictionDistanceMeters, StormSuppressionCount, StormSuppressionWindowSeconds, VerifyCert.
- Each accordion has an **IsEnabled `.toggle`** in its header.
- Inputs are `input.field-input.small` bound by `[(ngModel)]` (**no ids or names**; select by label text). They are enabled only in edit mode with **Tls:Update** (or **CC:Update** for C&C).
- **Tenant flags** card (`DATAHUB.TENANT_FLAGS.*`): `.tenant-name`, `.tenant-code`, and a `.toggle` per tenant (edit mode).
- Footer (edit mode): `button.btn-cancel` `SYSTEM.BUTTONS.CANCEL`; `button.btn-save`.
- Save sends `PUT datahub/configuration` (tenantFlags stripped) → datahub.updateDataHubConfiguration, then records an audit trail for TLS server changes. WRITE. Error toast "Failed to save configuration." (hard-coded).
- Unused service methods (no UI caller found): `GET/PUT datahub/server`, `datahub/cc/server`, `datahub/tls/server`, `datahub/tls/sensor`.

**Integrations → General** (`integrations/general`): placeholder "General – Configuration options coming soon." Its menu link is commented out.

---

## 11. Endpoint summary (admin), all confirmed in swagger.json except watermark (routes/index.js)
| Method + path | Controller.fn | BFF perm | R/W |
|---|---|---|---|
| GET users/getTenantUsers · GET users · GET users/iam | users.getTenantUsers / getUsers / GetTenantUsersFromIAMSystem | none | R / R / W(sync) |
| DELETE users/{user_id} · PUT tenants/users/update | users.deleteUserById · tenants.updateUser | none | W |
| GET tenants · GET tenants/organizations · GET tenants/organizations/types | tenants.getTenants / getTenantOrganizations / getTenantOrganizationsTypes | none | R |
| POST/PUT tenants/organizations · DELETE tenants/organizations/{id} · POST tenants/organizations/{id}/roles | tenants.create/update/deleteTenantOrganization, addRolesToOrganization | none | W |
| GET tenants/roles/{tenant_id} · POST/PUT tenants/roles · DELETE tenants/{role_id}/roles/ | tenants.getTenantRoles / createTenantRole / updateTenantRole / deleteTenantRoles | none | R / W |
| GET permissions · GET permissions/roles · PUT permissions/roles/{roleId} | permissions.getPermissions / getPermissionsRoles / updateRolePermissions | none | R / R / W |
| GET permissions/units/roles · PUT permissions/units/roles/bulk | permissions.getRoleUnitsPermissions / updateRoleUnitsPermissions | none | R / W |
| GET sensors/all · sensors/types · sensors/permissions · PUT sensors/permissions/bulk | cameras.getSensorsAll / getSensorsTypes / getSensorsPermissions / UpdateMultipleUnitPermissions | none | R / W |
| GET vmss · GET vmss/types · POST vmss · PUT vmss · DELETE vmss/{id} | vms.getVMSs / getVMSstypes / createVMS / updateVMS / deleteVMS | create/update/delete: **VMS:Edit** | R / W |
| POST vmss/test-connection | vms.testVmsConnection | **Cameras:LoadModule** | R |
| GET vmss/{id}/cameras · GET vmss/cameras/all | vms.getVmsCameras / getAllVmsCameras | **VMS:Edit** | R |
| POST vmss/{id}/cameras/sync · GET .../sync/status | vms.triggerCameraSync / getCameraSyncStatus | sync: **VMS:Edit** | W / R |
| POST vmss/upload · DELETE vmss/upload/cache/{id} · GET vmss/upload/status/{id} | vms.upload / clearUploadCache / checkupload | upload, status: **VMS:Edit** | W / W / R |
| PUT cameras/import | cameras.importCameras | **VMS:Edit** | W |
| GET cameras · PUT camera/{camera_unit_id} | cameras.getCameras / updateCamera | **Cameras:Edit** | R / W |
| GET datahub/configuration · PUT datahub/configuration · GET datahub/health | datahub.* | none | R / W / R |
| GET datahub/tls/inventory · .../fetch · .../fetch/status | datahub.getTlsInventory / syncTlsInventory / getTlsInventoryFetchStatus | none | R / W / R |
| GET/PUT watermark/settings · GET watermark/context · POST watermark/preview · POST/DELETE watermark/logo · POST watermark/apply-outcome | watermark.* (routes/index.js:90-124) | **none** (token only) | R / W |
| GET/POST audittrail | audit | n/a | R / W |

## 12. QA notes / bug candidates (from code)
1. `system-permissions` and `resource-permissions` routes have `data.required` but no `canActivate`, so the Permissions:LoadModule check is not enforced by URL.
2. `DatahubFeatureGuard` redirects to `/admin` (the legacy BFF page) instead of `/k1admin`.
3. Organization Type dropdown uses hard-coded mock data (Police/Fire/Intelligence/Federal).
4. Upload page **Import/Export** buttons have no handlers. VMS form **Edit** and **Permissions** buttons are console.log stubs.
5. UI uses VMS:Delete for the VMS delete icon, but the BFF demands VMS:Edit.
6. Role delete is not awaited, so the success toast shows even on failure. Tenant id is hard-coded `1` in roles, org form, perms, and resource perms.
7. The generic delete confirm shows Spanish "Eliminar/Cancelar". Many admin strings are hard-coded English (org form, user form header "Update User", toasts, "No data available.", Edit/Delete titles). `USERS-FORM.*` and `USERS-TABLE.TITLE`/`ROLES-TABLE.TITLE` have no Hebrew. `PERMISSIONS-TABLE.PROGRESS-SPINNER` he = en.
8. Add Role / Add Organization / Sync Users / Create VMS / TLS "Get all TLCs" buttons have no permission gate (the route guards partially cover them).
9. Watermark settings/logo and all users/roles/orgs/permissions/datahub endpoints have no BFF-side permission check.
10. Org form help text "Priority from 1 to 100" vs validator min 0.
11. `workspaces.service.ts` `userVideoPerm` filter lacks `return`, so all user workspaces are hidden without Video:Access.
12. Admin telemetry permission context is always false (`this` detached).
13. `OrganizationService.getTenantOrganizations()` POSTs to `organizations`, which is not a BFF route (dead code).

## 13. Playwright selector cheat-sheet
- Side menu: `li.sidebar-item` + text (no ids). Tabs: `.tab-item` + text. Generic table: `table.admin-table tbody tr`, `button.btn.edit`, `button.btn.delete`, confirm `p-button` label "Eliminar".
- User form: `input[formcontrolname=username]`; other inputs have no fc name, so use label text. Save `p-button[label=Save] button`.
- Role form: `#roleName`, `#roleType`, `#permissions`, `#ptzPriority`, `#ptzTimeout`, `p-button.submit-button button`, `p-button.cancel-button button`. Confirm dialog `.p-confirm-dialog-accept` / `-reject`.
- Org form: `#name`, `#organizationType`, `#priority`, `#description`, `#roles`, `#users`, `p-inputswitch[formcontrolname=IsActive]`/`IsVisible`, `p-button[label="Create Organization"]`.
- VMS form: `#VmsName #VmsUserName #VmsPassword #VmsTypeDescription #VmsHostAddress #ExternalVmsHostAddress #MaxConnections #TenantId #WorkingStatusCheckInterval #IsForSpecialOperations #MediaGatewayUri #Certificate #AccessKey #LicenseKey #ConfigPort #Viewer #ViewerPassword #Controller #ControllerPassword #InternalApiUri`.
- Camera edit: `#Name #Latitude #Longitude #Altitude #IpAddress #Username #Password`.
- Watermark: all `data-testid` (see §9). Navbar: `[data-testid=navbar-admin-link]`, `[data-testid=navbar-monitor-link]`, `[data-testid=btn-navbar-create-event]`. Sidebar: `[data-testid^=sidebar-menu-]`.
- DataHub config: `.btn-edit`, `.toggle`, `.btn-save`, `.btn-cancel`, accordions `p-accordiontab` + header text. Inputs `input.field-input` by label.
