# POS exceptions report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use `superpowers:subagent-driven-development`. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** add a "POS exceptions" report that lists every post-void, void and refund for any store and date range, with a by-employee view, cases or outcomes from selected rows, and a weekly summary template. Also make workflow schedules run in their own timezone, app-wide.

**Architecture:**
- One server function, `runExceptionReport`, reads DAAB evidence and metrics through the scoped intel provider. It is the same path as `/home/transactions` and Review items.
- A new page `/home/exceptions` is built on that function.
- Cases opened from the report are backed by a **review finding** (`finding.origin = 'review'`), which is kept out of every detection surface.
- Row outcomes live in a new `exception_review` table.
- A new intel read node feeds the weekly template.
- Workflow schedules switch to a timezone-aware next-run helper.

**Tech Stack:** Next.js 16 App Router, React 19, Drizzle (Postgres), Vitest (`--project unit|integration`, never bare), retail pack SQL (DAAB Go engine), Go tests for pack pins.

**Spec:** `docs/superpowers/specs/2026-12-12-pos-exceptions-report-design.md` (v3.1, approved 2026-12-12). Read it before your task. It wins over this plan on any conflict.

## Global Constraints

**Repos**
- Repos are nested git repos on branch `task/improve_by_feedback_19112026`: `LAAM/`, `ennam.kg.packs/` and `ennam.kg.go/`. Commit with `git -C <repo>`.
- **Never** run `git stash`, `checkout`, `reset` or `push`.
- Only one integration-test runner may run at a time.
- LAAM tests: always `npx vitest run --project unit <path>` or `--project integration <path>`. Never use bare vitest: it rebuilds `laam_test`.
- Before each commit that touches LAAM UI or server code, run `npx tsc --noEmit`. The last LAAM task also runs `npm run build`.

**Exception kinds (exact)**

| `ExceptionKind` | metricKey | primaryRule | ruleIds | itemKind |
|---|---|---|---|---|
| `post_void` | `retail.post_void_count` | `RET-VOID-002` | `[RET-VOID-002]` | `void` |
| `void` | `retail.void_rate` (rows with `void_kind = 'post_void'` are hidden) | `RET-VOID-001` | `[RET-VOID-001]` | `void` |
| `refund` | `retail.refund_rate` | `RET-REF-001` | `[RET-REF-001, RET-REF-002, RET-REF-004]` | `refund` |

**Constants**
- Windows: `from` inclusive, `to` exclusive, at most **31 days**.
- Row cap: **2,000 rows per kind per request**.
- Case window: at most **500** evidence rows.
- Coverage: at most **10** candidate findings per kind.
- Tender fill: at most **50** rows per page, concurrency **5**.

**Review findings**
- Values are exactly as in the spec §3 table, including `severity: "low"`, `status: "acknowledged"` (permanent), `lastRunId: null` (permanent), `thresholdParams: null` and `briefEligible: false`.
- `dedupeKey = review:<userId>:<kind>:<store>:<from>:<to>`.
- `dims` is always `{location_id}`.

**Case source:** `CaseSource` gains `"exceptions_report"`. Case, PDF and AI-check wording keys on the case's own source.

**Copy (en, verbatim; vi and zh in the same dictionary entry)**
- Banner: "Exceptions are reasons to review, not conclusions. Do not contact an employee about a review before it is complete."
- Origin label: "Opened from the POS exceptions report by {role} on {date} (no alert)"
- Unavailable: "Not available for this data"
- Coverage overflow: "Alert links unavailable for this range"
- Cap: "≥ 2,000 · Narrow the stores or dates"

**Fair process**
- Employee IDs only.
- Outcomes and notes are visible only to reviewers of the row, org owner/admin (`users.role`) and managers of a case containing the row.
- Audit actions are `pos_exceptions.run`, `pos_exceptions.employee_view` and `pos_exceptions.review`. `target` is JSON with ids and enums only, never a note.

**Schedules:** every next-run computation goes through `nextScheduleRun(cron, after, tz)`. Zones are validated with `isAllowedTimeZone`.

**Pack:** retail and pharmacy `pack.yaml` go 0.7.8 → **0.7.9**. There is **no** metric header or `version:` change. Follow memory "pack bump needs crosswalk pins": bump every `canonical: …@0.7.8` and the Go test pins, then rerun the tests after the bump.

## Review Focus

1. **A member hand-crafts the API body** with another store's `locationId` or foreign item ids. Expect 404 or 400 and nothing written. Tests: Task 6 and Task 7 `rejects foreign store`.
2. **The same "Create case" is clicked twice in parallel.** Expect one finding, one case, and no orphan. Test: Task 6 `concurrent create`.
3. **A project without a void mapping.** The Post-voids and Voids tabs report `available: false`, not 0 rows. Test: Task 4 `unavailable metric`.
4. **DST week for a New York schedule.** It fires 07:00 local on both sides of 2026-03-08. Test: Task 2 `dst`.
5. **A review finding opened by id by a member** who is not its creator (chat tool, URL, task guard). Expect not found. Test: Task 5, one per gate.

---

## Wave plan (parallel only across different files and repos)

- **Wave 1, in parallel:** T1 (packs + go), T2 (schedules), T3 (schema)
- **Wave 2, in parallel:** T4 (report service), T5 (review-finding guards)
- **Wave 3, in sequence:** T6 (case route; creates `rescanItems`), then T7 (outcomes; reuses it)
- **Wave 4, in parallel:** T8 (page), T9 (weekly template)
- **Then:** whole-branch review and E2E (controller)

---

### Task 1: Pack 0.7.9 evidence columns

**Files:**
- Modify `ennam.kg.packs/retail/daab/evidence/post_void_count.sql`. Add `minutes_to_void` (whole minutes between `s.sold_at` and `v.voided_at`, null when either is null) and `s.employee_id AS sale_employee_id`.
- Modify `ennam.kg.packs/retail/daab/evidence/void_rate.sql`. Add `location_id, employee_id, terminal_id, sale_id, void_kind, reason_code`, and apply the same return-sale exclusion as `metrics/void_rate.sql`.
- Modify `ennam.kg.packs/retail/daab/evidence/refund_rate.sql`. Add `reason_code` and `receipt_number`.
- Bump `ennam.kg.packs/retail/pack.yaml` and `pharmacy/pack.yaml` to `0.7.9`.
- Bump every crosswalk `canonical:` pin and the Go pins (`ennam.kg.go/internal/intel/pack_070_test.go`, `crosswalk_test.go` and any other `grep -rn '0\.7\.8'` hit).
- Do **not** touch `metrics/*.sql` headers.

**Interfaces:** produces evidence columns `minutes_to_void`, `sale_employee_id`, the void-row columns listed above, `reason_code` and `receipt_number`. T4 reads them by name.

- [ ] Step 1: Write a Go test in `ennam.kg.go/internal/intel` (follow the existing evidence-compile tests). It asserts:
  - each of the three evidence queries compiles against the retail pack;
  - each returns the new columns in its column list;
  - `post_void_count` availability is unchanged when no `tender` mapping exists: the metric is still available.
- [ ] Step 2: Run `cd ennam.kg.go && go test ./internal/intel/... -run Evidence`. Expected: FAIL (columns missing).
- [ ] Step 3: Edit the SQL and bump the versions and pins.
- [ ] Step 4: Run `go test ./internal/intel/...` and the packs repo's own tests or lint, if any. Expected: PASS.
- [ ] Step 5: Commit in packs (`feat(retail): exception-report evidence columns, pack 0.7.9`) and in go (`test(intel): pack 0.7.9 pins and evidence columns`).

### Task 2: Workflow schedules honour their timezone (LAAM)

**Files:**
- Create `LAAM/src/lib/workflow/next-run.ts`: `export function nextScheduleRun(cron: string, after: Date, timeZone: string): Date`, which wraps `nextRunInTimeZone` from `src/lib/intel/time.ts`.
- Modify these sites to call it with the row's `timezone`:
  - `src/lib/workflow/schedule.ts:50` (`countDueSlots`) and `:204`
  - `src/app/api/workflows/schedules/route.ts:46`
  - `src/app/api/workflows/schedules/[id]/route.ts:90`
  - `src/lib/workflow/data-access-gate.ts:138`
  - `src/lib/presets/lifecycle.ts:49`
  - any `pause.ts` resume path
- POST and PATCH: return 400 `invalid_timezone` unless `isAllowedTimeZone(tz)`. PATCH accepts `timezone`. A PATCH to `enabled: true` recomputes `nextRunAt`.
- `src/components/workflows/RecurrencePicker.tsx:105`: the preview formats in the schedule's zone (`toLocaleString(undefined, { timeZone })`).
- The schedule form gets a timezone select (`offeredTimeZones()`). Its default comes from a prop `defaultTimeZone` with the fallback chain in spec §5. The server computes the project-based default; the client falls back to `Intl.DateTimeFormat().resolvedOptions().timeZone`.
- Create `LAAM/scripts/recompute-schedule-next-run.ts`: an idempotent recompute of `nextRunAt` for enabled schedules. Add an npm script `schedules:recompute`.
- In `LAAM/vitest.config.*`, set `process.env.TZ = "UTC"` at the top, before projects are defined.

**Interfaces:** produces `nextScheduleRun` and the timezone select component prop `defaultTimeZone?: string`. T9 consumes both.

- [ ] Step 1: Failing tests in `src/lib/workflow/next-run.test.ts`:
  - `dst`: `0 7 * * 1` in `America/New_York` after `2026-03-02T00:00Z` → `2026-03-02T12:00:00Z`; after `2026-03-09T00:00Z` → `2026-03-09T11:00:00Z`.
  - `ho chi minh`: `0 7 * * *` → `00:00Z`.
- Route tests:
  - POST with `timezone: "Mars/Base"` → 400;
  - PATCH `{timezone:"America/New_York"}` recomputes `nextRunAt`;
  - PATCH `{enabled:true}` recomputes.
- A test that `countDueSlots` uses the zone.
- [ ] Step 2: Run `npx vitest run --project unit src/lib/workflow src/app/api/workflows/schedules`. Expected: FAIL.
- [ ] Step 3: Implement. Make the existing schedule tests zone-explicit wherever they assumed server-local time.
- [ ] Step 4: Run the unit tests above, then `npx vitest run --project integration src/lib/workflow src/lib/presets/lifecycle.int.test.ts`. Expected: PASS.
- [ ] Step 5: Commit `feat(workflows): schedules run in their own timezone`.

### Task 3: Schema (LAAM)

**Files:**
- Modify `LAAM/src/db/schema.ts`:
  - `findings`: add `origin: text("origin").$type<"rule"|"review">().notNull().default("rule")` and `createdBy: text("createdBy").references(() => users.id, { onDelete: "set null" })`.
  - New `exceptionReviews = pgTable("exception_review", …)` with the columns in spec §4. `itemKind` is `"void"|"refund"`, `outcome` is `"no_issue"|"coaching"`, and the `note` text is checked to 1–500 chars. Index on `(projectId, itemKind, itemId, createdAt)`.
  - `workflows`: add `suggestedSchedule: jsonb("suggestedSchedule").$type<{ cron: string } | null>()`.
- Generate the migration with `npm run db:generate`; the next number is 0067. Review the SQL.
- Test: extend `src/db/migrations.int.test.ts`, or add `src/db/exceptions-schema.int.test.ts`.

**Interfaces:** produces `findings.origin`, `findings.createdBy`, `exceptionReviews` and `workflows.suggestedSchedule`.

- [ ] Step 1: Failing int test:
  - after migrate, inserting a finding without `origin` reads back `"rule"`;
  - an `exception_review` row with a 501-char note is rejected;
  - `workflow.suggestedSchedule` accepts `{"cron":"0 7 * * 1"}`.
- [ ] Step 2: Run `npx vitest run --project integration src/db/exceptions-schema.int.test.ts`. Expected: FAIL.
- [ ] Step 3: Edit the schema and generate the migration.
- [ ] Step 4: The same run → PASS. Then `npx tsc --noEmit`.
- [ ] Step 5: Commit `feat(db): finding origin, exception_review, workflow suggestedSchedule`.

### Task 4: Report service (LAAM)

**Files:**
- Create `LAAM/src/lib/intel/exceptions/kinds.ts` (shared client/server, no server imports): `ExceptionKind`, `EXCEPTION_KINDS`, and `KIND_DEF: Record<ExceptionKind, { metricKey: string; primaryRule: string; ruleIds: readonly string[]; itemKind: "void" | "refund" }>`, with the values from Global Constraints.
- Create `LAAM/src/lib/intel/exceptions/report.ts` (server-only):

  ```ts
  export type ReportQuery = { locationIds: string[] | "all"; from: string; to: string; kinds: ExceptionKind[]; employeeId?: string };
  export type KindResult = { available: boolean; columns: string[]; rows: unknown[][]; total: number | null; totalAtLeast: number | null;
    coverage: Record<string /*itemRefKey*/, { findingId: string; ruleId: string }>; coverageSkipped: boolean;
    outcomes: Record<string, { outcome: "no_issue" | "coaching"; at: string }>;
    header?: { locationId: string; day: string; count: number; amount: number; minCount: number; minAmount: number }[] };
  export type EmployeeRow = { locationId: string; employeeId: string; transactions: number; voidRate: number | null; peerVoidRate: number | null;
    postVoids: number; postVoidRate: number | null; peerPostVoidRate: number | null; postVoidPartial: boolean; voidedByCount: number;
    refundRate: number | null; peerRefundRate: number | null; noReceiptPct: number | null; peerNoReceiptPct: number | null;
    approverIsCashier: number; gap: number | null; lowVolume: boolean };
  export async function runExceptionReport(userId: string, projectId: string, q: ReportQuery): Promise<{ stores: string[]; kinds: Partial<Record<ExceptionKind, KindResult>>; employees: EmployeeRow[] }>;
  export async function fillOriginalTender(userId: string, projectId: string, saleIds: string[]): Promise<Record<string, string>>; // "cash"|"check"|…|"mixed"|"—"
  ```

**Behaviour** (spec §1 and the Data section):
- Stores: intersect with `storeGrantFor` and drop anything outside the grant silently. For restricted users, call each store separately.
- Rows: page through `getEvidence` up to the 2,000 cap, then set `totalAtLeast`.
- `available: false` comes from the provider's data status, when the metric is unmapped or disabled.
- The employee filter applies in LAAM for `post_void` (on `sale_employee_id` or `employee_id`). For the other kinds it is `dims.employee_id`.
- Coverage:
  - the latest succeeded run's active `origin='rule'` findings with `ruleId` in `ruleIds` and in scope;
  - at most 10, otherwise `coverageSkipped`;
  - membership via `findingEvidenceItems`;
  - the highest `priorityScore` wins.
- Header (`post_void` only): `min_count` and `min_amount` from `resolveRule(rule, overrideRows, {location_id})`. Reuse the override-row loader in `admin/thresholds.ts`, exported if needed.
- Outcomes: filled from T7's `visibleOutcomes`. Until T7 lands, use the stub `async () => ({})` in a separately injectable `deps` parameter.
- Employee rollup:
  - `getMetrics` with `groupBy: ["location_id","employee_id"]` for `retail.void_rate`, `retail.refund_rate` and `retail.no_receipt_refund_pct`, pooled Σnum/Σden;
  - post-voids counted from rows by `sale_employee_id`, and `voidedByCount` by `employee_id`;
  - the peer rate is leave-one-out within the store, or across the selected stores when `crossStore`;
  - `gap = rate / peerRate`;
  - `lowVolume` uses the rule's effective `min_transactions` (RET-VOID-001) or `min_sample` (RET-REF-001), and also applies when fewer than 2 events;
  - `postVoidPartial` is set when the post-void rows hit the cap.
- Audit `pos_exceptions.run`, plus `pos_exceptions.employee_view` when `employeeId` is set.

**Interfaces:**
- Consumes the T1 columns, T3 `findings.origin`, and T7 `visibleOutcomes(userId, projectId, refs)` (injected).
- Produces `runExceptionReport`, `fillOriginalTender`, `KIND_DEF`. T6, T7, T8 and T9 use them.

- [ ] Step 1: Failing unit tests in `src/lib/intel/exceptions/report.test.ts`, using a fake provider in the style of `src/lib/intel/provider` test fakes:
  - `member store intersection`: q `["00440","00441"]` for a member granted `00440` → `stores == ["00440"]`, and the provider was never called for `00441`;
  - `cap`: 2,100 fake rows → `rows.length == 2000`, `totalAtLeast == 2000`;
  - `unavailable metric`: data status unmapped → `available: false`, `rows: []`;
  - `post_void employee filter in LAAM`: no `dims.employee_id` is sent;
  - `leave-one-out`: three employees with voids/den 10/100, 0/100, 0/100 → `peerVoidRate` of the first = 0 and its `gap` = null (peer 0). A rate pair 4/100 vs 2/200 → `gap` 4;
  - `low volume`: transactions 49 with `min_transactions` 50 → `lowVolume`;
  - `header uses store override`: an override `min_count` 5 → header `minCount` 5;
  - `coverage highest priority wins`; `coverage skipped over 10`;
  - `fillOriginalTender`: tenders `[cash 50, check 56.5, check -56.5]` → `"check"`; a failed call → `"—"`.
- [ ] Step 2: Run `npx vitest run --project unit src/lib/intel/exceptions`. Expected: FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: PASS, then `npx tsc --noEmit`.
- [ ] Step 5: Commit `feat(intel): POS exceptions report service`.

### Task 5: Review-finding guards (LAAM)

**Files:**
- Create `LAAM/src/lib/intel/review-finding-access.ts` (server-only): `export async function reviewFindingAllowed(finding: { origin: string; createdBy: string | null; id: string; projectId: string }, userId: string): Promise<boolean>`. Rules are in spec §3: creator, org owner/admin by `users.role`, or `loadCase(...).canManage` on any case with this `findingId`.
- Call it right after `findingVisible` (never inside it) in:
  - `locateFinding` (`scoped.ts:51`)
  - `findingContextForUser` (`access.ts:218`)
  - `guardTask` (`http.ts:71`)
  - the chat `findingById` deps (`chat/hook.ts:190, 213`)
- `prepareFindingCommand` and `prepareCreateTask` (`finding-actions.ts:37, 107`) return `action_unavailable` when `finding.origin === "review"`. `loadFindingMenu` returns `[]` for it.
- `loadFindingsList` (`findings-list-load.ts`): add `origin = 'rule'`.
- Finding detail page (`src/app/(app)/home/findings/[id]/FindingView.tsx` and `view.ts`): for review findings, hide the comparison, confidence, priority, recommendation, command and task blocks, and show the origin label from i18n. Never render `wording`.

**Interfaces:**
- Consumes T3 `findings.origin`/`createdBy`.
- Produces `reviewFindingAllowed`. T6 tests rely on it.

- [ ] Step 1: Failing tests:
  - int, in `src/lib/intel/review-finding-access.int.test.ts`: allowed for the creator, owner and case manager; denied for another member with the same store grant. One test per gate: `locateFinding`, `findingContextForUser`, `guardTask`, and the chat `findingById` returning null for the denied member;
  - unit: the command and create-task paths → `action_unavailable`; the menu → `[]`;
  - int: `loadFindingsList` excludes the review finding;
  - invariant tests: a review finding with `lastRunId: null` is absent from the brief, Home attention and `intel_list_findings`. Use the existing int fixtures of those surfaces, then add a `review:` dedupe-key non-collision test against `engine/dedupe.ts`.
- [ ] Step 2: Run the new tests. Expected: FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: PASS. Then `npx vitest run --project unit src/lib/intel` (no regressions) and `npx tsc --noEmit`.
- [ ] Step 5: Commit `feat(intel): review findings are private and inert`.

### Task 6: Case route from the report (LAAM)

**Files:**
- Create `LAAM/src/lib/intel/exceptions/case-from-report.ts`:

  ```ts
  export async function createCaseFromReport(userId: string, projectId: string,
    input: { kind: ExceptionKind; locationId: string; from: string; to: string; items: ItemRef[]; idempotencyKey: string }
  ): Promise<CaseOutcome<{ caseId: string; ref: string; created: boolean }>>
  ```
  Put the bounded re-scan in `src/lib/intel/exceptions/rescan.ts` as `export async function rescanItems(userId, projectId, kind, locationId, from, to, items): Promise<{ ok: true; rows: Map<string, { locationId: string; day: string; row: unknown[] }> } | { ok: false; denial: "window_too_large" | "items_not_in_evidence" | "forbidden" }>`. T7 reuses it. Steps exactly as spec §3 1–7:
  1. `mayAct` plus the store grant.
  2. `disabledFindingActions` checks `<primaryRule>:create_case`.
  3. A bounded re-scan of up to 501 rows over the client's window with dims `{location_id}`. More than 500 → `window_too_large`; a missing item → `items_not_in_evidence`.
  4. Inside `pg_advisory_xact_lock(hashtext(dedupeKey))`, find or create the review finding with the spec §3 values.
  5. Call `createIncidentCase(scope, { actionKey: null, items, idempotencyKey, source: "exceptions_report" })`.
  6. On failure, if this request created the finding, delete it with `NOT EXISTS (incident_case.findingId)`.
- Create `LAAM/src/app/api/intel/exceptions/cases/route.ts`: `POST`, zod-validated body, auth via the same session helper as `api/intel/findings/[id]/cases/route.ts`.
- Modify `src/lib/intel/cases/types.ts`: add `"exceptions_report"` to `CaseSource`.
- Modify `src/lib/intel/cases/pdf.ts:230` and `src/i18n/dictionaries/cases.ts`: for cases with `source === "exceptions_report"`, print the origin label instead of `detectedBy`, and print no thresholds. Also update the case page header (`src/app/(app)/cases/[id]`), and `src/lib/intel/cases/ai-check.ts:70` (the rule given as "type of exception", plus "No rule fired").
  - The case's source must be persisted. Check whether `incident_case` stores the source. If it doesn't, read it from the `created` event payload (`incidentCaseEvent` type `created`, `payload.source`) through one helper, `caseSourceOf(caseId)`. Do **not** add a column unless reading the event is impossible.

**Interfaces:**
- Consumes T3, T4 `KIND_DEF`, and T5.
- Produces `POST /api/intel/exceptions/cases` → `{ caseId, ref, created }`, or `{ denial, heldCase? }` mirroring the existing case route's response shape. T8 calls it.

- [ ] Step 1: Failing int tests in `src/lib/intel/exceptions/case-from-report.int.test.ts`:
  - `creates review finding and case`: the finding has `origin "review"`, `lastRunId` null, `status "acknowledged"`, `severity "low"`, `thresholdParams` null; the case `ruleId` is `RET-VOID-002`;
  - `replay same idempotencyKey` → same `caseId`, still one finding;
  - `concurrent create` (two calls with `Promise.all`, different keys, same rows) → one case, the other gets the held outcome, and **no orphan** case with a null `findingId`;
  - `rejects foreign store` → `forbidden` or not found, nothing written;
  - `items_not_in_evidence`; `window_too_large` (fake 501 rows);
  - `disabled create_case` → `action_unavailable`;
  - `voids tab works` (RET-VOID-001 has no case action, yet a case is created);
  - `failed create deletes its new finding`.
- Unit: the PDF for an `exceptions_report` case contains the origin label and not "Detected by". The AI-check prompt contains "No rule fired".
- [ ] Step 2: FAIL → Step 3: implement → Step 4: PASS, plus `npx vitest run --project unit src/lib/intel/cases` and `tsc`.
- [ ] Step 5: Commit `feat(cases): create incident cases from the POS exceptions report`.

### Task 7: Row outcomes (LAAM)

**Files:**
- Create `LAAM/src/lib/intel/exceptions/outcomes.ts`:
  - `export async function recordOutcomes(userId: string, projectId: string, input: { kind: ExceptionKind; locationId: string; from: string; to: string; items: ItemRef[]; outcome: "no_issue" | "coaching"; note: string }): Promise<{ ok: true; count: number } | { ok: false; denial: string }>`. It uses T6's `rescanItems`. It inserts one `exception_review` row per item in one transaction, then audits `pos_exceptions.review`.
  - `export async function visibleOutcomes(userId: string, projectId: string, refs: ItemRef[]): Promise<Record<string, { outcome: "no_issue" | "coaching"; at: string; notes?: { by: string; note: string; at: string }[] }>>`. It returns the latest outcome and notes only when the caller is a reviewer of that row, an org owner/admin, or a manager of a case containing the row. For anyone else the row is absent.
- Create `LAAM/src/app/api/intel/exceptions/reviews/route.ts` (POST).
- Wire `visibleOutcomes` into T4's `deps` default.

**Interfaces:** consumes T6 `rescanItems`. Produces `recordOutcomes` and `visibleOutcomes`.

- [ ] Step 1: Failing int tests:
  - `append-only, latest wins`;
  - `note 0 or 501 chars rejected`;
  - `rejects foreign store`;
  - `locationId taken from evidence` (the client sends a wrong `locationId` inside its grant → 400);
  - `visibility`: the owner sees, member A who reviewed sees, member B with the same store does not;
  - `no finding created or changed` (the finding count is unchanged).
- [ ] Step 2–4: FAIL → implement → PASS, plus `tsc`.
- [ ] Step 5: Commit `feat(intel): record exception review outcomes per row`.

### Task 8: Page `/home/exceptions` (LAAM)

**Files:**
- Create under `LAAM/src/app/(app)/home/exceptions/`: `page.tsx` (server), `params.ts`, `ExceptionsView.tsx` (client) and `page.test.tsx`.
  - Follow `src/app/(app)/home/transactions/` for project cookie, scopes, locale and param validation. Copy the `windowParams` pattern with max span 31.
  - URL params: `stores`, `from`, `to`, `kind`, `view=employees`, `employee`, `cross=1`, `page`.
- Modify `src/components/nav-links.tsx:55`: add `{ href: "/home/exceptions", label: "POS exceptions" }` after Cases, for the same `showHome` condition, plus its icon and the bottom-nav entry if the existing pattern does so.
- i18n: create `src/i18n/dictionaries/exceptions.ts` (en, vi, zh) with the Global Constraints copy and all labels.

**Behaviour** (spec §2):
- Tabs per kind, columns per kind, the Post-voids header line, and the "In alert" badge linking to `/home/findings/{id}`.
- Reviewed and case badges.
- `ReceiptDrawer` on row click (a void row opens `sale`/`sale_id`).
- Table classes `styles.table styles.evidenceTable`.
- The original-tender column is filled for the visible page through a server call to `fillOriginalTender`.
- By-employee table: low volume dimmed and unranked; the "partial" marker; clicking an employee sets `employee=`.
- Viewers: no checkboxes and no By-employee toggle (server redirects `view=employees` to rows).
- Selection bar:
  - enabled only when every selected row is one store and one kind;
  - the client computes the case window (min..max day + 1) and posts to the T6 or T7 route;
  - shows the held-case link on the `held` response;
  - the note dialog for outcomes requires 1–500 chars.
- The banner is always shown.

**Interfaces:**
- Consumes T4 `runExceptionReport` and `fillOriginalTender`, T6 `POST /api/intel/exceptions/cases` and T7 `POST /api/intel/exceptions/reviews`.

- [ ] Step 1: Failing `page.test.tsx` cases, in the style of `transactions/page.test.tsx`:
  - a member with `stores=00441` sees only granted stores;
  - a viewer gets no checkboxes and `view=employees` falls back;
  - `available:false` renders "Not available for this data";
  - the cap renders "≥ 2,000";
  - a 32-day span falls back to the default window (as-of day).
- `ExceptionsView` unit:
  - the selection across two stores disables Create case with a reason;
  - the banner text is present.
- [ ] Step 2–4: FAIL → implement → PASS. Then `npx tsc --noEmit` and `npm run build`.
- [ ] Step 5: Commit `feat(home): POS exceptions report page`.

### Task 9: Weekly template + intel node (LAAM)

**Files:**
- Modify `src/lib/intel/read/names.ts`: add `"intel_exceptions_summary"` to `INTEL_NODE_ACTIONS` and `INTEL_ACTION_SCHEMAS`. The args are `{ project?: string }`, with `project` required when the user has more than one business project (reuse `read/workflow.ts:79-91`).
  - Do **not** add it to `INTEL_READ_TOOLS`: that list feeds chat and authoring.
  - If `authoring-tools.ts` derives from another list, exclude it there too.
- Modify `src/lib/intel/read/workflow.ts` (`runIntelRead`): the handler refuses viewer role. Window: 7 days ending at the project's as-of day (`dashboardAnchor`). It calls `runExceptionReport` for all kinds in the grant. It returns:
  - `{ window, stores: [{ locationId, postVoids, postVoidAmount, voids, refunds, refundAmount }], topEmployees: EmployeeRow[] (≤5, !lowVolume, by gap; post-voids left out when postVoidPartial), links: string[] }`
  - Links are relative `/home/exceptions?...` URLs.
  - No customer or payment fields.
- Modify `src/lib/presets/templates/schema.ts:33`: the workflow object gets `schedule: z.object({ cron: z.string() }).optional()`.
- Modify `src/lib/presets/from-template.ts:47`: persist `suggestedSchedule` on the created workflow.
- Modify `src/lib/presets/templates/sales.yaml`: add the `weekly-pos-exceptions-review` workflow (en, vi, zh name and description), `schedule: { cron: "0 7 * * 1" }`, graph `summary` (intel `intel_exceptions_summary`) → `brief` (agent, fixed prompt: summarize only the given JSON in 3–5 lines; employee IDs only; never words that imply theft or guilt; include the links). No `case_create`.
- Schedule form (from T2): when the workflow has `suggestedSchedule`, prefill the cron, plus a `defaultTimeZone` equal to the business project named by the summary node's `project` arg, else the user's only business project. Arming stays the user's action.
- Update the template-count pins (`catalog.test.ts`, `from-template.int.test.ts`) if they count workflows.

**Interfaces:**
- Consumes T2 `nextScheduleRun` and the timezone select, T3 `workflows.suggestedSchedule`, and T4 `runExceptionReport`.

- [ ] Step 1: Failing tests:
  - unit: `intel_exceptions_summary` is not in `INTEL_READ_TOOLS` and not in the authoring tools;
  - int: a viewer run user → error; a member run → only granted stores; the output has no `customer` or `tender`/payment keys; `topEmployees.length ≤ 5` and none is `lowVolume`;
  - template: parses with `schedule`, passes graph validation, contains no `case_create`, and `createPresetFromTemplateDetailed` stores `suggestedSchedule = {cron:"0 7 * * 1"}`;
  - form: prefill shows `0 7 * * 1` and `America/New_York` for the NRF fixture project.
- [ ] Step 2–4: FAIL → implement → PASS. Then `npx tsc --noEmit` and `npm run build`.
- [ ] Step 5: Commit `feat(workflows): weekly POS exceptions review template`.

---

## After all tasks (controller)

1. Opus whole-branch review across LAAM, packs and go.
2. Full suites: LAAM `npm run test` (or the unit and integration projects, one runner at a time), `npx tsc --noEmit`, `npm run build`; go `go test ./internal/intel/...`.
3. Local deploy:
   - packs mounted (DAAB picks up 0.7.9 after a pack reload or kg-server restart);
   - `npm run db:migrate` in LAAM;
   - `npm run schedules:recompute`;
   - rebuild the `laam-app:latest` image and `docker compose up -d app`.
4. E2E with Chrome DevTools on the NRF POSLog workspace: spec demo acceptance steps 1–7 (member.poslog, owner.poslog). Re-apply the Sales preset, or add the weekly workflow, for the demo org.
5. Runbook `docs/runbooks/2026-12-14-nrf-poslog-demo-rollout.md`: add the migration, the `schedules:recompute` step, pack 0.7.9 publish order, and the Sales preset re-apply.
