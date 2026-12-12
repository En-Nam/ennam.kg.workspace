# POS exceptions report Implementation Plan (v2.2)

> **For agentic workers:** REQUIRED SUB-SKILL: use `superpowers:subagent-driven-development`. Steps use checkbox (`- [ ]`) syntax.

**Goal:** add a "POS exceptions" report: every post-void, void and refund for any store and date range; a by-employee view; cases or row outcomes from selected rows; and a weekly summary template. Also make workflow schedules run in their own timezone, app-wide.

**Architecture:**
- One server function, `runExceptionReport`, built from injectable deps, reads DAAB evidence and metrics through the scoped intel provider (the same path as `/home/transactions`).
- Page `/home/exceptions`.
- Cases from the report are backed by a review finding (`finding.origin='review'`), created in the same transaction as the case.
- Row outcomes live in `exception_review`.
- A new intel read node feeds the weekly template.
- Schedules use a timezone-aware next-run helper.

**Tech Stack:** Next.js 16, React 19, Drizzle/Postgres, Vitest (`--project unit|integration`, never bare), retail pack SQL, Go tests.

**Spec:** `docs/superpowers/specs/2026-12-12-pos-exceptions-report-design.md` (v3.1, approved). It wins on conflict, **except** the deliberate deviations listed under Global Constraints.

**Plan reviews:**
- `.superpowers/sdd/2026-12-12-pos-exceptions-plan-review.md` (C1–C3, I1–I12, minors 1–15)
- `…-plan-review-2.md` (N1–N8, minors a–g)

This is v2.2 (plus `…-plan-review-3.md`: R1, R2); each fix is tagged where it applies.

## Global Constraints

### Deliberate deviations from the spec (the plan wins; reviewers must not revert these) [N7]

| Spec says | Plan does | Why |
|---|---|---|
| 400 for items not in evidence | **422**, via the existing `denialResponse` | [I3] |
| Delete a review finding whose case creation failed | **No delete**. The finding and the case are written in **one transaction** with `insertIncidentCase`, so a failure rolls back both | [C2] |
| Use the client's window | The window is **recomputed on the server** from the found rows | [m5] |

### Process (parallel waves share one checkout) [I9]

- Nested repos on branch `task/improve_by_feedback_19112026`: `LAAM/`, `ennam.kg.packs/`, `ennam.kg.go/`. Use `git -C <repo>`.
- **Never** `stash`, `checkout`, `reset` or `push`.
- `git add` **only your own paths**, never `-A` or `.`. Some files were already dirty before you started.
- The controller serializes commits and integration runs: when your task reaches an integration run or a commit, report it, and the controller tells you when to go.
- `npx tsc --noEmit`: judge **only errors in files you touched**. Siblings may be mid-edit. The controller runs the clean `tsc` and the single `npm run build` per wave.
- LAAM tests: `npx vitest run --project unit <path>` or `--project integration <path>`.
- Before editing a function, check its callers (`grep -rn`), and say in your report who else calls it.

### Exception kinds (exact; owned by T4a in `src/lib/intel/exceptions/kinds.ts`, client-safe)

| `ExceptionKind` | metricKey | primaryRule | ruleIds | itemKind |
|---|---|---|---|---|
| `post_void` | `retail.post_void_count` | `RET-VOID-002` | `[RET-VOID-002]` | `void` |
| `void` | `retail.void_rate` (the report hides rows with `void_kind='post_void'`) | `RET-VOID-001` | `[RET-VOID-001]` | `void` |
| `refund` | `retail.refund_rate` | `RET-REF-001` | `[RET-REF-001, RET-REF-002, RET-REF-004]` | `refund` |

### Limits

- Windows: `from` inclusive, `to` exclusive, at most **31 days**.
- Row cap: **2,000** per kind per request.
- Case window: at most **500** evidence rows. It is **recomputed on the server** from the found rows [m5]: the smallest whole-day range covering them.
- Coverage: at most **10** candidate findings per kind.
- Tender fill: visible page only, at most **50** rows, concurrency **5**.

### Review findings

- Values exactly as in spec §3: `severity "low"`, `status "acknowledged"` (permanent), `lastRunId null` (permanent), `thresholdParams null`, `briefEligible false`, `dims {location_id}`.
- `dedupeKey = review:<userId>:<kind>:<store>:<windowFrom>:<windowTo>`, using the server-computed window.

### URL params of `/home/exceptions` [I10]

| Param | Meaning |
|---|---|
| `stores` | comma ids |
| `from`, `to` | the window |
| `kind` | `post_void` \| `void` \| `refund` |
| `view=employees` | open the By-employee view |
| `employee` | filter to one employee id |
| `cross=1` | compare across stores |
| `page` | page number |

Build URLs only with `exceptionsHref(p: Partial<ExceptionsParams>): string`, owned by T4a in `kinds.ts`.

### HTTP contract (T6a, T7 and T8 must match verbatim) [I3, I4]

- **Case:** `POST /api/intel/exceptions/cases`.
  - Body: `{ projectId, kind, locationId, from, to, items: ItemRef[], idempotencyKey: uuid }`.
  - Auth: `guardProject(projectId, true)` (`src/lib/intel/http.ts`).
  - 200 → `{ caseId, ref, created }`.
  - Errors use the existing `denialResponse` (`src/lib/intel/cases/api.ts`):
    - `items_not_in_evidence` → **422** `{error, code, items}`
    - `items_in_open_case` → 409 `{error, code, caseId?, caseRef?, canAdd, items}`
    - `window_too_large` → **400** `{error, code}` (add it to `CaseDenial` and map it)
    - `forbidden`, `action_unavailable` → existing statuses
- **Review:** `POST /api/intel/exceptions/reviews`.
  - Body: `{ projectId, kind, locationId, from, to, items: ItemRef[], outcome: "no_issue"|"coaching", note: string(1..500) }`.
  - 200 → `{ count }`. Same error mapping.
  - Reviews also reject more than 500 rows; this is an accepted limit [m7].
- The server never trusts the client's `locationId` or days: it compares **each row's `location_id` column** to the request [m6].

### Copy (en verbatim; vi and zh in the same entry)

| Text | Key / owner |
|---|---|
| Banner: "Exceptions are reasons to review, not conclusions. Do not contact an employee about a review before it is complete." | T8 `exceptions.ts` |
| Origin label: "Opened from the POS exceptions report by {role} on {date} (no alert)" | **one key** `cases.origin.exceptionsReport` in `dictionaries/cases.ts`, created by **T5**, reused by T6b and T8 [I9] |
| Header: "{n} post-voids · {amount} · alert at ≥ {minCount} or ≥ {minAmount}" | T8 |
| Tooltip: "Part of the current alert" | T8 |
| "Alert links unavailable for this range" | T8 |
| "≥ 2,000 · Narrow the stores or dates" | T8 |
| "Not available for this data" | T8 |
| "Low volume" | T8 |
| "Partial" | T8 |
| "Void rate includes post-voids" [m9] | T8 |
| Voids-tab help: "Cases from this tab can't be turned off in project settings." | T8 |

### Fair process

- Employee IDs only.
- Outcomes, notes and review findings are visible only to row reviewers, org owner/admin (`users.role`) and managers of a linked case.
- Viewers get no By-employee data (server-side).
- Audit actions: `pos_exceptions.run`, `pos_exceptions.employee_view`, `pos_exceptions.review`. `target` is JSON with ids and enums only, never note text.

### Schedules and pack

- **Schedules:** every next-run goes through `nextScheduleRun`. Validate zones with `isAllowedTimeZone` (`src/lib/intel/admin/schedule.ts`). The default zone is the column default `Asia/Ho_Chi_Minh`, exported once as `DEFAULT_SCHEDULE_TZ`.
- **Pack:** retail and pharmacy `pack.yaml` 0.7.8 → **0.7.9**.
  - Bump crosswalk `canonical:` pins and Go test pins.
  - **Do not bump `CHANGELOG.md` history.** Add a 0.7.9 entry instead.
  - **No** metric header or `version:` changes.

## Review Focus

1. **A member hand-crafts the body** with another store or foreign items → 404/422, nothing written. Tests: T6a and T7 `rejects foreign store`.
2. **Two parallel "Create case"** clicks → one finding, one case, no orphan. Test: T6a `concurrent create`.
3. **Unmapped or disabled metric** → `available:false` and weekly `null`, never 0. Tests: T4a `unavailable`, T9 `null not 0`.
4. **New York schedule across DST** fires 07:00 local. Test: T2 `dst`.
5. **Review finding opened by id** by another member (URL, task, chat, handles, resolve) → not found. Tests: T5, one per gate.

---

## Waves

| Wave | Tasks | Notes |
|---|---|---|
| W1 | **T1** ∥ **T3** | T1 is other repos, T3 is LAAM db |
| W2 | **T2** ∥ **T4a** ∥ **T5** | T2's integration run waits for T3's commit (controller) |
| W3 | **T4b** ∥ **T4c** ∥ **T6a** | new files; the controller serializes the small `report.ts` wiring edits |
| W4 | **T6b** ∥ **T7** | no shared files |
| W5 | **T8** ∥ **T9** | the controller runs the one `npm run build` after both |

Then: Opus whole-branch review → full suites → local deploy → E2E (spec demo 1–7) → runbook.

---

### Task 1: Pack 0.7.9 evidence columns [I8]

**Files**
- `ennam.kg.packs/retail/daab/evidence/post_void_count.sql`:
  - add `CAST(FLOOR(EXTRACT(EPOCH FROM (v.voided_at - s.sold_at)) / 60) AS integer) AS minutes_to_void`;
  - add `s.employee_id AS sale_employee_id`.
- `…/evidence/void_rate.sql`:
  - add `location_id, employee_id, terminal_id, sale_id, void_kind, reason_code`;
  - add the same return-sale exclusion as `metrics/void_rate.sql`.
- `…/evidence/refund_rate.sql`: add `reason_code, receipt_number`.
- `retail/pack.yaml` and `pharmacy/pack.yaml` → `0.7.9`. Add a `CHANGELOG.md` 0.7.9 entry; don't edit the older entries.
- Every crosswalk `canonical: …@0.7.8` → 0.7.9. Find the Go pins with `grep -rn '0\.7\.8' ennam.kg.go --include=*.go`.
- Test: `ennam.kg.go/internal/intel/evidence_dims_test.go` style, asserting each new alias appears in `cat.Evidence[key].Body`.

**Steps**
- [ ] Write the failing test.
- [ ] Run `cd ennam.kg.go && PACKS_DIR=$(cd ../ennam.kg.packs && pwd) go test ./internal/intel/... -run 'Evidence|Pack070|Crosswalk' -v`. The output must show `--- FAIL`, not `SKIP`.
- [ ] Edit the SQL and bump the versions and pins.
- [ ] Rerun the same command → PASS. Then the full `PACKS_DIR=… go test ./internal/intel/...` → PASS.
- [ ] Commit in packs, `feat(retail): exception-report evidence columns, pack 0.7.9`, and in go, `test(intel): pack 0.7.9 pins and evidence columns`.

The `post_void` availability-with-no-tender test is a guard only, not coverage [m12].

### Task 2: Schedules honour their timezone (LAAM) [I1, m2, m3]

**Files**
- **Create** `src/lib/workflow/next-run.ts`:
  - `export const DEFAULT_SCHEDULE_TZ = "Asia/Ho_Chi_Minh"`
  - `export function nextScheduleRun(cron: string, after: Date, timeZone: string): Date`, which wraps `nextRunInTimeZone` (`src/lib/intel/time.ts`)
- **Create** `src/lib/workflow/default-timezone.ts` (server): `export async function defaultScheduleTimeZone(userId: string, graph: WorkflowGraph): Promise<string | null>`. It returns:
  - the timezone of the business project named by any intel node's `project` arg;
  - else the user's only business project;
  - else null, and the client falls back to `Intl…resolvedOptions().timeZone`.
- **Modify** these sites to use `nextScheduleRun` with the row zone:
  - `src/lib/workflow/schedule.ts:50` and `:204`
  - `src/app/api/workflows/schedules/route.ts:46`: no zone means `DEFAULT_SCHEDULE_TZ`; return 400 `invalid_timezone` unless `isAllowedTimeZone`
  - `src/app/api/workflows/schedules/[id]/route.ts:90`:
    - the PATCH body type and the "no field" guard gain `timezone`;
    - compute with `body.timezone ?? sched.timezone` when `cron` or `timezone` changes;
    - `{enabled:true}` recomputes;
    - validate the zone
  - `src/lib/workflow/data-access-gate.ts:117` select gains `timezone`; `:138` uses it
  - `src/lib/presets/lifecycle.ts:17-24` select gains `timezone`; `:49` uses it
- **Modify** `src/components/workflows/RecurrencePicker.tsx:105`: the preview uses `nextScheduleRun(cron, new Date(), timeZone).toLocaleString(undefined, { dateStyle:"short", timeStyle:"short", timeZone })`. `next-run.ts` stays client-safe (no server imports). Add a `timeZone` prop to `RecurrencePicker`, and pass it from both callers in `ScheduleCard.tsx` (`:82` create, `:129` edit) [N6].
- **Modify** the schedule form: a timezone `<select>` (label key in `dictionaries/workflows.ts`, owned by T2 [f]) from `offeredTimeZones()`, with prop `defaultTimeZone?: string` that the page fills from `defaultScheduleTimeZone`.
- **Create** `src/lib/workflow/recompute-next-run.ts` (the logic) and `scripts/recompute-schedule-next-run.ts` (a thin wrapper, following `migrate-is-template.ts`): recompute `nextRunAt` for enabled schedules; idempotent [d]. Add npm script `"schedules:recompute": "tsx scripts/recompute-schedule-next-run.ts"`, same style as `migrate:is-template`.
- **Modify** `vitest.config.ts`: `process.env.TZ = "UTC"` at the top, and `TZ: "UTC"` in both projects' `env`.

**Tests**
- `src/lib/workflow/next-run.test.ts`:
  - **`dst`:** `0 7 * * 1`, `America/New_York`, after `2026-03-02T00:00Z` → `2026-03-02T12:00:00.000Z`; after `2026-03-09T00:00Z` → `2026-03-09T11:00:00.000Z`.
  - **`hcm`:** `0 7 * * *`, `Asia/Ho_Chi_Minh`, after `2026-12-12T01:00Z` → `2026-12-13T00:00:00.000Z`.
- Route tests:
  - POST `timezone:"Mars/Base"` → 400;
  - POST with no zone → `nextRunAt` computed in HCM;
  - PATCH `{timezone:"America/New_York"}` → `nextRunAt` recomputed;
  - PATCH `{enabled:true}` → recomputed.
- `countDueSlots` honours the zone.
- RecurrencePicker: a New York `0 7 * * *` previews 07:00 [N6].
- `src/lib/workflow/recompute-next-run.int.test.ts`: run twice; the second run changes nothing.
- Make the existing schedule tests zone-explicit.

**Steps**
- [ ] Tests → FAIL.
- [ ] Implement.
- [ ] `npx vitest run --project unit src/lib/workflow src/app/api/workflows src/components/workflows` → PASS.
- [ ] Ask the controller, then `npx vitest run --project integration src/lib/workflow src/lib/presets/lifecycle.int.test.ts` → PASS.
- [ ] Commit `feat(workflows): schedules run in their own timezone`.

### Task 3: Schema (LAAM) [m1]

**Files**
- `src/db/schema.ts`:
  - `findings`: `origin text $type<"rule"|"review"> notNull default "rule"`, and `createdBy text references users.id onDelete set null`.
  - New `exceptionReviews = pgTable("exception_review", …)`, columns per spec §4:
    - check `char_length(note) between 1 and 500`;
    - index `(projectId, itemKind, itemId, createdAt desc)`.
  - `workflows`: `suggestedSchedule jsonb $type<{cron:string}|null>`.
- Migration via `npm run db:generate` → `drizzle/0067_*.sql`. Review it.
- Test: **new** `src/db/exceptions-schema.int.test.ts`. Assert:
  - a finding inserted without `origin` reads `"rule"`;
  - a 501-char note is rejected, and an empty note is rejected;
  - `suggestedSchedule {"cron":"0 7 * * 1"}` round-trips.

**Steps**
- [ ] Test → FAIL.
- [ ] Schema + generate.
- [ ] Ask the controller, then run the integration test → PASS.
- [ ] Commit `feat(db): finding origin, exception_review, workflow suggestedSchedule`.

### Task 4a: Report core (LAAM) [I5, I12, m10]

**Files**
- **Create** `src/lib/intel/exceptions/kinds.ts` (client-safe):
  - `ExceptionKind`, `EXCEPTION_KINDS`, `KIND_DEF` (table above);
  - `ExceptionsParams` (the URL params);
  - `exceptionsHref`, `parseExceptionsParams(searchParams)` (31-day max, the `windowParams` pattern of `home/transactions/params.ts`).
- **Create** `src/lib/intel/exceptions/report.ts` (server):

  ```ts
  export type ReportQuery = { locationIds: string[] | "all"; from: string; to: string; kinds: ExceptionKind[]; employeeId?: string; crossStore?: boolean };
  export type OutcomeView = { outcome: "no_issue" | "coaching"; at: string; notes?: { by: string; note: string; at: string }[] };
  export type HeldView = { caseId?: string; caseRef?: string };
  export type KindResult = { available: boolean; columns: string[]; rows: unknown[][]; total: number | null; totalAtLeast: number | null;
    coverage: Record<string, { findingId: string; ruleId: string }>; coverageSkipped: boolean;
    outcomes: Record<string, OutcomeView>; cases: Record<string, HeldView>;
    header?: { locationId: string; day: string; count: number; amount: number; minCount: number; minAmount: number }[] };
  export type KindRows = { columns: string[]; rows: unknown[][]; partial: boolean };
  export type ReportOpts = { via: ProviderVia; onOrgMcpResult?: (r: unknown) => void };   // same shapes as providerForProject's options (factory.ts:72,80)
  export type ReportCtx = { scoped: Scoped; role: string; grant: StoreGrant; provider: MetricsProvider; stores: string[]; q: ReportQuery;
    run: AnalysisRun | null; rules: Rule[]; overrides: OverrideRow[] };   // run = latestSucceededRun; rules = packForSummary(run.summary); overrides = drizzleRepo(db).loadOverrides — loaded ONCE by T4a [N2]
  export type ReportDeps = {
    scopeFor(userId: string, projectId: string): Promise<(Scoped & { role: string; grant: StoreGrant }) | null>;   // via locateProject [N1]
    providerFor(scoped: Scoped, opts: ReportOpts): Promise<MetricsProvider>;                                    // providerForProject with actingUserId = scoped.userId [N1]
    audit(userId: string, orgId: string, action: string, target: Record<string, unknown>): Promise<void>;
    coverage(ctx: ReportCtx, kind: ExceptionKind, rows: KindRows): Promise<{ coverage: KindResult["coverage"]; skipped: boolean }>;  // T4b
    header(ctx: ReportCtx, rows: KindRows): Promise<KindResult["header"]>;                                                          // T4b (post_void only)
    rollup(ctx: ReportCtx, input: { postVoid?: KindRows; refund?: KindRows }): Promise<EmployeeRow[]>;                               // T4c
    visibleOutcomes(userId: string, projectId: string, refs: ItemRef[]): Promise<Record<string, OutcomeView>>;                       // T7
    heldCases(userId: string, projectId: string, refs: ItemRef[]): Promise<Record<string, HeldView>>;                                // T7
  };
  export async function runExceptionReport(userId: string, projectId: string, q: ReportQuery, opts: ReportOpts, deps?: Partial<ReportDeps>): Promise<{ stores: string[]; role: string; kinds: Partial<Record<ExceptionKind, KindResult>>; employees: EmployeeRow[] } | null>;
  ```

  **`EmployeeRow` is owned by T4a in `kinds.ts`; `KindRows`, `ReportOpts` and `ReportCtx` live in `report.ts` as declared below. Both are owned by T4a** (types only, client-safe for `EmployeeRow`) [N2, a]. T4b and T4c import them and never edit `kinds.ts`. `EmployeeRow` is:

  ```ts
  { locationId; employeeId; transactions; voidRate|null; peerVoidRate|null; voidGap|null; postVoids; postVoidAmount; postVoidRate|null; peerPostVoidRate|null; postVoidGap|null; postVoidPartial; voidedByCount; refundRate|null; peerRefundRate|null; refundGap|null; refundAmount; noReceiptPct|null; peerNoReceiptPct|null; noReceiptGap|null; approverIsCashier; rankGap|null; lowVolume }
  ```

  `rankGap` is `postVoidGap`, unless `postVoidPartial` is set, in which case it is `voidGap`.

**Behaviour**
- **Stores:** intersect with the grant, silently. Restricted users get one provider call per store.
- **Rows:** paginate `getEvidence` to 2,000, then set `totalAtLeast`. Drop `void_kind='post_void'` rows for kind `void`.
- **Unavailable:** `available:false` when `getDataStatus().disabledMetrics` includes the metric, or when a `ProviderError` contains `metric_disabled` or unmapped. Never a 500.
- **Employee filter:** for `post_void`, filter in LAAM on `sale_employee_id`/`employee_id`. Otherwise use `dims.employee_id`.
- **Viewer (`role === "viewer"`):** `employees: []`; `employeeId` and `crossStore` are rejected (return null). The page strips `employee`, `view` and `cross` for viewers before calling, so it never gets null [b].
- The defaults for the T4b, T4c and T7 deps are no-ops (`{}`, `undefined`, `[]`) until those tasks wire them.
- T4a loads `run`, `rules` and `overrides` once into `ReportCtx` [N2].
- **`crossStore`:** honoured only for owner/admin.
- **Audit:** `pos_exceptions.run`, plus `pos_exceptions.employee_view` when `employeeId` is set.

**Tests** (`src/lib/intel/exceptions/report.test.ts`, with deps injected): use a fake provider whose `getEvidence` **honours `dims.location_id` and dates**. Extend `provider/fake.ts` behind an option, or write a local fake.
- **`member intersection`:** q `["00440","00441"]` for grant `["00440"]` → `stores == ["00440"]`; no call for 00441.
- **`cap`:** 2,100 rows → 2,000 rows, `totalAtLeast` 2000.
- **`unavailable`:** `disabledMetrics` → `available:false`, `rows:[]`. A thrown `metric_disabled` → the same.
- **`post_void employee filter in LAAM`:** no `dims.employee_id` is sent.
- **`void hides post_void rows`.**
- **`viewer gets no employees`;** viewer `employeeId` → null.
- **`member crossStore ignored`.**
- **`audit target`:** ids and enums only (no free text).

**Steps**
- [ ] Tests → FAIL.
- [ ] Implement.
- [ ] Unit → PASS.
- [ ] Commit `feat(intel): POS exceptions report core`.

### Task 4b: Coverage + threshold header (LAAM)

**Files**
- **Create** `src/lib/intel/exceptions/coverage.ts`: `export async function computeCoverage(ctx: ReportCtx, kind: ExceptionKind, rows: KindRows)`.
  - Candidates: `findingsOfRun(bp, ctx.run)` → `origin='rule'`, active status, `ruleId ∈ KIND_DEF[kind].ruleIds`, `findingVisible`.
  - If there are more than 10, return `skipped`.
  - Otherwise call `findingEvidenceItems` for each, in parallel. The highest `priorityScore` wins.
- **Create** `src/lib/intel/exceptions/header.ts`: `export async function thresholdHeader(ctx: ReportCtx, rows: KindRows)`.
  - Group post-void rows by `(location_id, local day)`.
  - Get `min_count`/`min_amount` from `resolveRule(rule, ctx.overrides, {location_id})`, with the rule taken from `ctx.rules`.
- Wire both as the `coverage` and `header` defaults in `report.ts`. The controller serializes this edit.

**Tests**
- coverage: `highest priority wins`; `skipped over 10`; `dismissed finding not counted`; `review finding not counted`.
- header: `store override min_count 5 used`; `amount summed per store-day`.

**Steps:** FAIL → implement → PASS → commit `feat(intel): exception coverage and threshold header`.

### Task 4c: Employee rollup + original tender (LAAM) [I5]

**Files**
- **Create** `src/lib/intel/exceptions/rollup.ts`:
  - pure `export function buildRollup(input: { metrics: MetricSeries[]; postVoidRows: …; refundRows: …; params: { minTransactions: number; minRefunds: number }; crossStore: boolean; partial: boolean }): EmployeeRow[]`;
  - plus `export async function rollupDep(ctx: ReportCtx, input: { postVoid?: KindRows; refund?: KindRows }): Promise<EmployeeRow[]>`. It fetches the metrics with `ctx.provider`, takes the params from `ctx.rules` and `ctx.overrides`, then calls `buildRollup`. It is the `rollup` dep [N2].
- **Create** `src/lib/intel/exceptions/tender.ts`: `export async function fillOriginalTender(ctx: IntelContext, saleIds: string[]): Promise<Record<string, string>>`. The `IntelContext` comes from `Scoped`, as `read/record.ts` callers build it [N1].
  - It uses `readRecord(ctx, "sale", id, …)` (`src/lib/intel/read/record.ts`) at concurrency 5, at most 50 ids.
  - It takes the dominant `tender_type` over tenders with `amount > 0`.
  - The result is `"mixed"` on a tie, and `"—"` when there are no tenders or on error.
- Wire `rollup` as the default in `report.ts` (controller-serialized).

**Rules**
- `getMetrics` with `grain:"total"`, `groupBy:["location_id","employee_id"]` for `retail.void_rate`, `retail.refund_rate` and `retail.no_receipt_refund_pct`.
- Pool Σnum/Σden and **apply `ratioScaleOf`** (`provider/aggregate.ts`), so rates are percent.
- Post-voids count by `sale_employee_id`; `voidedByCount` counts by `employee_id`; `postVoidAmount` and `refundAmount` are sums.
- Peer rate is leave-one-out, within the store, or across selected stores when `crossStore`. Gap = rate / peer; it is null when peer is 0 or null.
- `lowVolume` when transactions are below `minTransactions` (RET-VOID-001 effective, default 50), refunds are below `minRefunds` (RET-REF-001 `min_sample`, 10), or there are fewer than 2 events.
- `rankGap` per the T4a definition.

**Tests**
- **`percent scale`:** num 5 / den 100 → `voidRate` 5.
- **`leave-one-out`:** employees at 10/100, 0/100, 0/100 → the first has `peerVoidRate` 0 and `voidGap` null. Employees at 4/100 and 2/200 → `voidGap` 4.
- **`low volume 49 < 50`.**
- **`rankGap falls back when partial`.**
- **`tender`:** `[cash 50, check 56.5, check -56.5]` → `"check"`; a tie → `"mixed"`; an error → `"—"`; 60 ids → only 50 read.

**Steps:** FAIL → implement → PASS → commit `feat(intel): exception employee rollup and original tender`.

### Task 5: Review findings are private and inert (LAAM) [I7, I9]

**Files**
- **Create** `src/lib/intel/review-finding-access.ts`: `export async function reviewFindingAllowed(finding: { id: string; projectId: string; origin: string; createdBy: string | null }, userId: string): Promise<boolean>`. Allowed for:
  - the creator;
  - org `users.role` owner or admin;
  - `loadCase(userId, c.id)?.canManage` for any case with this `findingId`.
- Call it after `findingVisible` in:
  - `locateFinding` (`scoped.ts:51`)
  - `findingContextForUser` (`access.ts:218`)
  - `guardTask` (`http.ts:71`)
  - chat `findingById` deps (`chat/hook.ts:190, 213`)
- `prepareFindingCommand` and `prepareCreateTask` (`finding-actions.ts:37, 107`) → `action_unavailable` for `origin==="review"`. `loadFindingMenu` → `[]`.
- `loadFindingsList` / `findingsOfProject` (`findings-list-load.ts:17`): `origin='rule'`.
- Finding page (`app/(app)/home/findings/[id]/FindingView.tsx`, `view.ts`): for review findings, hide the comparison, confidence, priority, recommendation, commands and tasks blocks, and show `cases.origin.exceptionsReport`. Never render `wording`.
- **Create** the i18n key `cases.origin.exceptionsReport` in `dictionaries/cases.ts` (en, vi, zh).

**Tests**
- `review-finding-access.int.test.ts`: the creator, owner and case manager are allowed. Another member with the same grant gets null or not-found from **each** gate:
  - `locateFinding`
  - `findingContextForUser`
  - `guardTask`
  - chat `findingById`
- Unit: the command and create-task paths → `action_unavailable`; the menu → `[]`.
- Int: `loadFindingsList` excludes it.
- Invariant (int, existing fixtures): a review finding (lastRunId null) whose evidence holds a receipt is absent from:
  - the brief;
  - Home attention;
  - workflow `intel_list_findings`;
  - chat handles (`chat/handles.ts:161`);
  - `resolveBareRecordId` (`read/resolve-record.ts:30`).
- Unit: the `review:` dedupe key never matches the `engine/dedupe.ts` key format.

**Steps:** FAIL → implement → unit PASS → (controller) int PASS → commit `feat(intel): review findings are private and inert`.

### Task 6a: Case from the report (LAAM) [C2, I2, I3, I4, m5, m6]

Read **Deliberate deviations** in Global Constraints first.

Blast radius: `createIncidentCase` is shared by Review items, workflow `case_create` and chat.

**Files**
- **Modify** `src/lib/intel/cases/service.ts`:
  - extract from the private `resolveItems` (`service.ts:44`) `export async function buildCaseItemRows(ctx, caseId: string, evRefs: EvidenceRefs, refs: ItemRef[], found)`, which needs no finding [N8];
  - extract the write part of `createIncidentCase` (counter bump, `incidentCase` / items / report / event / audit inserts) into `export async function insertIncidentCase(tx, s: ActingScope, args: { caseId: string; rows; hash: string; input }): Promise<{ caseId: string; ref: string }>`;
  - `createIncidentCase` calls it inside its own `db.transaction`, with behaviour unchanged;
  - add `window_too_large` to `CaseDenial`, and map it to 400 in `cases/api.ts`;
  - add `"exceptions_report"` to `CaseSource` (`cases/types.ts`).
- **Create** `src/lib/intel/exceptions/rescan.ts`: `export async function rescanItems(ctx, kind, locationId, from, to, items): Promise<{ ok: true; rows: Map<string, { locationId: string; day: string; row: unknown[] }>; window: { from: string; to: string } } | { ok: false; denial: "window_too_large" | "items_not_in_evidence" | "forbidden"; items?: ItemRef[] }>`.
  - Bounded at 501 rows with dims `{location_id}`.
  - Check each row's `location_id` column equals `locationId`.
  - Compute the smallest covering whole-day window from the found rows.
- **Create** `src/lib/intel/exceptions/case-from-report.ts`: `export async function createCaseFromReport(userId, projectId, input)`. Steps:
  1. `locateProject` → role is not viewer → `storeGrantFor` contains `locationId` (runs **first**) [R2].
  1b. **Replay:** if an `incident_case` with this `(projectId, idempotencyKey)` exists, its `createdBy` is the caller, and its finding has `origin='review'` with `createdBy` the caller, return `{caseId, ref, created:false}` before any re-scan. If the key exists under any other condition → `bad_status` (409) [N8, R2].
  2. `bp.disabledFindingActions.includes(`${primaryRule}:create_case`)` → `action_unavailable`.
  3. `rescanItems` (permission, row `location_id`, window). Then build `evRefs = { metricKey, from: window.from, to: window.to, dims: { location_id } }` and call `findingEvidenceItems(provider, evRefs, refs, scoped.ctx.view)`. A non-empty `missing` → 422 `items_not_in_evidence`. Pass its `found` to `buildCaseItemRows(ctx, caseId, evRefs, refs, found)`. Never build item rows from the rescan map. All of this is provider work, outside any transaction [R1].
  4. One `db.transaction`: `pg_advisory_xact_lock(hashtext(dedupeKey))` → find or insert the review finding (spec §3 values) → `insertIncidentCase(tx, …)`.
  5. On `IDEMPOTENCY_UNIQUE` or `ITEM_UNIQUE`, the transaction rolls back. Then do replay or `heldOutcome` exactly as `service.ts:167-175` does, against the review finding looked up by `dedupeKey` (it may exist from an earlier request).
  - No cleanup delete is needed. Record that in the report.
- **Create** `src/app/api/intel/exceptions/cases/route.ts` (contract above).
- **Modify** `src/test/route-inventory.ts` and `src/test/isolation/cases.ts`: register the route plus a cross-org case.

**Tests** (`case-from-report.int.test.ts`)
- **creates:** the finding has `origin review`, `lastRunId` null, `acknowledged`, `low`, `thresholdParams` null; the case `ruleId` is RET-VOID-002.
- **`replay`:** the same key → same `caseId`, and one finding.
- **`concurrent create`:** `Promise.all`, different keys, same rows → one case; the other gets 409 `items_in_open_case`; finding count 1; no case with a null `findingId`.
- **`rejects foreign store`:** nothing written.
- **`items_not_in_evidence 422`.**
- **`window_too_large 400`.**
- **`client wider window`** → same `dedupeKey` as the exact window.
- **`disabled create_case`.**
- **`voids tab works`.**
- **`retry after evidence changed`:** the same key replays the case and does not return 422.
- **`replay refused after grant revoked`** → 404 or 403, with no ids [R2].
- **Existing suites rerun:** `cases/service.int.test.ts`, `workflow/case-create*.int.test.ts`, and the suites of `resolveItems`' two callers (find them with `grep -rn resolveItems src/lib/intel/cases`).
- **Unit:** `route-inventory.test.ts`.

**Steps:** FAIL → implement → (controller) int PASS → commit `feat(cases): create incident cases from the POS exceptions report`.

### Task 6b: Case wording by source (LAAM) [I11]

**Files**
- **Create** `src/lib/intel/cases/source.ts`: `export async function caseSourceOf(caseId: string): Promise<CaseSource | null>`. It reads the `created` event `payload.source`.
- **Modify:**
  - `components/intel/cases/CaseView.tsx`: header origin line (key `cases.origin.exceptionsReport`).
  - `src/lib/intel/cases/export.ts:154-155`: for `exceptions_report`, use the origin label in place of `detectedBy` and give no thresholds. `pdf.ts` only renders.
  - `src/lib/intel/cases/ai-check-run.ts:44`: the context gives the rule as "type of exception" and adds `noRuleFired: true`.
  - `ai-check.ts:70`: print "No rule fired".

**Tests**
- `export-source.test.ts`: an `exceptions_report` case has the origin label and no "Detected by"; a review-items case is unchanged.
- `ai-check.test.ts`: the prompt contains "No rule fired" only for report cases.

**Steps:** FAIL → implement → PASS → commit `feat(cases): report-opened cases say so on the page, packet and AI check`.

### Task 7: Row outcomes + case badges (LAAM) [I6, I2, m11]

Read **Deliberate deviations** in Global Constraints first.

**Files**
- **Create** `src/lib/intel/exceptions/outcomes.ts`:
  - `recordOutcomes(userId, projectId, input)`:
    - permission as T6a step 1;
    - `rescanItems`;
    - one transaction inserting one row per item, with `locationId` and the day from the row;
    - audit `pos_exceptions.review`, with no note.
  - `visibleOutcomes(userId, projectId, refs)`: returns the latest outcome, plus the notes for allowed viewers only.
  - `heldCases(userId, projectId, refs)`: built on a **new exported** `holdingCases(projectId, refs): Promise<Map<refKey, { caseId: string; caseRef: string }>>` in `cases/service.ts`, covering every holding open case, not just the first [N3]. Call `loadCase` once per distinct case. It gives ids only when visible, and `{}` per held row otherwise.
- **Modify** `src/lib/intel/cases/service.ts`: add `holdingCases` [N3].
- **Create** `src/app/api/intel/exceptions/reviews/route.ts` (contract above). Register it in the route inventory and isolation cases.
- **Wire** `visibleOutcomes` and `heldCases` as defaults in `report.ts` (controller-serialized).

**Tests** (int)
- **`append-only latest wins`.**
- **note length:** `note ""` and 501 chars → 400.
- **`rejects foreign store`.**
- **`wrong locationId`:** → 422 `items_not_in_evidence`.
- **`visibility`:** the owner sees notes; reviewer A sees notes; member B with the same grant sees nothing.
- **`no finding created or changed`.**
- **`audit target has no note`.**
- **`heldCases`:** a member who can't see the case gets the badge without a ref. Two rows held by **two different** cases each get their own case [N3].

**Steps:** FAIL → implement → (controller) int PASS → commit `feat(intel): exception review outcomes and case badges`.

### Task 8: Page `/home/exceptions` (LAAM) [m8, m9, m10]

Read **Deliberate deviations** in Global Constraints first.

**Files**
- Under `src/app/(app)/home/exceptions/` create:
  - `page.tsx`: server, following `home/transactions/page.tsx` for cookie, project, locale and scopes. It also calls `fillOriginalTender` for the visible post-void page; **no new route**.
  - `ExceptionsView.tsx` (client)
  - `page.test.tsx`
- Params via T4a `parseExceptionsParams` and `exceptionsHref`.
- `src/components/nav-links.tsx:55`: add `{ href: "/home/exceptions", label: "POS exceptions", Icon: <lucide icon> }` after Cases. Update `nav-links.test.tsx`.
- **Create** `src/i18n/dictionaries/exceptions.ts`: all T8 copy (en, vi, zh). Reuse `cases.origin.exceptionsReport`.

**UI per spec §2**
- Tabs and per-kind columns, `styles.table styles.evidenceTable`, and the `ReceiptDrawer` (void → `sale_id`).
- Badges: In alert, linking `/home/findings/{id}` with the tooltip; Reviewed; In case.
- The post-void header line.
- By-employee table sorted by `rankGap`; low volume dimmed and unranked; "Partial".
- Viewer: no checkboxes and no toggle.
- **Selection bar:** one store and one kind; posts per the HTTP contract. It handles 409 `items_in_open_case` with a link when `caseRef` is present, 422, and 400. The outcome dialog requires a 1–500-char note.
- Banner always shown.

**Tests**
- `page.test.tsx`:
  - a member with `stores=00441` gets only granted stores;
  - a viewer has no checkboxes, and `view=employees` falls back;
  - `available:false` shows "Not available for this data";
  - cap → "≥ 2,000";
  - a 32-day span → the default window.
- `ExceptionsView` unit:
  - two stores selected → Create case disabled, with the reason;
  - banner present;
  - 409 with `caseRef` → the link is shown.

**Steps:** FAIL → implement → PASS → commit `feat(home): POS exceptions report page`. The controller runs `npm run build` after T8 and T9.

### Task 9: Weekly template + intel node (LAAM) [C1, C3, I10, m4, m13, m14]

**Files**
- `src/lib/intel/read/names.ts`:
  - add `"intel_exceptions_summary"` to **`INTEL_READ_TOOLS`** (the runtime set: `runtime.ts:157`, `policy.ts:31`, `graphReadsIntel`, `writes-hash.ts:45`), to `INTEL_NODE_ACTIONS` (labelKey `wf.intel.exceptionsSummary`; en, vi and zh in `dictionaries/workflows.ts`) and to `INTEL_ACTION_SCHEMAS` (`{ project?: string }`);
  - add `export const INTEL_AUTHORING_TOOLS = ["intel_list_findings", "intel_get_record"] as const`.
- `src/lib/intel/read/authoring-tools.ts:21` and `src/lib/workflow/generateChat.ts:231`: use `INTEL_AUTHORING_TOOLS`. Type `DESCRIPTIONS` over it.
- `src/lib/workflow/intel-classify.test.ts:33`: pin `INTEL_READ_TOOLS` to the 3 entries and `INTEL_AUTHORING_TOOLS` to 2 [N4].
- `src/lib/intel/read/workflow.ts`: widen `IntelReadAction`. The handler:
  - refuses role viewer;
  - requires `project` when the user has more than one business project (`:79-91`);
  - window: 7 days ending at the as-of day (`dashboardAnchor`);
  - calls `runExceptionReport` (all kinds, grant stores), passing its run's `{ via, onOrgMcpResult }` so DAAB calls bill to the run [N1]. Test: the node's DAAB calls invoke the run's `onOrgMcpResult`.
- Its output:
  ```
  { window,
    stores: [{ locationId, postVoids: number|null, postVoidAmount: number|null, voids: number|null, refunds: number|null, refundAmount: number|null, partial: boolean }],
    topEmployees: EmployeeRow[] (≤5, !lowVolume, by rankGap),
    links: string[] (exceptionsHref) }
  ```
  - `null` means unavailable, never 0.
  - No customer or payment fields.
- `src/lib/presets/templates/schema.ts:33`: workflow `schedule: z.object({ cron: z.string() }).optional()`.
- `src/lib/presets/from-template.ts:47`: persist `suggestedSchedule`.
- `src/lib/presets/templates/sales.yaml`: bump the template `version:` if re-apply or upgrade logic keys on it (check the users of `templates/schema.ts:26`, and say which in the report) [g]. Workflow `weekly-pos-exceptions-review` (en, vi, zh), `schedule: { cron: "0 7 * * 1" }`. Graph:
  - `summary` (`kind: connector, connectorId: intel, action: intel_exceptions_summary`) →
  - `brief` (`kind: agent, customAgentId: "ref:sales-assistant"`, node `prompt`: "{{steps.summary.output}}\n\nSummarize only the JSON above in 3–5 lines. Use employee IDs only. Never use words that imply theft, guilt or wrongdoing. Include the links as they are.").
- `src/lib/presets/templates/catalog.test.ts`:
  - accept `connectorId === INTEL_CONNECTOR_ID && isIntelReadTool(action)` as built-in;
  - `:47` → `≤ 7`;
  - `:50` → `sales: 7`.
  - Update the other count pins (`from-template.int.test.ts`) if hit.
- Schedule form (T2): when the workflow has `suggestedSchedule`, prefill the cron. The zone comes from T2's `defaultScheduleTimeZone`.

**Tests**
- Unit:
  - `isIntelReadTool("intel_exceptions_summary")`;
  - not in the authoring tool names;
  - `graphReadsIntel(templateGraph) === true`;
  - a runtime test where the node dispatches to `runIntelRead`.
- Int:
  - a viewer → error;
  - a member → granted stores only;
  - **`null not 0`** for a disabled metric;
  - `partial` when capped (true for every store when its kind is capped) [c];
  - no `customer`, tender or payment keys;
  - `topEmployees ≤ 5`, none `lowVolume`;
  - a weekly run creates **no finding and no case** [m14].
- Template:
  - parses with `schedule`;
  - the brief prompt contains `{{steps.summary.output}}` [N5]. The rule sits in the node `prompt`, because the preset's system prompt overrides the node's `system` [e];
  - catalog passes;
  - `createPresetFromTemplateDetailed` stores `suggestedSchedule {cron:"0 7 * * 1"}`;
  - **`CaseCreateOutsideAlertError`** test for this template [m13].
- Form: prefill `0 7 * * 1` and `America/New_York` for a fixture business project with that zone [m4].

**Steps:** FAIL → implement → PASS → commit `feat(workflows): weekly POS exceptions review template`.

---

## After all tasks (controller)

1. Clean `tsc` and `npm run build`; LAAM unit, then integration (one runner); go `PACKS_DIR=… go test ./internal/intel/...`.
2. Opus whole-branch review (LAAM, packs, go). Run one fix wave.
3. Local deploy:
   - restart kg-server so it picks up pack 0.7.9;
   - `npm run db:migrate`;
   - `npm run schedules:recompute`;
   - rebuild `laam-app:latest` and `docker compose up -d app`;
   - re-apply the Sales preset for the demo org.
4. E2E with Chrome DevTools: spec demo 1–7 as member.poslog and owner.poslog.
5. Runbook `docs/runbooks/2026-12-14-nrf-poslog-demo-rollout.md`: migration, `schedules:recompute`, pack 0.7.9 publish order, Sales preset re-apply.
