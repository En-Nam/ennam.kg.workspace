# POS exceptions report (run on demand + weekly review): design

**Date:** 2026-12-12
**Source:** Trello card #9 "[LAAM] Prescriptive Analytics MVP", section 2 ("Run report → Review findings → Select rows → Take action"). This is P0 #4 of the card's task list.
**Decisions:** owner chat, Danh, 2026-12-12 (approach 1, option a).
**Builds on:**
- `2026-12-10-incident-case-design.md` (incident cases, `case_create`, the existing "POS Exceptions Review" alert-action template)
- `2026-12-11-rule-thresholds-settings-design.md` (editable rule thresholds)

## Intent

Today a person can only reach POS exceptions through an **alert**. The daily analysis must first find a store/day over a rule's threshold. Then the person can open Review items, pick rows and create an incident case. The existing "POS Exceptions Review" template (`presets/templates/sales.yaml`, ref `pos-exceptions-review`) is the alert-action form of that same path.

Real loss-prevention work also starts from the other end. Two people need this:

**A. Store manager (LAAM role `member`, scoped to their stores): "something happened, show me that day".**
- Example: the drawer at store 00440 closed $106.50 short on 2026-12-09, and a customer called to say they paid by check but got no receipt.
- The manager needs **every** post-void, void and refund for that store and day, including those **under** any threshold.
- They then pick the suspicious row and open a case.
- An alert never fires for a single $40 post-void, so today this person has no way in.

**B. Owner / admin (all stores): "the weekly review".**
- Every Monday they want a summary of the last 7 days across stores, and which employee IDs stand out **against their peers**.
- From there they drill into the same report and act on rows the same way as A.
- This is a notification only. It never opens cases or sends anything outside the product.

### Industry practice this follows

This is POS exception-based reporting as loss-prevention teams use it (Agilence, Appriss, and others):
- **Detect.** Rules plus peer comparison.
- **Verify.** Transaction detail and video.
- **Act.** Act consistently, with a documented outcome.
- An exception is **a reason to look, not proof of theft**.

Points this design takes from that practice:
1. Compare employees by **rate per transactions** against the store or peer average, not by raw counts. A full-time cashier naturally has more voids than a part-timer. Low-volume employees are labelled, not ranked.
2. For **post-voids**, the classic cash skim is: ring a sale, take the cash, void it after the customer leaves. The useful columns are the original tender (cash or not) and the minutes between the sale and the void.
3. For **refunds**, the risk patterns are no-receipt refunds and **self-approved** refunds (the approver is the same person as the cashier). Approver clustering also matters.
4. Every reviewed exception ends with a **recorded outcome**: no issue, coaching, or case. Only the case path escalates.
5. Fair process:
   - Show employee IDs only, never names or accusations.
   - Show nothing outside the person's stores.
   - Keep an audit trail of who ran which report.

## Goals

1. **Report page "POS exceptions".**
   - Filter by store and by a day or a date range of at most 31 days.
   - One tab per exception type: **Post-voids**, **Voids**, **Refunds**.
   - Every row in the window is listed, whether or not it is over a threshold.
   - The page works the same for `member` (own stores only) and owner/admin (any store).
2. **"By employee" view** in the same page.
   - Per employee ID for the window: transactions, void rate, post-voids, refunds, no-receipt refund %, self-approved refunds, and amounts.
   - Each rate is shown next to the store average.
   - Employees under a minimum volume are labelled "low volume" and not highlighted.
   - Owner/admin can compare across stores. A member sees only their stores' employees.
3. **Select rows → Take action**, reusing the existing incident-case path.
   - Creating a case from the report first saves the run as a **review finding** (option a).
   - Everything downstream (case service, evidence re-check, one-open-case-per-row, receipt drawer, Take action menu, police report) then runs unchanged.
4. **Recorded outcome without a case.** The person can close the review finding as "No issue found" or "Coaching" and give a reason, using the existing finding status actions.
5. **Weekly template.**
   - A new workflow template, "Weekly POS exceptions review", scheduled Monday 07:00 in the project timezone.
   - It sends the workflow owner a 7-day summary: per store counts and amounts, plus the top employee IDs by normalized rate.
   - It links to the report page with the filters already set.
   - It never creates a finding or a case and never drafts a report.
6. **One server function** produces the report: rows plus the employee rollup. The page, the weekly template, and later chat (card P1 #7) all call it. There is one definition and one permission check.

## Non-goals

- No new DAAB metrics and no new rules. No change to how the daily analysis finds alerts.
- No sending anything outside the product, no automatic cases, no police-report drafting from a schedule.
- No names. No mapping from LAAM users to POS employee IDs, so the system does not detect when a manager reviews their own transactions.
- No chat entry. That is P1 #7, which reuses goal 6.
- No live video integration beyond what Review items already shows (`EvidenceVideo` when configured).
- No CSV export of the report (later, if asked).

## Anti-goals

These count as failures even if the feature otherwise works:
- Any wording, colour or ranking that implies an employee is stealing. The page states "Exceptions are reasons to review, not conclusions."
- Review findings showing up in places they don't belong:
  - Needs attention
  - Home counts or widgets
  - the daily briefing
  - alert notifications
  - finding-based workflow triggers
  - chat intel tools that list alerts

  They are a person's working record, not detections.
- A member seeing any row, employee or total from a store outside their scope, through the page, the API, the case path or the weekly template.
- Showing **0** when the data source cannot answer, for example when a store sends no void records. Show "Not available for this data" instead, as Home does.

## Data (verified 2026-12-12 against `ennam.kg.packs` retail pack 0.7.8)

All rows come from DAAB `kg_get_evidence` (`POST /intel/evidence`). Review items uses the same source, through the same bridge and `dims_filter` scope pinning.

| Tab | Metric (evidence) | Rows carry | Rule(s) whose finding may cover the row |
|---|---|---|---|
| Post-voids | `retail.post_void_count` (dims `location_id`) | void_id, sale_id, voided_at, location, terminal, **employee_id**, amount, reason_code, original sold_at, original receipt_number | RET-VOID-002 |
| Voids | `retail.void_rate` (dims `location_id, employee_id`) | void rows; the tab hides `void_kind = post_void` rows, which have their own tab (columns added by the pack change below) | RET-VOID-001 |
| Refunds | `retail.refund_rate` (dims `location_id, employee_id`), the metric of RET-REF-001, so rule, metric and evidence agree | refund rows incl. has_receipt, approver_id, method (columns added by the pack change below where missing) | RET-REF-001, -002, -004 |

Employee rollup (goal 2):
- Rates come from `kg_get_metrics` with numerator and denominator:
  - `retail.void_rate` (employee dim, denominator = transactions started)
  - `retail.refund_rate`
  - `retail.no_receipt_refund_pct`
- Post-voids per employee are counted from the post-void evidence rows, divided by the same employee's transactions (the `void_rate` denominator).
- Self-approved = refund rows where `approver_id = employee_id`.
- The store average is the same ratio over the store.

**Pack change (small, evidence-only). Builder check, my call:** `void_rate.sql` evidence today returns only `void_id, voided_at, amount, post_tender`, and refund evidence lacks some columns. Add, without changing which rows are returned:
- `void_rate.sql`: `location_id, employee_id, terminal_id, sale_id, void_kind, reason_code`
- `refund_rate.sql`: whatever is missing of `refund_id, location_id, terminal_id, employee_id, approver_id, has_receipt, method, original_sale_id, reason_code, amount`

`location_id` must be present in every evidence the report reads, because the LAAM sanitiser cannot scope rows without it (`evidence-page.ts`). A void row opens its `sale_id` in the receipt drawer.

Also:
- Add two columns to `retail/daab/evidence/post_void_count.sql`:
  - **original tender**: the dominant payment method of the voided sale, or `mixed`
  - **minutes from sale to void**
- No metric SQL or metric version changes, so this must not trigger a history recompute. The builder confirms that an evidence-only edit needs no `version:` bump and plans the pack release per the memory rule "pack bump needs crosswalk pins".
- If the tender is unknown for a crosswalk, the column is empty, not "cash".

**Data limits:**
- `retail.post_void_count` has no employee dim. That is why its rollup is counted from rows.
- Evidence pages are at most 200 rows. The report pages through them; a 31-day, all-stores window may need several calls. The page shows a total count and pages the table.
- If a project lacks a metric (DAAB reports it unavailable), its tab says so instead of showing an empty table.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **1 (chosen)** | Report page plus a weekly workflow template. Selection happens on the page; the workflow schedules and notifies | Lists come from code, not a model (fast, exact, cheap). Covers A and B. Selection lives on the page, not inside a workflow run |
| 2 | Everything inside Workflows: run-time inputs (store, day) and a "pause for selection" step | Matches the card wording literally, but needs a large engine change (paused runs, resume, permissions on resume), about 2–3x the work. Managers rarely open run views |
| 3 | "Show the whole day" toggle on Review items | Cheapest, but only reachable when an alert exists, so it misses scenario A |

**How a case is created from the report:**

| | Option | Trade-off |
|---|---|---|
| **a (chosen)** | Save the report selection's run as a **review finding** (`origin = 'review'`), then call the existing `createIncidentCase` | All case invariants are reused (traceability, evidence re-check, dedupe). Needs the finding consumers listed under Anti-goals to exclude `origin = 'review'` |
| b | Let cases exist without a finding | A second branch of create, evidence re-check and dedupe. More code and more risk |

## Design

### 1. Report service (LAAM, server)

`runExceptionReport(scope, { locationIds, from, to, kinds })` returns, per kind:
- rows
- a total count
- `available: boolean`
- for each row, the id of the **rule finding** whose evidence covers it, if one exists
- the employee rollup

Rules for the service:
- `scope` is the caller's LAAM project and role scope, the same object Review items uses.
- Requested stores are **intersected** with the caller's stores. A member asking for another store gets nothing for it, and the response does not reveal that the store exists.
- `to` is exclusive, matching DAAB.
- The default window is the business project's as-of day (the Home anchor rule: `dashboardAnchor` in `home/load.ts`).

**Threshold context.** Thresholds apply to aggregates, not to single rows. Only RET-VOID-002 is a per-store, per-day count, so only the Post-voids tab gets the header line; Voids and Refunds rules are 30-day per-employee peer comparisons and show only the row badge (builder check, my call). The page shows threshold context two ways:
- a header line per store and day, for example "3 post-voids · threshold 1 · over"
- a row badge "In alert →" linking to the covering rule finding

Rows not covered by an alert are still listed. That is scenario A.

**Audit.** Every run writes `auditLog` with action `pos_exceptions.run`, target = project, and a payload of filters and counts (no row data).

### 2. Page

**Route.** Under the intel area, next to Cases. The builder picks the path, for example `/home/exceptions`. Add a nav entry visible to roles that can see intel.

**Layout:**
- Filter bar: store select (only stores in scope; "All my stores" default), date or range, kind tabs.
- A "By employee" toggle.
- Table reuse:
  - the Review items table styling (`styles.table` plus `styles.evidenceTable`: horizontal scroll, sticky first column)
  - row checkboxes
  - clicking a row opens `ReceiptDrawer`
- **Post-void columns:** time, receipt, terminal, employee ID, amount, original tender, minutes sale→void, reason, In-alert badge.
- **Refund columns:** add has-receipt and approver ID, plus a "self-approved" badge.
- **By-employee view:**
  - one row per employee ID with rates against the store average
  - sorted by the post-void rate gap by default
  - low-volume rows dimmed with a "low volume" label (minimum volume: the builder proposes a constant, for example 30 transactions in the window, and says where it lives)
  - clicking an employee filters the row tabs to that ID
- A banner: "Exceptions are reasons to review, not conclusions. Do not contact an employee about a review before it is complete."
- **Selection bar:**
  - "Create incident case" when every selected row is in **one store and one kind**. The existing case rule is one store per case, and one rule per finding.
  - Otherwise the bar explains why it is disabled.
  - The existing "already in case INC-…, add to it" flow is reused.
- i18n: en, vi and zh, like the rest of intel.

### 3. Review finding (option a)

**Schema.**
- `finding.origin text not null default 'rule'` (`'rule' | 'review'`)
- `finding.createdBy` (nullable; set for review)
- one migration

**Creation.** A review finding is created **only** when a person creates a case or records an outcome from the report.
- `ruleId`: the kind's primary rule (post-voids → RET-VOID-002, voids → RET-VOID-001, refunds → RET-REF-001).
- `ruleVersion`, `packVersion`, `thresholdParams`: the rule's current values. They record which rule version was in force, not that the rule fired.
- `metricKey`: the kind's metric.
- `dims`: `{location_id}` (plus `employee_id` when filtered).
- `locationIds`: `[store]`.
- `evidenceRefs`: the report window and filters, so the existing evidence re-check reproduces the rows.
- `currentValue`: the selected count.
- `severity` `info`, a neutral `confidence`, `priorityScore` 0.
- `wording`: "Reviewed by a person from the POS exceptions report".
- `dedupeKey`: `review:<userId>:<kind>:<store>:<from>:<to>`, with **no selection hash** (builder check, my call). One review finding per person, kind, store and window, so "already in case INC-…, add to it" works for later selections in the same window. Replay idempotency stays on the case's own idempotency key.
- **When every selected row is "In alert" under one rule finding**, the action uses that rule finding instead of creating a review finding. The case then links to the real alert, like Review items. Rows covered by a different finding than the target case's can't be added (existing rule); the bar names the case and links to it.
- `briefEligible`: false.
- `status`: `acknowledged` (an existing status; there is no `in_review` finding status). Creating a case leaves it unchanged, as for rule findings.

**Consumers that must exclude `origin = 'review'`.** The builder enumerates them from code; this list is the minimum:
- Needs attention list and its counts
- Home widgets
- the daily brief
- alert notifications and reminders
- finding-action workflow triggers (`pos-exceptions-review` and any other finding-action template)
- chat intel list tools
- analysis-run dedupe and resolution (a rule run must never update, resolve or reopen a review finding)

The finding detail page and Cases still show it, labelled "Opened from the POS exceptions report by <user>".

**Outcome without a case (builder check, my call).**
- "Reviewed: no issue" maps to `dismiss` with the reason. "Reviewed: coaching" maps to `resolve`, with an optional reason added to `resolve` (stored in the finding event payload, `outcome: "coaching"`). No new statuses.
- The rows it covered are stored in a new table `finding_review_item (findingId, projectId, itemKind, itemId, outcome, createdBy, createdAt)`, unique per `(findingId, itemKind, itemId)`. Rerunning the report shows a "Reviewed: no issue / coaching" badge on those rows, and the finding page lists them. A row already reviewed can be reviewed again (new outcome replaces the badge; history stays in events).

### 4. Weekly template

- Workflow template "Weekly POS exceptions review" (en, vi, zh), in `presets/templates/sales.yaml` next to `pos-exceptions-review`.
- Schedule: Mondays 07:00, project timezone. Window: the 7 days ending at the as-of day.
- Graph:
  1. A deterministic node calls `runExceptionReport`. Add it as an internal connector action, like `laam_cases.case_create`, e.g. `laam_intel.exceptions_summary`. It needs no connection or consent, is never shown in chat tools, and is read-only.
  2. An optional agent node writes a 3–5 line summary from that output only.
  3. Delivery: the existing run-terminal notification to the workflow owner (see 4b). No email.
- Scope: the run executes as the workflow owner and is limited to that owner's stores. A member-owned copy summarises only the member's stores.
- The summary contains store totals, the top 5 employee IDs by normalized gap (low volume excluded) and deep links to the report. It contains no row-level customer or payment details.
- It cannot reach `case_create`. The existing `CaseCreateOutsideAlertError` guard keeps working; add a test.

### 4b. Workflow schedules honour their timezone (app-wide, owner decision 2026-12-12, 1a)

- Today the workflow cron runs in **server-local time** (`workflow/cron.ts`, "TZ = server-local for v1") and ignores `workflow_schedule.timezone`, which defaults to `Asia/Ho_Chi_Minh`. The analysis scheduler already uses `nextRunInTimeZone` (`intel/admin/repo.ts`).
- Change: **every** workflow schedule computes `nextRunAt` with `nextRunInTimeZone(cron, now, schedule.timezone)`, at create, update, after each run, and on resume. One change, all schedules. Owner: "nobody uses it yet", so no migration of existing schedules' wall-clock times is needed; existing rows keep their stored timezone and their next run is recomputed once.
- **No new settings page.** The timezone source already exists:
  - business projects have a timezone (Settings → Business projects);
  - the schedule form gets a timezone select. Its default is the timezone of the business project the workflow reads, else the user's only business project, else the browser timezone;
  - the schedule card already shows the timezone; it keeps doing so.
- The column default `Asia/Ho_Chi_Minh` stays for old rows but new schedules always write an explicit timezone.
- Templates may declare a schedule (`schedule: { cron, timezone: project }`). Activating such a template creates the schedule **enabled**, in the project's timezone. Only the weekly template uses it now.

**Recipients (owner decision 2026-12-12, 2a).** The weekly summary goes to **the workflow's owner only**, through the existing run-terminal notification, which links to the run; the run output carries the summary and the deep links to the report. An owner/admin who installs it gets all stores; a member gets their stores. No fan-out, no email in this release.

### 5. Permissions summary

| Action | member | admin / owner |
|---|---|---|
| Run report / view rows | own stores | all stores |
| viewer role | cannot open the page (it exposes employee IDs; fair-process call, my call) | n/a |
| By-employee view | own stores' employees | all, cross-store |
| Create case / record outcome | per existing `mayAct` | per existing `mayAct` |
| Use weekly template | yes, scoped to own stores | yes |

Server enforces every row; the UI only mirrors.

## Demo acceptance (NRF POSLog local workspace)

1. **member.poslog** (store 00440):
   - Open POS exceptions for 2026-12-09. Post-voids shows the $106.50 post-void with tender Check and the minutes to void.
   - Raise the RET-VOID-002 threshold to 5 (no alert). Rerun the analysis. The row is **still listed**, with no In-alert badge.
   - Select it → Create incident case. A review finding is created, and the case links to it with rule RET-VOID-002 at its current version.
   - Draft police report → Export works as before.
   - Replaying the same create returns the same case.
2. member.poslog cannot see stores 00441–00444 anywhere: filter, URL, API, employee view.
3. **owner.poslog**:
   - By employee for the last 7 days: every rate has its store average next to it, and low-volume employees are labelled.
   - Clicking an employee filters the rows.
4. Mark a selection "reviewed: no issue" with a reason. It is not counted anywhere on Home or Needs attention, and appears on the finding detail page with the reason.
5. Weekly template:
   - "Run now" sends owner.poslog an in-app summary with working links.
   - No finding or case is created.
   - Reaching `case_create` from it fails with the existing error.
6. A project without void records shows "Not available for this data" on the Post-voids and Voids tabs, not empty tables or zeros.

## Left to the builder

- The route path, nav placement and component split.
- The low-volume constant, its value and where it lives.
- How the evidence re-check reproduces a review finding's rows from `evidenceRefs`. It must reuse the existing re-check.
- The exact internal connector name for the weekly node and how its output reaches the notification.
- Paging strategy for large windows, within DAAB's 200-row page cap.

## Sources

- Agilence, "POS exception reporting": blog.agilenceinc.com/pos-exception-reporting-how-lp-teams-use-transaction-data-to-detect-fraud
- FitGap, "Stopping shrink at the register with real-time exception monitoring and coaching loops" (detect / verify / act, peer comparison)
- Lifelong POS, "Employee theft red flags" (post-void after tender, void rate per cashier, manager–cashier pairs)
- Minnesota State Auditor, "Cash register theft schemes: voids and returns"
- NRF 2026 Impact of Theft & Violence press release (fraud and return fraud rising)
- Mangoapps employee-theft investigation SOP template (do not contact the employee before review; evidence handling)
