# Widget Drill to Source Rows — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clicking a period, or a category group, on a Home time-series widget opens the source rows of exactly the metric that widget shows. Links are driven by a DAAB-reported `evidence` flag, never by metric or industry names in LAAM. The work also adds `has_data` so "Data shown" greys out options that have no data.

**Architecture:** DAAB's `kg_list_metrics` gains `evidence` and `has_data` per metric. LAAM carries both through its four catalog layers (daab → scoped → `catalogFor` → resolver). Each resolved slot gets `drill: boolean`. Widgets build links with one client-safe `drillHref`. `/home/transactions` accepts any metric that is offered by a widget the viewer can see, is enabled, and has `evidence: true`. Pack evidence SQL is fixed only where the source matrix (Task 0) says it fails.

**Tech Stack:** Go (stdlib, `database/sql`), Next.js 16 / React 19 / recharts, zod, Vitest (`--project unit` or `--project integration`, never bare); packs repo (SQL + YAML).

**Spec:** `docs/superpowers/specs/2026-12-13-widget-drill-to-source-rows-design.md` (v2). §7 overrides §4 where they conflict. LAAM paths are relative to `LAAM/`, Go paths to `ennam.kg.go/`, and pack paths to `ennam.kg.packs/`. All three are nested git repos on branch `task/improve_by_feedback_19112026`. Commit with `git -C <repo>`.

## Global Constraints
- A1: no metric key or industry name in LAAM code may decide whether a link shows. `TXN_METRIC` leaves the link decision path and is deleted (Task 8).
- A2: a store-limited viewer never sees another store's rows or `_source_ref`. Keep `sanitizeEvidencePage`, `storeParam` and `scopeProvider`.
- A3: the existing Refunds link on retail must survive the defaults. `evidence` must flow through all four layers (spec §7.1): the zod `listOut` schema and map in `provider/daab.ts`, `scopeProvider.listMetrics`, `sanitize` in `catalog.ts`, and `catalogFor`/resolver.
- A4: no dead links. `drill` is true only when the metric is non-null, the catalog has it, it is `enabled`, and `evidence === true`.
- Missing-field defaults (old DAAB): `evidence` missing means `false`; `has_data` missing means `true` (spec §4.2, §7.14).
- "`drill = false` chỉ khi catalog là `null`" (§7.3): `FALLBACK_CATALOG` slots get their flag from the real catalog like every other slot.
- Period of a point = `[b.start, b.start + blockDays)` (§7.8). Prior-period points never link. Windows are at most 91 days (`TXN_MAX_DAYS`), 50 rows per page (`TXN_PAGE_SIZE`), and the page's provider call is wrapped in `withTimeout(…, SOURCE_TIMEOUT_MS)` (5000 ms).
- `dim` param is `dim=<name>:<value>`, split on the first `:`. The value is 1–128 characters. The name must be in the metric's catalog `dims` and must not be `location_id`. Anything else is a 404 (§4.4, §7.6).
- Viewers keep today's access; no new permission (§4.4). The back link keeps `range`, `store` and `heatmap`.
- Release order: DAAB before LAAM (§4.2). The packs stay at **0.8.0**, which is untagged (`git tag -l 'v0.8*'` is empty) and unpublished. Any evidence SQL fix lands in 0.8.0 with a CHANGELOG line, so no crosswalk or Go pin changes. If 0.8.0 gets tagged before Task 2 lands, bump to 0.8.1 instead and update every `canonical: pack@ver` crosswalk pin and Go test pin (memory `pack-version-bump-crosswalk-pin`).
- New UI strings get vi/en/zh entries in `src/i18n/dictionaries/intel.ts`. All dictionary edits happen in Task 5 only (it is a shared file).
- Tests: LAAM `npx vitest run --project unit <paths>`. Go DB tests need both `KG_TEST_DATABASE_URL` and `KG_TEST_DSN` set to the dev DB on **:5433**; store tests read the first and handler tests the second, and either defaults to :5432. A skipped DB test reports as package PASS, so check `-v` output for `--- PASS`. Narrow `-run` so landed tests do not reset the `landed_ai` password. Pack-reading Go tests need `PACKS_DIR=<abs path>/ennam.kg.packs`.
- Git: always commit with a pathspec: `git -C <repo> add <paths> && git -C <repo> commit -m "…" -- <paths>`, because other agents may have files staged. Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Own paths only. Never `git stash`, `checkout` or `reset`. Only the controller runs integration tests and E2E, one runner at a time. Run `npm run build` before reporting any task that touches client components, except during Tasks 6 and 7 (see the Wave 4 row).

## Review Focus
1. A category value with `&`, `/`, `:`, spaces or Vietnamese diacritics round-trips: `drillHref` → `dimParam` → provider `dims.category` is byte-equal. The "Other" row and the empty-category row get no link (Task 5, Task 7).
2. A 90d range: each 7-day block links `[start, start+7)`, and the last block's `to` equals `range.current.to`. A 7d/30d point links exactly one day (Task 5).
3. A slow or failed catalog: Home renders with no links and no errors. `/home/transactions` shows "temporarily unavailable", not a 404 (Task 4, Task 7).
4. The clicked period returns `metric_disabled`: the page shows "no rows in this period". Any other provider error shows the error state (Task 7).
5. A saved "Data shown" choice whose metric has `has_data: false` still renders and is still saveable as the current value. The resolver fallback never picks it as a substitute (Task 4).

## Execution order

| Wave | Tasks | Notes |
|---|---|---|
| 0 | Task 0 (controller) | The source matrix gates Task 2. |
| 1 | Task 1 ∥ Task 2 ∥ Task 3 | Separate repos (Go, packs, LAAM provider). Task 2 is skipped if the matrix is all green. |
| 2 | Task 4 | Needs Task 3. |
| 3 | Task 5 | Needs Task 4 (`ResolvedSlot.drill`). Owns every i18n edit. |
| 4 | Task 6 ∥ Task 7 | Separate files. Implementers run only their unit tests. The controller runs `npx tsc --noEmit` and `npm run build` once both have committed, because one checkout must not run concurrent builds and a half-finished sibling breaks `tsc`. |
| 5 | Task 8 | Needs Tasks 6 and 7 committed. |
| 6 | Task 9 (backlog record), Task 10 (controller E2E) | |

---

### Task 0: Source matrix (controller runs; spec §5 "Ma trận nguồn", G5)

**Files:**
- Create: `LAAM/scripts/drill-matrix.ts`
- Create: `docs/superpowers/specs/2026-12-13-drill-source-matrix.json` (raw output) and `docs/superpowers/specs/2026-12-13-drill-source-matrix.md` (verdict table; later tasks read this)

**Interfaces:**
- Produces: the verdict table. Columns: `project | metric | widget.slot | enabled | has_data(pred) | day | week | store_day | category_90d | verdict`. Each probe cell is `rows/ms` or the error code. The verdict is one of `OK`, `NO_EVIDENCE` (expected only for `pharmacy.rx_sc_txn_count`), `NO_DATA` (expected for Rx options on T-log), `FIX_SQL`, `DROP_OPTION`.

Do not use the `mcp__daab__*` tools for this; the agent-session bridge may point at another project. The script goes through LAAM's own provider for each business project.

The script uses **system scope**, which sees all stores, and it only reads; the system connector is the only identity that writes. It therefore does not exercise the store-limited path. Task 7's tests and the Task 10 E2E prove that path.

- [ ] **Step 1: Write `scripts/drill-matrix.ts`**, following the guard pattern of `scripts/seed-intel-demo.ts`: `import "dotenv/config"` first, then dynamic imports of `@/db`, the `businessProjects` schema, `providerForProject`, `loadPacksStable`/`packsDir` and `withTimeout`/`SOURCE_TIMEOUT_MS`. For each bp id in argv:
  1. Load the bp row and build `providerForProject(bp, { mode: "system" })`. Print `bp.daabProjectId` so the full DAAB id is on record; the T-log id `48bd45cc…` is truncated in the brief.
  2. Call `listMetrics()` to get `asOf`, `packs` and the catalog. Load the pack via `loadPacksStable(packsDir(), packs.map(p => p.key))`. Collect every default and option key of `pack.dashboard` for every widget (`sales_trend`, `gross_margin_trend`, `actual_vs_forecast`, `store_ranking`, `refund_void`, `basket`, `category_sales`, `labor_productivity`; `drillableOptionKeys` makes all of them reachable on the page), deduplicated by key and tagged with every `widget.slot` that offers it.
  3. Predict `has_data`: `getMetrics({ metricKeys:[k], from: asOf-89, to: asOf+1, grain:"total" })` has a non-null point.
  4. Run the evidence probes, each with `limit: 50, offset: 0` and wrapped in `withTimeout(…, SOURCE_TIMEOUT_MS)`. Record `rows`, `hasMore`, `ms`, and the error (`ProviderError.code` plus the first 120 chars of the message, mapping `/metric_disabled/` to `metric_disabled`):
     - `day` = `[asOf, asOf+1)`, no dims;
     - `week` = `[asOf-6, asOf+1)`, no dims (a 90d block);
     - `store_day` = `day` with `dims` and `dimsFilter` set to the first `location_id` from a `groupBy:["location_id"]` read of that day;
     - `category_90d` = `[asOf-89, asOf+1)` with `dims.category` set to the top category from a `groupBy:["category"]` total. Only for metrics whose catalog dims include `category`. Also check that every returned row whose columns include `category` equals the requested value (`filter_ok`).
     - For `day`, also record the metric's day value. If rows = 0 while the value ≠ 0, flag `FILTER_MISMATCH`.
  5. Write JSON to stdout and a markdown summary to stderr.
- [ ] **Step 1b: Smoke test.** Run the script with one bp and `--list-only` (`listMetrics` only). If an import in the `providerForProject` chain fails under plain tsx (`server-only`, `next/headers`, `next/cache`), port the same logic into a `--project unit` vitest file with the DB left unmocked, and run it with `.env` loaded. Never use `--project integration`, which rebuilds `laam_test`.
- [ ] **Step 2: Run against both local projects** with DAAB, kg-bridge and LAAM's DB up:
  `cd LAAM && node --env-file=.env node_modules/.bin/tsx scripts/drill-matrix.ts bp-aios-poslog-demo-4643 bp-pharmacy-demo-t-log-9d42 > ../docs/superpowers/specs/2026-12-13-drill-source-matrix.json 2> ../docs/superpowers/specs/2026-12-13-drill-source-matrix.md`
  Expected: POSLog `asOf` = `2026-12-09` (NY timezone). Both projects list every option. The script exits 0.
- [ ] **Step 3: Assign verdicts in the `.md`.** `FIX_SQL` applies to any probe error other than `metric_disabled`/no-evidence, any `ms > 4000` (the page times out at 5000), `FILTER_MISMATCH`, or `filter_ok = false`. Use `DROP_OPTION` only when Task 2 cannot fix the SQL. Confirm the known facts: `pharmacy.rx_sc_txn_count` is `NO_EVIDENCE`; the Rx options on T-log are `NO_DATA`. A `metric_disabled` on a single probe counts as OK (§7.2).
- [ ] **Step 4: Commit.** `git -C LAAM add scripts/drill-matrix.ts && git -C LAAM commit -m "chore(intel): drill source matrix script" -- scripts/drill-matrix.ts`, then in the workspace `git add <both matrix files> && git commit -m "docs(spec): drill source matrix (POSLog + T-log)" -- <both matrix files>`.

### Task 1: DAAB `evidence` + `has_data` in `kg_list_metrics`

**Files:**
- Modify: `ennam.kg.go/internal/intel/engine/query.go` (`CatalogMetric`, `ListMetrics`)
- Modify: `ennam.kg.go/internal/intel/intelstore/store.go` (new method)
- Test: `ennam.kg.go/internal/intel/engine/query_test.go`, and new `ennam.kg.go/internal/intel/engine/catalog_json_test.go`

**Interfaces:**
- Produces: in the JSON for each `kg_list_metrics.metrics[]` entry, `"evidence": bool` and `"has_data": bool`, with no `omitempty`.
- Produces: `func (s *Store) MetricKeysWithData(ctx context.Context, projectID string, keys []string, since time.Time) (map[string]bool, error)`. It is one query that probes each key through index `metric_value_lookup (project_id, metric_key, period_date)`:
  `SELECT k FROM unnest($2::text[]) k WHERE EXISTS (SELECT 1 FROM metric_value WHERE project_id = $1 AND metric_key = k AND period_date >= $3)`.
  Pass `keys` as `pq.Array(keys)`, the catalog's `cat.MetricKeys()`.

Before editing, run `spectex_get_blast_radius` on `ListMetrics` and `CatalogMetric`.

- [ ] **Step 1: Write the failing tests.**
  - `TestCatalogMetricJSONHasFlags` (no DB): `json.Marshal(CatalogMetric{Key:"k"})` contains `"evidence":false` and `"has_data":false`.
  - Extend `TestQuery_ListMetrics`, and add `TestQuery_ListMetricsEvidenceAndHasData`. With asOf `2026-07-31`:
    - `base.order_total` has an evidence file and a row at `2026-07-21`, so `Evidence == true` and `HasData == true`.
    - The other base metric gets `delete(e.reg.Packs["base"].Evidence, key)` (or the fixture's metric without evidence) and only a row at `2026-03-01`, outside the 90 days, so `Evidence == false` and `HasData == false`.
    - After `SetMappingStatus(..., "order", intel.MappingBroken)`, `base.order_total` has `Evidence == false` because it is not enabled.
  - `TestQuery_ListMetricsHasDataFailsOpenWhenEmpty` (I2): a project with no `metric_value` rows at all has `HasData == true` for every metric.
  - Registry isolation (M5): each test builds its own env (`newEnv(t)`) and mutates only that env's registry. If the env shares a cached pack registry with other tests, deep-copy the pack before deleting an evidence entry, or restore it in `t.Cleanup`. Never mutate a shared registry.
- [ ] **Step 2: Run and see them fail.** `cd ennam.kg.go && KG_TEST_DATABASE_URL=<:5433 DSN> KG_TEST_DSN=<:5433 DSN> go test ./internal/intel/engine/ -run 'TestCatalogMetricJSON|TestQuery_ListMetrics' -v`. Expected: compile failure (unknown fields).
- [ ] **Step 3: Implement.**
  - Add `Evidence bool \`json:"evidence"\`` and `HasData bool \`json:"has_data"\`` to `CatalogMetric`.
  - In `ListMetrics`, set `Evidence = cat.Evidence[k] != nil && avail[k].Enabled`.
  - Make one `MetricKeysWithData` call per request with `since = ps.asOf.AddDate(0, 0, -89)`, under its own `context.WithTimeout(ctx, 500*time.Millisecond)`.
  - Fail open, setting `HasData = true` for every metric (the same meaning as a missing field), when any of these holds:
    - the query errors or times out (log at warn level);
    - `ps.asOf.IsZero()` (skip the query);
    - the result map is empty, because the project has no `metric_value` rows at all yet (I2).
- [ ] **Step 4: Run the tests.** Same command; expect `--- PASS` for each. Also run `KG_TEST_DATABASE_URL=<:5433 DSN> KG_TEST_DSN=<:5433 DSN> go test ./internal/handler/ -run IntelMetrics -v` and `go vet ./internal/intel/...`.
- [ ] **Step 5: Check spec §7.12.** It is already covered by `TestEvidenceReferencesEveryMetricDim`. Run `PACKS_DIR=$(cd ../ennam.kg.packs && pwd) go test ./internal/intel/ -run TestEvidenceReferencesEveryMetricDim -v` and expect `--- PASS` (not SKIP). If `internal/bridge/schema.go` documents the `kg_list_metrics` output fields, add the two new fields there.
- [ ] **Step 6: Commit.** `git -C ennam.kg.go commit -m "feat(intel): kg_list_metrics evidence and has_data flags" -- <the files above>`.

### Task 2: Pack evidence fixes from the matrix (conditional)

Skip this task, and say so, if the Task 0 verdicts contain no `FIX_SQL`.

**Files:**
- Modify: `ennam.kg.packs/<pack>/daab/evidence/<name>.sql`, one per `FIX_SQL` row
- Modify, only for `DROP_OPTION`: `ennam.kg.packs/<pack>/laam/dashboard.yaml`
- Modify: `ennam.kg.packs/CHANGELOG.md` (a line under 0.8.0)

**Interfaces:**
- Consumes: the Task 0 verdict table.
- Produces: evidence SQL that passes all four probes on both projects.

- [ ] **Step 1:** For each `FIX_SQL` row, write down the failing probe and its cause from the matrix: an error message, `EXPLAIN (ANALYZE)` run as `landed_engine` (never as admin; memory `landed-rls-blocks-jsonb-expression-index`), or a filter mismatch.
- [ ] **Step 2:** Fix the SQL.
  - Keep every `(:dim_<d> IS NULL OR … = :dim_<d>)` filter and the `ORDER BY`.
  - Prefer filtering on the generated key columns that landed already exposes.
  - Do not add per-source-mode flags in Go (§7.7).
  - If a fix is impossible, remove the option from `dashboard.yaml`. Keep its default valid, so that LAAM `packs-content.test.ts` passes.
- [ ] **Step 3: Verify.**
  - Wait until Task 1 has committed, or run a kg-server image built from `ennam.kg.go` HEAD, so the re-run matrix reads the new catalog flags.
  - Check how the local kg-server loads packs: a volume mount of the working tree, a baked image, or packregistry (`docker compose config kg-server`, its `PACKS_DIR`). Make it serve the edited working tree, then restart it.
  - Re-run the Task 0 command. Every former `FIX_SQL` row must now be `OK`. Commit the regenerated matrix files.
  - Run `PACKS_DIR=… go test ./internal/intel/ -run 'TestEvidenceReferencesEveryMetricDim|TestChangedEvidenceSelectsImpact|TestExceptionReportEvidenceColumns' -v` and expect `--- PASS`.
  - Run `npx vitest run --project unit src/lib/intel/pack/packs-content.test.ts` in LAAM.
- [ ] **Step 4: Commit.** `git -C ennam.kg.packs commit -m "fix(packs): evidence SQL for drill on landed/POSLog (0.8.0)" -- <changed files>`.

### Task 3: LAAM catalog layers carry `evidence` and `hasData`

**Files:**
- Modify: `docs/superpowers/plans/2026-10-02-proactive-intelligence-master.md` §2.5 first (`types.ts` is LOCKED to it)
- Modify: `LAAM/src/lib/intel/provider/types.ts`, `provider/daab.ts`, `provider/scoped.ts`, `LAAM/src/lib/intel/catalog.ts`
- Test: the existing `provider/daab.test.ts` and `provider/scoped.test.ts` (add cases); create `LAAM/src/lib/intel/catalog.test.ts`

**Interfaces:**
- Produces: `MetricCatalogItem` gains `evidence?: boolean; hasData?: boolean`.
- Produces: `DaabProvider.listMetrics` always sets both fields: `evidence: m.evidence ?? false`, `hasData: m.has_data ?? true`. The zod schema has `evidence: z.boolean().optional()` and `has_data: z.boolean().optional()`.
- `scopeProvider.listMetrics` and `sanitize` copy both fields. Each field is copied only when it is defined, so items stay deep-equal for fakes that omit them.

- [ ] **Step 1: Write the failing tests.**
  - daab: a payload with `evidence: true, has_data: false` maps to `evidence: true, hasData: false`. A payload without the fields maps to `evidence: false, hasData: true`.
  - scoped (a restricted scope): both fields survive.
  - catalog: `catalogFor` returns both fields, from a cold call and from a cache hit.
- [ ] **Step 2: Run.** `npx vitest run --project unit src/lib/intel/provider/daab.test.ts src/lib/intel/provider/scoped.test.ts src/lib/intel/catalog.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Edit the master plan's `MetricCatalogItem` line identically to `types.ts`, then make the code changes.
- [ ] **Step 4: Run the tests (PASS), then `npx tsc --noEmit`.**
- [ ] **Step 5: Commit.** LAAM: `feat(intel): catalog carries evidence and hasData`. Workspace (master plan only): `docs(plan): MetricCatalogItem evidence/hasData`.

### Task 4: Resolver — `drill`, `has_data`, drillable keys, catalog on the layout

**Files:**
- Modify: `LAAM/src/lib/intel/home/dashboard/resolve.ts`, `layout-for-project.ts`, `LAAM/src/lib/intel/home/load.ts` (the `.catch` fallback at ~line 256 must return `catalog: null` too, so the type stays whole)
- Test: `resolve.test.ts`, `layout-for-project.test.ts`, `settings-model.test.ts`, and new `LAAM/src/lib/intel/home/dashboard/drill-chain.test.ts`

**Interfaces:**
- Consumes: Task 3's `MetricCatalogItem.evidence/hasData`.
- Produces:
  - `ResolvedSlot` gains `drill: boolean`. It is `catalog !== null && metric !== null && item?.enabled === true && item.evidence === true`.
  - In `fitting`, an option's `enabled` becomes `item.enabled && item.hasData !== false`. Settings then greys it with the existing `settings.homeDash.noData` string, and `parsePatch` refuses it unless it is the current value. No Settings code changes.
  - Never auto-pick a no-data metric (I3).
    - The pack default candidate (`cat.default`, and `fb.default` in the zero-options branch) is taken only if its option is `enabled`.
    - Org and user candidates keep today's rule (any fitting option), so a saved choice survives.
    - If no candidate matches: `(options.find(o => o.key === fb.default && o.enabled) ?? options.find(o => o.enabled) ?? options[0])?.key ?? null`.
  - `export function drillableOptionKeys(d: ResolvedDashboard): Set<string>` returns every option key of every slot of widgets with `on && allowed` (§7.4).
  - `resolvedLayoutFor(...)` also returns `catalog: MetricCatalogItem[] | null` (the raced catalog; `null` means failed or timed out).

- [ ] **Step 1: Write the failing tests.**
  - resolve, `drill` matrix (§5):
    - evidence `true` → `true`;
    - `false` → `false`;
    - field missing → `false`;
    - `catalog: null` → `false`;
    - metric `null` → `false`;
    - enabled `false` + evidence `true` → `false`;
    - a slot the pack does not declare (`FALLBACK_CATALOG`), with catalog evidence `true` → `true`.
  - resolve, `has_data`:
    - an option with `hasData:false` has `enabled:false`;
    - a user-saved metric with `hasData:false` stays the slot's `metric`;
    - when `fb.default` is absent and `options[0]` has no data, the fallback picks the first enabled option;
    - a pack whose `default` has `hasData:false`, with no org or user choice, resolves to `fb.default` when that is enabled, else to the first enabled option, never to the no-data default;
    - `fb.default` present but `hasData:false` → the first enabled option.
  - resolve: `drillableOptionKeys` excludes options of a widget with `on:false` and of a widget with `allowed:false`.
  - settings-model: `parsePatch` returns `null` for a `hasData:false` option that is not current, and accepts it when it is current.
  - layout-for-project: `catalog` is `null` on catalog timeout and the items on success.
  - drill-chain (§7.1 end-to-end):
    - raw DAAB `kg_list_metrics` payload with `evidence:true`;
    - `DaabProvider` (built as in `daab.test.ts`);
    - `scopeProvider(…, { mode:"user", locationIds:["S1"] })`;
    - `catalogFor`;
    - `resolveDashboard`;
    - expect `widgets.refund_void.slots.a.drill === true` for `retail.refund_count`.
- [ ] **Step 2: Run.** `npx vitest run --project unit src/lib/intel/home/dashboard/`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement** the signatures above.
- [ ] **Step 4: Run the tests (PASS), then `npx tsc --noEmit`.** Also run `src/components/settings` tests if any exist (`git ls-files LAAM/src/components/settings | grep test`).
- [ ] **Step 5: Commit.** `feat(home): slot drill flag and has_data in Data shown`.

### Task 5: `drillHref`, DTO links, all i18n keys

**Files:**
- Modify: `LAAM/src/lib/intel/home/attention-links.ts`, `LAAM/src/components/intel/home/dashboard/dto.ts`, `LAAM/src/i18n/dictionaries/intel.ts`
- Test: `LAAM/src/lib/intel/home/attention-links.test.ts` (create or extend), new `LAAM/src/components/intel/home/dashboard/dto.test.ts`

**Interfaces:**
- Consumes: `ResolvedSlot.drill` (Task 4).
- Produces, in `attention-links.ts` (still dependency-free):
  ```ts
  export function drillHref(p: { project: string; metric: string; from: string; to: string; store?: string | null;
    range: "7d" | "30d" | "90d"; heatmap?: string | null; dim?: { name: string; value: string } | null; page?: number }): string
  ```
  The query order is `project, metric, from, to, [store], range, [heatmap], [dim], [page>1]`. Every value is `encodeURIComponent`'d. `dim` is written as `encodeURIComponent(name + ":" + value)`. `range` is always present, unlike `homeHref`, because the page's back link needs it.
- Produces, in `dto.ts`:
  ```ts
  export type PeriodLink = (start: string) => { href: string; label: string };
  export function periodLinker(src: Pick<DashboardSource, "projectId" | "range" | "store" | "heatmapMetric">, slot: ResolvedSlot,
    label: (period: string) => string, blockDays?: 1 | 7): PeriodLink | null  // null unless slot.drill && slot.metric
  export function refundBars(count: SeriesResult, rate: SeriesResult, src: Pick<DashboardSource, "range">, a: PeriodLink | null, b: PeriodLink | null): RefundDto | null
  export function basketPoints(tx: SeriesResult, ticket: SeriesResult, src: Pick<DashboardSource, "range">, a: PeriodLink | null, b: PeriodLink | null): BasketDto | null
  export function categoryLinks(src: Pick<DashboardSource, "projectId" | "range" | "store" | "heatmapMetric">, slot: ResolvedSlot,
    label: (group: string) => string): ((group: string) => { href: string; label: string } | null) | null
  ```
  - `periodLinker` sets the window to `from = start` and `to = addDays(start, blockDays ?? src.range.blockDays)`.
  - The category dim name is `SLOT_SPECS.category_sales.primary.dims.find(d => d !== "location_id")`. The window is `src.range.current`. An empty group returns `null`; callers pass the "Other" row as empty.
  - DTO shapes:
    - `RefundBarDto` becomes `{ label; count; rate; href: string|null; openLabel: string|null; rateHref: string|null; rateLabel: string|null }`;
    - `BasketDto.points[]` gains `txHref, txLabel, ticketHref, ticketLabel` (all `string|null`);
    - `TXN_METRIC` is no longer imported in `dto.ts`.
- Produces these i18n keys. Keep the existing `intel.txn.pinned` ("Showing store {store} only.") as the store note; no new store key. Delete `intel.dash.chart.openRefunds`, `intel.txn.title` and `intel.txn.empty` (never `intel.txn.pinned`) once Tasks 6 and 7 stop using them (in Task 8; until then keep them).
  | key | vi | en | zh |
  |---|---|---|---|
  | `intel.dash.chart.openRows` | `Xem dòng gốc: {metric} · {period}` | `View source rows: {metric} · {period}` | `查看明细：{metric} · {period}` |
  | `intel.txn.titleFor` | `Dòng gốc: {metric}` | `Source rows: {metric}` | `明细：{metric}` |
  | `intel.txn.emptyRows` | `Không có dòng nào trong kỳ này.` | `No rows in this period.` | `此期间没有记录。` |
  | `intel.txn.group` | `Nhóm: {value}` | `Group: {value}` | `分组：{value}` |
  | `intel.txn.definition` | `Các dòng tạo nên con số này theo định nghĩa của gói dữ liệu.` | `The rows behind this number, as the data pack defines it.` | `按数据包定义，构成此数字的记录。` |
  | `intel.txn.unavailable` | `Tạm thời không tải được danh sách. Vui lòng thử lại sau.` | `The list is temporarily unavailable. Please try again later.` | `列表暂时无法加载，请稍后重试。` |

- [ ] **Step 1: Write the failing tests.**
  - `drillHref`:
    - `{project:"bp 1", metric:"retail.net_sales", from:"2026-12-01", to:"2026-12-02", store:"S/1", range:"30d", dim:{name:"category", value:"A&B: ñ"}}` produces `/home/transactions?project=bp%201&metric=retail.net_sales&from=2026-12-01&to=2026-12-02&store=S%2F1&range=30d&dim=category%3AA%26B%3A%20%C3%B1`;
    - `page: 1` is omitted and `page: 2` is appended.
  - `periodLinker`:
    - `null` when `drill` is false;
    - with `blockDays: 7` and start `2026-09-11`, it gives `from=2026-09-11&to=2026-09-18`;
    - it carries `store` and `heatmap` when set.
  - `refundBars`: with `a` set and `b` null, every bar has `href`, `rateHref === null` and `rateLabel === null`. With both null, there are no hrefs.
  - `basketPoints`: per-series links are independent.
  - `categoryLinks`: `null` when `drill` is false; the group `""` returns `null`; `"Thuốc ho"` produces `dim=category%3AThu%E1%BB%91c%20ho` and `from/to = range.current`.
  - Keep `src/i18n/dictionaries/intel.test.ts` passing (locale parity).
- [ ] **Step 2: Run.** `npx vitest run --project unit src/lib/intel/home/attention-links.test.ts src/components/intel/home/dashboard/dto.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests above plus `src/i18n` (PASS), then `npx tsc --noEmit`.** It may fail only at the `refundBars` call in `widgets.server.tsx`. Patch that call minimally by passing `periodLinker(src, a, …)` and `null`, so the tree compiles; Task 6 completes the wiring.
- [ ] **Step 5: Commit.** `feat(home): drillHref and per-series period links`.

### Task 6: Charts and widgets render the links (parallel with Task 7)

**Files:**
- Modify: `LAAM/src/components/intel/home/dashboard/chartKit.tsx`, `TrendLine.tsx`, `RefundVoid.tsx`, `Basket.tsx`, `ActualVsForecast.tsx`, `CategorySales.tsx`, `widgets.server.tsx`; `LAAM/src/lib/intel/home/dashboard/build.ts` (`TrendResult`) and `forecast.ts` (`ForecastPoint`)
- Test: `dashboard.test.tsx`, `slots.test.tsx`, `characterise.test.tsx` (unchanged queries), `build.test.ts`, `forecast.test.ts`

**Interfaces:**
- Consumes: Task 5's `periodLinker`, `categoryLinks`, DTO fields, and `intel.dash.chart.openRows`.
- Produces: an explicit period start on every linkable point (I4).
  - `TrendResult` `ok.points[i]` gains `start: string`. Index `i` maps to block `i` of `blocks(cur, range.current, range.blockDays)` (`build.ts:115`). Blocks are aligned to `w.to`: `start = addDays(w.to, -blockDays * (count - i))`, where `count = floor(days / blockDays)`. So `start = now[i].start`, the link window is `[start, start + blockDays)`, and the last block's end equals `range.current.to`. The prior value at the same index never links.
  - `ForecastPoint` gains `start: string` equal to its `day` (actual points are always daily, `blockDays` 1).
  - Links are built from `start`, never by parsing `label`.
- Produces: `TrendDto.points[]` (`TrendLine.tsx`) and `ForecastDto.points[]` (`ActualVsForecast.tsx`) gain `href: string|null; openLabel: string|null`, filled in `widgets.server.tsx` from `periodLinker(start)`.
- Produces, in `chartKit.tsx`:
  - `LinkBar(props: { x?, y?, width?, height?, href: string|null, label: string|null, fill: string })`, moved from `RefundVoid`;
  - `LinkDot(props: { cx?, cy?, href: string|null, label: string|null, stroke: string })`. It renders nothing when `href` is null. Otherwise it renders `<a href aria-label={label}>` wrapping a transparent `r=8` hit circle and a visible `r=2.5` dot. It is keyboard-focusable and needs no JS.
- The aria label is `t("intel.dash.chart.openRows", { metric: cap(nameOf(t, src, slot.metric)), period: periodLabel(start, blockDays, locale) })`.
- Wiring per widget:
  - Sales trend and gross margin trend link the current line only.
  - Refunds/voids link bars (slot `a`) and rate dots (slot `b`).
  - Basket links bars (slot `a`) and ticket dots (slot `b`).
  - Actual vs forecast links only Actual points, only when `src.store !== null`, `!future` and `actual !== null`, with `blockDays` 1.
  - Category gives `BarRow.href` from `categoryLinks`; the "Other" row gets none.

- [ ] **Step 1: Write the failing tests** in `dashboard.test.tsx`/`slots.test.tsx`. Each widget renders `<a>` with the expected href when `drill` is true, and no `<a>` when it is false. Cover:
  - Refunds with `a.drill=false, b.drill=true`: only the dots link;
  - Actual vs forecast with `store=null`: no links;
  - a prior-period point never links;
  - a 90d range links 7-day blocks; in `build.test.ts`, `trendSeries` on a 90d range has `points[0].start === addDays(range.current.to, -7 * 12)` and the last `start + 7 === range.current.to`;
  - in `forecast.test.ts`, every point's `start` equals its `day`;
  - Category "Other" has no link;
  - a pharmacy option such as `pharmacy.rx_revenue` with `drill:true` links. This proves A1: behaviour follows the flag, not the key.
- [ ] **Step 2: Run.** `npx vitest run --project unit src/components/intel/home/dashboard/`. Expected: FAIL.
- [ ] **Step 3: Implement.** Remove the `TXN_METRIC` import from `widgets.server.tsx`.
- [ ] **Step 4: Verify.**
  - Run the dashboard tests and expect PASS.
  - `characterise.test.tsx` must pass with its query snapshot byte-identical. If a render snapshot differs only by added `href`/`aria-label`, update it with `-u` and list the diff for the reviewer.
  - The controller runs `npx tsc --noEmit` and `npm run build` after Wave 4.
- [ ] **Step 5: Commit.** `feat(home): period and category links on Home widgets`.

### Task 7: `/home/transactions` for any eligible metric (parallel with Task 6)

**Files:**
- Modify: `LAAM/src/app/(app)/home/transactions/page.tsx`, `params.ts`, `TransactionsView.tsx`
- Test: `LAAM/src/app/(app)/home/transactions/page.test.tsx`, plus `params.test.ts` (create if absent)

**Interfaces:**
- Consumes:
  - `resolvedLayoutFor` → `{ resolved, catalog, glossary }` and `drillableOptionKeys` (Task 4);
  - `drillHref` (Task 5);
  - `homeMetricName` (`metric-name.ts`);
  - the i18n keys from Task 5.
- Produces:
  - `export function dimParam(v: string | string[] | undefined): { name: string; value: string } | null | "bad"`. Absent or `""` gives `null`. An array, no `:`, an empty name, an empty value, or a value longer than 128 characters gives `"bad"`. The split is on the first `:`.
  - `TransactionsModel` gains `title: string; notes: string[]; unavailable: boolean`.
- Page order:
  1. Run `auth`, `windowParams` and `dimParam` (`"bad"` → 404).
  2. Resolve the project context as today, then the user-scoped provider.
  3. Call `resolvedLayoutFor({ ctx, provider, mode: "user", deps: { latestRunRef: async () => runRef } })`. The page already read `runRef` (`latestSucceededRun` → `runRefOf`).
     - Leave `sections` out. `resolvedLayoutFor` then derives it from that run's pack as `runRef ? personaConfig(pack.roles, ctx.persona).sections : []`, the same persona rule as Home.
     - Never pass `sections: []` while a run exists: that hides persona-gated widgets, so their options would 404.
     - Add a test: with a run whose persona includes `predictions`, an `actual_vs_forecast` option is accepted.
  4. If the metric is not in `drillableOptionKeys`, 404.
  5. If `catalog === null`, render with `unavailable: true` and make no evidence call (§7.10).
  6. If the item is missing, not `enabled`, or `evidence !== true`, 404.
  7. If `dim` is set, its name must be in `item.dims` and must not be `LOCATION_DIM`; otherwise 404.
  8. Call evidence with:
     - `dims = { ...(readStore && {location_id: readStore}), ...(dim && {[dim.name]: dim.value}) }`;
     - `dimsFilter = { ...(readStore && {location_id:[readStore]}), ...(dim && {[dim.name]:[dim.value]}) }`, or `undefined` when empty.
  9. A `ProviderError` with `code === "tool_error"` matching `/metric_disabled/` becomes an empty page (§7.2). Any other error sets `evidence: null`.
- `link()` uses `drillHref` with `metric` and `dim` (§7.9). `readStore` and the store chips stay as today (§7.11 ruling (c), Task 9). `pinnedStore` becomes `restricted && !store ? readStore : null`: the "Showing store X only." note renders whenever a restricted viewer has no store picked, chips or not. This makes the difference from Home's all-stores total visible.

- [ ] **Step 1: Write the failing tests.** Mock `resolvedLayoutFor`. Replace the test "any metric other than retail.refund_count is not found" with:
  - a metric not offered by any `on && allowed` widget → `NOT_FOUND`. Include the §7.4 case: a viewer typing an option of a widget that is not allowed for them (for example `labor_productivity` `on:false`) gets 404;
  - catalog `evidence:false` → 404; `enabled:false` → 404;
  - `dim=brand:X` (not in dims) → 404; `dim=location_id:S1` → 404; `dim=category:` → 404; a 129-character value → 404;
  - `dim=category:A%26B` → provider `dims.category === "A&B"` and `dimsFilter.category` equal to `["A&B"]`;
  - catalog `null` → "temporarily unavailable" text and `getEvidence` not called;
  - `metric_disabled` → `No rows in this period.`; another `tool_error` → the error text;
  - the `h1` is `Source rows: <homeMetricName>`. Use a glossary-named pharmacy metric to prove no hard-coded title;
  - next/prev links keep `metric`, `dim` and `store`;
  - a restricted viewer with `store=FOREIGN` still reads only an own store (existing tests stay green);
  - `retail.refund_count` with `evidence:true` still works (A3);
  - §7.11 ruling (c): a restricted viewer (`locationIds:["S1","S2"]`, options S1 and S2) with no `store` param gets a `getEvidence` call with `dims.location_id === "S1"`, the text `Showing store S1 only.` and both store chips.
- [ ] **Step 2: Run.** `npx vitest run --project unit "src/app/(app)/home/transactions/"`. Expected: FAIL.
- [ ] **Step 3: Implement.** The view renders `model.title` in the `h1` and the caption, renders `model.notes` (period, group, and the `intel.txn.definition` note from §4.5; the store note stays the existing `pinnedStore` line with `intel.txn.pinned`), shows `intel.txn.emptyRows` for no rows, and shows `intel.txn.unavailable` when `unavailable` is true. Remove the `TXN_METRIC` re-export and its use in `params.ts`/`page.tsx`.
- [ ] **Step 4: Run the tests (PASS).** The controller runs `tsc` and the build after Wave 4.
- [ ] **Step 5: Commit.** `feat(home): source rows page for any metric with evidence`.

### Task 8: A1 guard and cleanup

**Files:**
- Modify: `LAAM/src/lib/intel/home/dashboard/metrics.ts` (delete `TXN_METRIC`), `LAAM/src/i18n/dictionaries/intel.ts` (delete `intel.dash.chart.openRefunds`, `intel.txn.title`, `intel.txn.empty` if unused; keep `intel.txn.pinned`)
- Create: `LAAM/src/components/intel/home/dashboard/no-metric-keys.test.ts`

- [ ] **Step 1: Write the test** (spec §5 source-read). It reads every non-test `.ts`/`.tsx` under `src/components/intel/home/dashboard/` and `src/app/(app)/home/transactions/`. It asserts that none contains `TXN_METRIC`, and none contains a quoted metric-key literal matching `/["'`](retail|pharmacy)\.[a-z_]+["'`]/`. If the test finds such a literal today, list it. A literal used only for display may be allowed only after the reviewer agrees, and only via an explicit allowlist entry with a reason.
- [ ] **Step 2: Run** `npx vitest run --project unit src/components/intel/home/dashboard/no-metric-keys.test.ts`. Expect FAIL until the deletion, then PASS.
- [ ] **Step 3: Delete the symbols.** Run `grep -rn "TXN_METRIC\|openRefunds\|intel.txn.title\"\|intel.txn.empty\"" src` and expect no hits. Then run `npx tsc --noEmit`, the full `npx vitest run --project unit`, and `npm run build`.
- [ ] **Step 4: Commit.** `refactor(home): no metric names decide links`.

### Task 9: §7.11 ruling recorded (controller)

Team-lead ruled option (c) on 2026-12-13, and the spec §7.11 amendment follows. A store-limited viewer with no store picked keeps today's single-store read: `options[0]`, else the first of their own stores. The page says which store it shows (Task 7). DAAB cannot read several stores in one call today. `GetEvidence` (`ennam.kg.go/internal/intel/engine/query.go`) rejects a dim restricted by `dims_filter` unless `dims` names it. The evidence SQL binds a scalar `:dim_location_id`. Some evidence (for example `retail.net_sales`) has no `location_id` column, so binding `NULL` would leak other stores' rows (A2).
- [ ] **Step 1:** Write the Serena backlog item `backlog/go-evidence-multi-store-scope`. It holds the constraint above and the follow-up option (a): DAAB scopes the entity CTEs by the location list in `bindEntities`. That function is shared with the runner, so the blast radius is high and option (a) needs its own spec.

### Task 10: Release check and E2E (controller)

- [ ] **Step 1: Rebuild and restart the stack.** `docker compose up -d --build kg-server kg-bridge` (memory `kg-bridge-image-needs-rebuild`). Then rebuild the LAAM image, or run `npm run build && npm run start`.
- [ ] **Step 2: Re-run the Task 0 script.** Every option is `OK`, `NO_EVIDENCE` or `NO_DATA`. The raw `listMetrics` now shows `evidence`/`has_data` for both projects.
- [ ] **Step 3: E2E in Chrome DevTools.** If you hit a login, ask the user to log in (memory `browser-e2e-ask-user-to-login`).
  - NRF POSLog: click one Sales trend day, one Refunds bar and one Category group. Check the page title, rows and receipt drawer.
  - T-log: click Sales trend, Refunds, Category, Basket and Gross margin. In Settings, pick `rx_revenue` for Sales trend, then click a day. Check that the Rx options are greyed with "no data in this project" on T-log, and that nothing is greyed by mistake on POSLog.
  - A store-limited member: no other store is visible, and editing the `store` URL does not widen the view.
- [ ] **Step 4: Run the whole-branch Opus review**, then write the Serena checkpoint `checkpoint/claude-2026-12-13-widget-drill`. Deploy only on the owner's go (memory `deploy-batch-monday-2026-12-14`).
