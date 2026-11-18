# K1-Support Tab

**Route:** `/kone`  
**Jira Instance:** `kabatone-ops-it.atlassian.net` (K-1 project)  
**Service Desk ID:** 35 · Queue 56 (All Open)  
**Backend:** `backend/app/api/routes/kone.py` · `backend/app/services/kone_service.py`  
**Frontend:** `frontend/src/pages/KonePage.jsx`

---

## Overview

The K1-Support tab is a full service-desk dashboard for the KONE/K-1 Jira instance at `kabatone-ops-it.atlassian.net`. It fetches all open service-desk tickets (up to 2,000) using a two-step approach — queue API for keys, then parallel individual issue fetches — and presents them across three views: Dashboard, By Cliente, and All Tickets.

---

## Header & Controls

| Control | Description |
|---|---|
| **ES→EN toggle** | Translates all Spanish summaries to English via `/api/mexico-qa/translate`. Toggle turns violet when active. |
| **Refresh** | Calls `?refresh=true` on the backend to bypass the 10-minute cache and re-fetch all tickets live from KONE Jira. |

### Summary Stat Cards (top row)

| Card | What it counts |
|---|---|
| Total Open | All tickets currently in the open queue |
| Open | Tickets with status = "Open" |
| Pending | Tickets with status = "Pending" |
| In Progress | Tickets with status = "In Progress" |
| >14d Open | Tickets open more than 14 days (overdue) |
| Clientes | Distinct customer/client values across all tickets |

---

## Tabs

### 1. Dashboard

Default view. Shows four sections:

#### Tickets by Cliente (donut chart)
- Pure SVG donut chart (no external charting library) — arc paths computed with trigonometry.
- Each slice = one cliente; legend shows name, count, and % of total.
- Up to 15 distinct colours from `CHART_PALETTE`.

#### Status Breakdown (bar chart + quick stats)
- Horizontal bar chart showing count per status, normalised to the tallest bar.
- Below the bars: **Unassigned** count (orange) and **Linked to Jira Bug** count (indigo).

#### Recent Tickets table
- Filterable by **Today / 7d / 30d** (days since ticket was created).
- Columns: Key, Summary (hover for full text tooltip), Status, Cliente, Cuenta, Producto, Assignee, Days Open, Jira Bug.
- If no TMT0 bug exists yet, a **Create** button opens the Create Bug modal.
- If a bug was already created, shows the linked TMT0 key (e.g. `TMT0-12345 ↗`) as a clickable link.
- Shows max 30 rows.

#### Most Overdue (>14 days)
- Only rendered when overdue tickets exist.
- Red-themed table, sorted by days open descending, top 15.
- Days open shows in **orange** for 15–30d, **red** for 30d+.

---

### 2. By Cliente

Shows customer cards in a responsive grid, then a full ticket table filtered by the selected customer.

#### Customer Cards
- Click a card to filter the table below to that customer only; click again to deselect.
- Each card shows: Customer name, accounts (Cuenta values), total ticket count, and status badges.
- Active card is highlighted blue.

#### Ticket Table
- Status dropdown filter (top right of the table).
- All columns are sortable (click header → toggles asc/desc).
- Columns: Key, Summary, Status, Priority, Cliente, Cuenta, Producto, Assignee, Days Open, Jira Bug.
- Days Open shows red if > 14 days.

---

### 3. All Tickets

Full paginated table of every open ticket (50 per page).

#### Filters (all combinable)
| Filter | Type |
|---|---|
| Free-text search | Matches Key, Summary, Assignee, Reporter |
| Status | Dropdown — distinct statuses from current data |
| Cliente | Dropdown |
| Cuenta | Dropdown |
| Producto | Dropdown |
| Assignee | Dropdown |

#### Columns
Key · Summary · Status · Priority · Cliente · Site (cliente_site) · Cuenta · Producto · Módulo · Urgency · Assignee · Reporter · Days Open · Created · Jira Bug

- **Summary** supports ES→EN translation when the toggle is active.
- **Urgency** and **Priority** are colour-coded (Critical = red, High = orange, Medium = yellow, Low = gray).
- **Jira Bug** column: linked TMT0 key or a **Create Bug** button.

#### Pagination
Previous / Page N of M / Next. Resets to page 1 on any filter change.

---

## Create Jira Bug Modal

Opened from any **Create Bug** or **Create** button across all three tabs.

### Fields

| Field | Notes |
|---|---|
| **KONE source info** | Key, Cliente · Cuenta, Producto/Módulo, link to original ticket (read-only header) |
| **Summary** | Pre-filled from the KONE ticket. Editable. AI Generate rewrites it. |
| **Description** | Pre-filled from KONE ticket description (ADF → plain text). |
| **AI Generate** | Calls Claude AI to enrich Summary and generate Steps, Actual Result, Expected Result from the ticket content. Pattern: `[Component/Feature] - [What fails briefly]`, max 120 chars. |
| **Steps to Reproduce** | Free text, AI-generated or manual. |
| **Actual Result** | Free text, AI-generated or manual. |
| **Expected Result** | Free text, AI-generated or manual. |
| **Severity** | Dropdown — Critical, Highest, High, Medium, Low. |
| **Environments** | Comma-separated string (e.g. `PROD, Staging`). |
| **Epic (Parent)** | Searchable combobox — type any substring to filter by name or key. Matched text highlights red. Dropdown renders via React portal to escape modal overflow clipping. |
| **Fix Version** | Dropdown from TMT0 fix versions. |
| **Found In Version** | Dropdown from TMT0 versions. |
| **Priority** | Dropdown from TMT0 priorities. |
| **Assign To** | Dropdown — fetched from TMT0 assignable users for the project. |
| **Sprint** | Dropdown — active sprint shown with ✓. |
| **Attachments from KONE** | Checkboxes for each attachment on the source ticket. Selected files are downloaded from KONE and uploaded to the newly created TMT0 bug. |

### On Submit
1. Creates a TMT0 bug via `/api/kone/create-bug`.
2. Transfers selected attachments (KONE → temp file → TMT0 upload).
3. Saves the `kone_key → jira_key` mapping to SQLite (`kone_bug_links` table).
4. All tables update the **Jira Bug** column to show the new TMT0 key.

### On Success
Shows the new TMT0 key as a clickable link. Close button dismisses the modal.

---

## Custom Fields (KONE Jira)

| Field ID | Name | Notes |
|---|---|---|
| `customfield_10110` | Clientes | Option-with-child: parent = region, child = site |
| `customfield_10126` | Cuenta | Account: SYM, NATI, etc. |
| `customfield_10132` | Producto | K-Video, K-Safety, etc. |
| `customfield_10073` | Módulos | Video, Events, etc. |
| `customfield_10086` | Source | Phone, Email, etc. |
| `customfield_10114` | Urgency | Critical, High, Medium, Low |
| `customfield_10123` | Classification | Externo / Interno |
| `customfield_10072` | Affected Services | Producción, etc. |

---

## TMT0 Bug Fields Created

| Field ID | Name |
|---|---|
| `customfield_10409` | Steps to Reproduce |
| `customfield_10597` | Severity |
| `customfield_10598` | Actual Result |
| `customfield_10599` | Expected Result |
| `customfield_10600` | Environments |
| `customfield_10601` | Found In Version |
| `customfield_10434` | Source ticket link (KONE key + URL) |

---

## Backend Architecture

### Data Fetch (two-step)
1. `GET /rest/servicedeskapi/servicedesk/35/queue/56/issue` — paginated queue API → extracts issue keys only.
2. `GET /rest/api/3/issue/{key}` × N — parallel fetches with `asyncio.Semaphore(20)`.

> **Why two-step?** The JQL search endpoint (`/rest/api/3/search`) returns **410 Gone** for the KONE instance. The service desk queue API is the only supported way to list tickets.

### Cache
- Key: `kone:tickets` — 10-minute TTL.
- `?refresh=true` query param invalidates the cache before re-fetching.

### Bug Link Persistence
KONE tickets cannot be written back to (no outbound link support in that instance), so the `kone_key → jira_key` mapping is stored locally in SQLite:

```sql
CREATE TABLE kone_bug_links (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    kone_key   TEXT NOT NULL UNIQUE,
    jira_key   TEXT NOT NULL,
    jira_url   TEXT NOT NULL,
    summary    TEXT,
    created_at DATETIME
);
```

### API Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/kone/tickets` | All open tickets (`?refresh=true` to bypass cache) |
| `GET` | `/api/kone/by-cliente` | Tickets grouped by Cliente |
| `GET` | `/api/kone/ticket/{key}/detail` | Full ticket detail + attachments |
| `GET` | `/api/kone/bug-links` | All KONE → TMT0 bug mappings from SQLite |
| `GET` | `/api/kone/create-bug/meta` | Dropdown data: fix versions, epics, sprints, priorities, assignees |
| `POST` | `/api/kone/create-bug` | Create TMT0 bug from KONE ticket |
| `POST` | `/api/kone/ai-generate-bug-fields` | Claude AI generates summary + steps + actual + expected |

---

## Key Implementation Notes

- **Translation** uses the same `/api/mexico-qa/translate` endpoint as the Mexico QA tab. The `useCallback` + `useRef` pattern ensures stable callback identity while reading the latest translation cache.
- **Epic dropdown** uses `createPortal` into `document.body` to escape the modal's `overflow-y-auto` clipping. Position is computed from `getBoundingClientRect()` on focus/change. Filtering is stored in explicit `filteredEpics` state (not computed inline) to guarantee re-render correctness.
- **ADF parsing** (`_adf_to_text`) recursively walks Atlassian Document Format JSON to extract plain text for the description field (max 1,200 chars).
- **Attachment transfer** downloads files from KONE using Basic auth, writes to a temp file, uploads to TMT0 via the existing `jira.upload_attachment()` method, then deletes the temp file.
