# POS exceptions report (run on demand + weekly review): design (v3)

- **Date:** 2026-12-12
- **Source:** Trello card #9 "[LAAM] Prescriptive Analytics MVP", section 2 ("Run report → Review findings → Select rows → Take action"). This is P0 #4 of the card's task list.
- **Decisions:** owner chat, Danh, 2026-12-12: approach 1, option a; schedules use their timezone app-wide (1a); the weekly summary goes to the run's user (2a).
- **Builds on:**
  - `2026-12-10-incident-case-design.md`: incident cases, `case_create`, and the existing alert-action template `pos-exceptions-review`, which stays as is.
  - `2026-12-11-rule-thresholds-settings-design.md`.
- **Review history:**
  - builder check;
  - Opus review 1, `.superpowers/sdd/2026-12-12-pos-exceptions-spec-review.md` → v2;
  - Opus review 2, `…-spec-review-2.md` → v3;
  - Opus review 3, `…-spec-review-3.md` → v3.1 (this file): R1 plus minors.

  Each changed point cites its finding id (`[C1]`, `[N2]`, …).

## Intent

Today POS exceptions are reachable only through an **alert**: the daily analysis must first fire a rule (for example RET-VOID-002 for a store) before anyone can review rows and open a case. Loss-prevention work also starts from the other end.

**A. Store manager: "something happened, show me that day".**
- Example: the drawer at 00440 was $106.50 short on 2026-12-09, and a customer called saying they paid by check and got no receipt.
- The manager needs **every** post-void, void and refund for that store and day, including those under any threshold.
- They pick the suspicious row and open a case.

**B. Owner / admin: "the weekly review".**
- Every Monday they get a 7-day summary across stores, showing which employee IDs stand out against their peers.
- They drill into the same report and act the same way as in A.
- This is a notification only.

**Industry practice followed** (POS exception-based reporting, as Agilence, Appriss and others do it):
- **Detect:** rules plus peer comparison.
- **Verify:** receipt detail and video.
- **Act:** consistently, with a documented outcome.
- **An exception is a reason to look, not proof.**

This design takes the following from that practice:
1. **Rates, not raw counts.** Compare employees by rate against the **other** employees' pooled rate (leave-one-out, the same as the rules' `peer_average`). Use each rule's own minimum-volume bar, and require at least 2 events before highlighting anyone. [I13]
2. **Post-voids: cash, timing and cashier.** The classic skim is: ring a sale, take the cash, void it after the customer leaves. So the useful columns are the **original tender**, the **minutes from sale to void**, and the **original cashier**. The original cashier (`sale.employee_id`) is often not the same person who keyed the void, who may be a supervisor. [I12]
3. **Refunds: receipts and approvers.** Show no-receipt refunds and refunds where **approver = cashier**. That is a data observation only: some POS stamp the cashier as approver when no override was needed. [M12]
4. **Every review ends in a recorded outcome:** no issue, coaching, or case. Only a case escalates.
5. **Fair process:**
   - employee IDs only;
   - nothing outside the person's stores;
   - outcomes are visible only to the people responsible for them;
   - an audit trail of who ran which report and who looked at one employee.

## Goals

1. **Report page "POS exceptions".**
   - Filter by store and by a day or a date range of up to 31 days.
   - Tabs: **Post-voids**, **Voids**, **Refunds**.
   - Every row in the window is listed, over a threshold or not.
2. **"By employee" view** in the same page. Per employee ID, show rates next to the peer rate, plus amounts. Detail is in §1.
3. **Select rows → Create incident case**, through a report-specific route [C4]. Behind it sits a **review finding** (option a), so the case service, evidence re-check, one-open-case-per-row, receipt drawer and police report all run unchanged.
4. **Recorded outcome without a case.** "Reviewed: no issue" and "Reviewed: coaching" are stored **per row**. They never change any finding's status. [C1]
5. **Weekly template** "Weekly POS exceptions review": a 7-day summary in the run output, plus links into the report, delivered by the existing "Workflow finished" notification to the run's user.
6. **One server function** `runExceptionReport` serves the page, the weekly node and, later, chat (P1 #7).
7. **App-wide:** workflow schedules run in their stored timezone (§5).

## Non-goals

- No new DAAB metrics and no new rules. The analysis behaves the same.
- Nothing is sent outside the product. No automatic cases. Nothing drafts a police report on a schedule.
- No names. No LAAM-user ↔ POS-employee mapping.
- No chat entry yet (P1 #7). No CSV export. No video beyond what Review items already shows.
- No dedicated weekly-summary notification type, and no email (2a).

## Anti-goals (failures even if it "works")

- Wording, colour or ranking that implies theft. The page states: "Exceptions are reasons to review, not conclusions. Do not contact an employee about a review before it is complete."
- Review findings appearing where detections belong (the full list is in §3).
- A user seeing rows, employees, totals or outcomes outside their store grant, through the page, API, case path or weekly node.
- Showing **0** when the project cannot answer: the metric is unmapped or disabled. In that case show "Not available for this data". A store with a void mapping and no voids correctly shows 0. [M8]

## Data (retail pack 0.7.8, verified by review)

All rows come from DAAB `kg_get_evidence` through LAAM's scoped intel provider, the same path Review items uses.

| Tab | Evidence of | Primary rule (for the case record) | Case action exists in pack? |
|---|---|---|---|
| Post-voids | `retail.post_void_count` (dims `location_id`) | RET-VOID-002 | yes |
| Voids | `retail.void_rate` (dims `location_id, employee_id`); the tab hides `void_kind = post_void` rows | RET-VOID-001 | no; the report route does not need one [C4] |
| Refunds | `retail.refund_rate` (dims `location_id, employee_id`), the metric of RET-REF-001 | RET-REF-001 | yes |

### Pack change: 0.7.8 → **0.7.9** (pack bump with crosswalk pins and Go test pins; **no metric header or `version:` change**, so no recompute and no change to when RET-VOID-002 is available) [C2, N1]

**`evidence/post_void_count.sql`: add columns built from `void` and `sale` only**
- `minutes_to_void`
- `sale_employee_id`: the original cashier. [I12]

**Original tender is filled in LAAM, not in the pack.** [N1] Adding `tender` to the metric's `requires`, even as optional, switches the metric off when the tender mapping is missing, still a draft, or in another source (`availability.go:99-116`).
- The report reads the original sale (the row's `sale_id`) through the existing record API (`kg_get_record`, `tenders` section: `tender_type`, `amount`) for the rows on the **visible page only**. That is at most 50 per page, with concurrency 5 [m14].
- The dominant `tender_type` is taken over tenders with `amount > 0`. Post-void reversals are negative, so they drop out [m10]. The result is `mixed` when there is no single dominant method, and "—" when unknown or when the call fails.
- Post-voids are rare (a few per store-day), so the cost is bounded.

**`evidence/void_rate.sql`: add columns** `location_id, employee_id, terminal_id, sale_id, void_kind, reason_code`.
- Also apply the metric's return-sale exclusion, so evidence rows equal the metric's numerator. [I13]
- This changes only which rows are shown, never metric values.

**`evidence/refund_rate.sql`: add columns** `reason_code` and `receipt_number`. [M4]

**Why `location_id` on every row:** rows from a multi-store window must each be attributable to a store. Without the column the sanitiser keeps the rows and relies on source scope. [M5]

### Employee rollup [I12, I13]

| Rate | Numerator / denominator | Low-volume bar (from the rule's effective params) |
|---|---|---|
| Void rate (includes post-voids, as the metric does; the UI says so [m6]) | `retail.void_rate` num/den per employee | RET-VOID-001 `min_transactions` (default 50) |
| Post-void rate | post-void rows counted by `sale_employee_id` ÷ that cashier's transactions (`void_rate` denominator) | same as void rate |
| Refund rate (value) | `retail.refund_rate` = refund $ ÷ net sales $ | RET-REF-001 `min_sample` (10 refunds) |
| No-receipt refund % | `retail.no_receipt_refund_pct` num/den | RET-REF-001/002 effective bar |

Rules for computing and showing the rates:
- Pool ratios as Σnum/Σden over the window, with explicit `group_by: [location_id, employee_id]`.
- **Peer rate** is leave-one-out: the same ratio over the other employees in the same store, or across stores for owner/admin when "Compare across stores" is on.
- **Gap** is the employee's rate divided by the peer rate, the same notion as the rules' `peer_multiple`.
- Highlight an employee only when they are over the volume bar **and** have ≥ 2 events.
- Under the bar, the row says "low volume" and is never ranked.
- "Voided by" (`void.employee_id`) appears as its own count: authoriser clustering, the same idea as approver clustering for refunds.

### Limits [I3, I4]

- DAAB pages are capped at 200 rows and carry no total.
- For a restricted user, DAAB requires `dims.location_id`, so "All my stores" fans out **one call per store per page**.
- Hard cap: **2,000 rows per tab per request**. Beyond the cap the table shows the first rows, a total of "≥ 2,000" and "Narrow the stores or dates".
- The by-employee rates come from metrics and are not capped, **except the post-void counts**, which are built from rows [N6]. When the post-void rows hit the cap:
  - the post-void columns show "partial";
  - the default sort falls back to the void-rate gap;
  - the weekly top 5 leaves post-voids out and says so.
- A 12 s timeout per call applies, and the calls are billed as org MCP usage, the same as Review items.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **1 (chosen)** | Report page plus a weekly workflow template. Selection happens on the page | Deterministic lists. Covers A and B. Selection is not inside a workflow run |
| 2 | Everything in Workflows: run inputs and a "pause for selection" step | Literal match to the card. A large engine change, about 2–3x the work |
| 3 | "Show whole day" toggle on Review items | Only reachable when an alert exists, so it misses A |

| | Case from the report | Trade-off |
|---|---|---|
| **a (chosen)** | A **review finding** (`origin = 'review'`) backs each case opened from the report | All case invariants reused. Review findings must be kept out of detection surfaces (§3) |
| b | Cases without a finding | A second create, re-check and dedupe path |

## Design

### 1. Report service: `runExceptionReport(scope, { locationIds, from, to, kinds, employeeId? })`

**Scope and stores**
- `scope` is the caller's intel scope, the same as Review items.
- Stores are intersected with the caller's **store grant** (`storeGrantFor`). Owner, admin and chain-wide personas get `*`. A store outside the grant is silently dropped, and the response does not reveal that it exists. [M6]

**Window**
- `to` is exclusive.
- The default window is the business project's as-of day (`dashboardAnchor`, `home/load.ts`).

**Returns, per kind:**
- `available: boolean`: false when DAAB reports the metric unmapped or disabled;
- `rows`: up to the cap, plus `total` or `totalAtLeast`;
- `coverage`, defined below;
- `outcome`, from §4, only for viewers allowed to see outcomes;
- the employee rollup.

**Employee filter.** For post-voids it is applied **in LAAM**, after fetching, on `sale_employee_id` or `employee_id`. Post-void dims stay `{location_id}`, because DAAB rejects unknown dims. [I2] For voids and refunds it is passed as `dims.employee_id` **for display only**. Cases and outcomes always use `{location_id}` [N2].

**Coverage, the "In alert" badge** [C3]
- A row is covered by a finding when all of these hold:
  - `origin = 'rule'`;
  - its status is active;
  - its `lastRunId` is the project's **latest succeeded run**;
  - its `ruleId` belongs to the tab's rules;
  - the row's id is in that finding's evidence (fetched through the existing `findingEvidenceItems`, bounded at 500 rows per finding).
- Candidates are the latest run's active findings in scope for the tab's rules, usually a handful. Fetch them in parallel. **Bound:** at most 10 candidate findings per tab. Beyond that, badges are skipped and a note says "alert links unavailable for this range".
- When a row is covered by several findings, show the one with the highest `priorityScore`.
- The badge **links** to that alert. It does not change where a case goes (§3).
- Rows from older days whose alert has since moved on are simply not badged. That is accepted and stated in the UI tooltip: "Part of the current alert".

**Threshold header (Post-voids tab only)** [I11]
- One line per store and day: "3 post-voids · $X · alert at ≥ {min_count} or ≥ ${min_amount}".
- The values are the **effective** params: pack defaults merged with project and store overrides, through the same resolver the analysis uses.
- Voids and refunds rules are 30-day peer rules, so those tabs have no header.

**Audit** [M1]
- `auditLog` action `pos_exceptions.run`. `target` is JSON holding ids and enums only: stores, from, to, kinds, `employeeId` when filtered, and counts.
- Opening the by-employee view filtered to **one** employee writes `pos_exceptions.employee_view`. [I14]

### 2. Page

**Route, nav and access**
- Route under the intel area next to Cases; the builder picks the path. A nav entry for roles that can see intel.
- **Viewers** can open the report rows read-only, the same data Review items already shows them. They cannot act and **cannot open By employee**: the cross-store employee comparison is the fair-process-sensitive part. [M7]

**Layout**
- Filter bar: stores in grant ("All my stores" by default), date or range, kind tabs, By employee toggle.
- The table reuses Review items styling: horizontal scroll, sticky first column, checkboxes, and a row click that opens `ReceiptDrawer`. A void row opens its `sale_id`.
- **Post-void columns:** time, receipt, terminal, original cashier, voided by, amount, original tender, minutes to void, reason, In alert badge, Reviewed badge.
- **Refund columns:** add has receipt, approver, and an "approver = cashier" badge.
- **By employee:**
  - sorted by the post-void gap;
  - low volume dimmed;
  - clicking an employee filters the row tabs.

**Banner (always shown):** "Exceptions are reasons to review, not conclusions. Do not contact an employee about a review before it is complete."

**Selection bar**
- *Create incident case* is enabled when every selected row is **one store, one kind**, and the case window (§3) has ≤ 500 evidence rows. Otherwise it is disabled with the reason.
- *Reviewed: no issue* and *Reviewed: coaching* need a short note.
- The existing "already in case INC-…" response is shown with a link. Adding to it works only when the case's finding is the same review finding: same person, kind, store and window. This limit is documented. [M10]

**Languages:** en, vi, zh.

### 3. Review finding and the case route [C4, I1, I3, I5, I6, I14, M9]

**Schema**
- `finding.origin text not null default 'rule'`, values `'rule' | 'review'`.
- `finding.createdBy text null`.
- One migration.

**Created only by** `POST /api/intel/exceptions/cases`, the report route.

**Request:** `{ kind, locationId, from, to, items: ItemRef[], idempotencyKey }`, where `from` and `to` are the **case window** computed by the client [m11]. [N2] An `ItemRef` is only `{kind, id}`, so the store and the window must be sent.

**Server steps**
1. Check the caller may act: `mayAct` rules plus store grant.
2. Check the project has not disabled `<primaryRule>:create_case` in `disabledFindingActions`. The Voids tab's rule RET-VOID-001 has no such key, so it can't be turned off. This is stated in the UI help text.
3. **Re-scan on the server.** Fetch the kind's evidence for `locationId` over `[from, to)`, with dims always `{location_id}` [N2].
   - Every item must be in the result. Otherwise return 400 `items_not_in_evidence`.
   - Take each item's day from the evidence row, not from the client.
4. The **case window** is the smallest whole-day range covering the selected rows [I3]. The client sends it as `from`/`to`, and the server scans only that window, with one bounded scan of up to 501 rows [m11]:
   - more than 500 rows returns 400 `window_too_large`;
   - every item must be found in the scan.
5. Find or create the review finding with `dedupeKey = review:<userId>:<kind>:<store>:<windowFrom>:<windowTo>`.
6. Call `createIncidentCase(scope, { actionKey: null, items, idempotencyKey, source: "exceptions_report" })`. Add `exceptions_report` to `CaseSource`.
7. Steps 5–7 run under `pg_advisory_xact_lock(hashtext(dedupeKey))` [m13]. If case creation fails and this request created the finding, delete it with `DELETE … WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM incident_case WHERE "findingId" = $1)`. A concurrent request that already attached a case keeps the finding. [M9, N8]

**Review finding values** (every NOT NULL column) [I6]

| Column | Value |
|---|---|
| `ruleId`, `ruleVersion`, `packVersion` | tab's primary rule (table above), current versions |
| `metricKey` | tab's metric |
| `dims` | always `{location_id}` [N2] |
| `locationIds` | `[store]` |
| `evidenceRefs` | metric, case window, dims |
| `currentValue` | selected count |
| `expectedValue`, `variance`, `variancePct`, `estimatedImpact`, `impactUnit` | null |
| `comparison`, `confidenceReason`, `priorityComponents`, `contributingFactors`, `dataStatusSnapshot` | `{}` or `[]` |
| `severity` | `low` |
| `severityReason` | `"opened from report"` |
| `confidence` | 1 |
| `priorityScore` | 0 |
| `recommendedAction` | `""` |
| `defaultOwnerRole` | `store_manager` |
| `wording` | "Opened by a person from the POS exceptions report (no alert)" |
| `thresholdParams` | **null** [I5] |
| `thresholdStatus` | `confirmed` |
| `sampleSize` | selected count |
| `briefEligible` | false |
| `status` | `acknowledged`, **for life** [C1] |
| `lastRunId` | **always null** [I1] |
| `createdBy` | the caller |

The finding detail page hides the comparison, confidence, priority and recommendation blocks for `origin = 'review'`, and shows a localized origin label instead. The stored English `wording` is never rendered [m9].

**Keeping review findings out of detection surfaces** [I1]
- **Protected by the invariant `lastRunId IS NULL`.** These read through `findingsOfRun`:
  - brief
  - Home "Needs attention"
  - chat list and handles
  - `resolveBareRecordId`
  - workflow `intel_list_findings`

  Add one test per surface that fails if a review finding were returned.
- **Explicit filters needed:**
  - **All findings list** (`findings-list-load.ts`): exclude `origin = 'review'`.
  - **Finding action menu** (`loadFindingMenu`): returns `[]` for review findings. No tasks, no finding-action workflows, no Take action.
    - With no tasks, review findings also never reach Home carried items, reminders, task notices or mail, or overdue resurfacing. Add a test that the menu is empty.
  - **Analysis dedupe**: add a test that a `review:` key can never collide with an engine `ruleId:dimsHash` key.
- **Harmless, stated:**
  - the source lock (`noDataYet`) counts review findings as data;
  - store pickers already show the store.

**One choke point for review findings** [N3, N4]
- **Visibility** [R1]. `findingVisible` stays **unchanged**: it is a synchronous location check used by about 10 callers, including assignee eligibility.
  - Add a new async server-only `reviewFindingAllowed(finding, userId)`. It returns true when `origin !== 'review'`. For a review finding it returns true only for:
    - the creator;
    - an org owner or admin (`users.role`; a chain-wide persona is **not** enough);
    - a user with `loadCase(...).canManage` on a case linked to the finding.
  - Call it **after** `findingVisible`, never inside it, in `locateFinding`, `findingContextForUser`, `guardTask` and the chat `findingById` deps (`chat/hook.ts`). The finding page and the evidence/receipt routes are covered through `locateFinding`/`findingContextForUser`.
  - Add one not-found test per gate.
- **Commands.** `prepareFindingCommand` (monitor, dismiss, resolve) and `prepareCreateTask` (including free tasks with no `actionKey`) refuse `origin = 'review'` with `action_unavailable`. The finding detail page hides the command and task buttons for review findings [m12]. This enforces "acknowledged for life, no tasks". `loadFindingMenu` returns `[]` as stated above.

**What the case and packet say** [I5]
- For a case whose **own** `source` is `exceptions_report` (the case's source, not a join to its finding) [m5]:
  - the case header says "Opened from the POS exceptions report by <role> on <date> (no alert)";
  - the PDF says the same instead of "Detected by {rule} v{n}" and prints no thresholds;
  - the AI-check context gives the rule only as "type of exception" and states that no rule fired.
- `ruleId` and `ruleVersion` stay on the case for traceability: which definition of "post-void" was in force.

### 4. Outcomes without a case [C1, M3, I14]

**New table `exception_review`**

| Column | Notes |
|---|---|
| `id` | |
| `projectId` | |
| `itemKind` | `void` or `refund` |
| `itemId` | |
| `outcome` | `'no_issue'` or `'coaching'` |
| `note` | text, 1–500 chars, required |
| `locationId` | |
| `createdBy` | |
| `createdAt` | |

- Index on `(projectId, itemKind, itemId, createdAt desc)`.
- **Append-only:** the latest row is the current outcome, and earlier rows are the history. A row can be reviewed again.
- No finding is touched. No rule finding is ever dismissed or resolved from the report.
- **Visibility:** the "Reviewed: …" badge, the notes and the history are returned only to:
- anyone who has reviewed that row (they see every note on it);
- owner and admin;
- managers of a case containing the row.

Other users see no badge.

**Write path** [N5]: `POST /api/intel/exceptions/reviews` with `{ kind, locationId, from, to, items, outcome, note }`.
- It uses the same server re-scan as the case route: items must be in the evidence, and `locationId` and the day come from the evidence row, not the client.
- Same permission as creating a case (`mayAct` + grant).
- One insert per item, in one transaction.
- **Audit:** `pos_exceptions.review`, with ids and enums in `target` and no note.
- A row with an outcome can still go into a case later. A row in an open case shows the case badge instead of the review badge. "In case" follows the same held-item rule as `heldOutcome` [m8].

### 5. Workflow schedules honour their timezone (app-wide; owner decision 1a: "nobody uses it yet") [I7, M2]

**One helper** `nextScheduleRun(cron, after, tz)` built on `nextRunInTimeZone` (`src/lib/intel/time.ts`). Every call site uses it:
- `workflow/schedule.ts`: tick and `countDueSlots`
- the schedule create and PATCH routes
- both resume paths: `workflow/data-access-gate.ts`, `presets/lifecycle.ts`
- `pause.ts` resume
- the client preview in `RecurrencePicker.tsx`, which shows times in the schedule's timezone

**Existing rows.** A one-off **TypeScript** step (the cron parser is TS, so SQL alone cannot do it), run at deploy and idempotent, recomputes `nextRunAt` for every enabled schedule in its stored timezone.
- Rows keep the stored `Asia/Ho_Chi_Minh`, so their wall clock moves from server-local UTC to Vietnam time. The owner accepted this.
- Without the recompute, each schedule would fire once more at the old slot.

**API changes**
- POST and PATCH validate `timezone` with `isAllowedTimeZone`. An invalid zone returns 400 and never reaches the tick, where it would auto-disable the schedule.
- PATCH accepts `timezone`.
- Enabling a schedule recomputes `nextRunAt`.

**No new settings page.**
- The schedule form gets a timezone select.
- Default: the timezone of the business project the workflow's intel node names. If it names none, the user's only business project. Otherwise the browser zone, sent by the client.
- The schedule card keeps showing the zone.

**Tests:** pin `TZ=UTC` in the vitest setup and make the schedule tests zone-explicit. Add a test that 07:00 America/New_York fires at 12:00 UTC in winter and 11:00 UTC in summer.

### 6. Weekly template [I8, I9, I10, M11]

**Template**
- "Weekly POS exceptions review" (en, vi, zh) in `presets/templates/sales.yaml`.
- The template schema gets an optional `schedule: { cron }`. Today the schema strips unknown keys, so it must be added explicitly.
- Because `createPresetFromTemplateDetailed` copies only name and graph, add a nullable column `workflows.suggestedSchedule jsonb` (`{cron}`). It is copied when the template is used and read by the schedule form. [N7]
- The template's schedule is a **suggestion**. When a user uses the workflow, the schedule form is **prefilled** with `0 7 * * 1` and the project timezone. The user arms it through the existing consent path. It is never auto-created.

**Graph**
1. A new intel read action `intel_exceptions_summary` (a `{connector: "intel"}` node through `runIntelRead`).
   - It runs under the **run user's** scope, bills to the run, and sets `intelRan`, which closes web egress downstream.
   - It takes a `project` argument, required when the user has more than one business project.
   - Window: the 7 days ending at the project's as-of day.
   - It is **excluded from chat and authoring tool lists**.
2. An optional agent node writes 3–5 lines from that output only. Its fixed system prompt carries the same "no accusation words, IDs only" rule as the case AI check.

**Output:** store totals, the top 5 employee IDs by gap (low volume excluded), and deep links to the report with filters set. No customer or payment details.

**Delivery:** the existing "Workflow finished" notification to the **run's user**. It links to the run, whose output is the summary. No fan-out, no email.
- Wording: "the run's user", never "the workflow owner". A member's schedule runs as the member, so it covers the member's stores only. [I10]

**Guard:** `intel_exceptions_summary` refuses viewer-role run users on the server. The graph cannot contain `case_create`. Keep the existing `CaseCreateOutsideAlertError` test and add one for this template.

**Rollout:** orgs that already installed the Sales template don't get new workflows automatically. The demo workspace re-applies the Sales preset or adds the workflow by hand; this is a runbook step.

### 7. Permissions

| | viewer | member (store grant) | admin / owner |
|---|---|---|---|
| Report rows | read-only, grant stores | grant stores | all |
| By employee | no | grant stores | all; can compare across stores |
| Create case / record outcome | no | per `mayAct` + grant | per `mayAct` |
| See outcomes and review findings | no | own, or as manager of a linked case | yes |
| Weekly template | no | runs as themselves (grant stores) | runs as themselves |

The server enforces every row; the UI mirrors it.

## Demo acceptance (NRF POSLog local workspace)

1. **member.poslog** (grant 00440):
   - POS exceptions for 2026-12-09 → Post-voids shows the $106.50 post-void with original tender Check, minutes to void and the original cashier.
   - Set RET-VOID-002 for 00440 to `min_count` 5 and `min_amount` 1,000. Check the store override. **Dismiss** the existing RET-VOID-002 finding for 00440, then rerun the analysis. The row is still listed, with no In alert badge, and the header reads "1 post-void · $106.50 · alert at ≥ 5 or ≥ $1,000". [C3, I11]
   - Select it → Create incident case → the case header says "Opened from the POS exceptions report … (no alert)". Draft police report → the export PDF has no "Detected by". Replaying the same create returns the same case.
2. member.poslog cannot see 00441–00444 anywhere: filter, URL, API, by employee, outcomes.
3. **owner.poslog**, By employee for the last 7 days:
   - each rate sits next to its leave-one-out peer rate;
   - low-volume IDs are labelled and unranked;
   - clicking an ID filters the rows and writes an audit row.
4. owner.poslog marks two refund rows "Reviewed: coaching" with a note:
   - the badges appear for the owner, not for member.poslog;
   - no finding is created or changed;
   - Home and Needs attention are unchanged.
5. Weekly template:
   - using it prefills Mon 07:00 America/New_York;
   - "Run now" produces the run output summary with working links, and the "Workflow finished" notification links to it;
   - no finding or case is created.
6. A project without a void mapping shows "Not available for this data" on Post-voids and Voids.
7. An existing workflow schedule, after migration, has `nextRunAt` recomputed in its stored zone. An invalid zone on PATCH returns 400.

## Left to the builder

- The route path, nav placement and component split.
- How coverage fetches are batched within the 500-row-per-finding bound.
- How the weekly node's output links are built.
- How the `nextRunAt` recompute step is wired into deploy. It must be idempotent.

## Sources

- Agilence, "POS exception reporting"
- FitGap, "Stopping shrink at the register…" (detect / verify / act, peer comparison)
- Lifelong POS, "Employee theft red flags"
- Minnesota State Auditor, "Cash register theft schemes: voids and returns"
- Oracle Simphony, "Employee threshold exceptions"
- NRF 2026 Impact of Theft & Violence
- Mangoapps employee-theft investigation SOP
