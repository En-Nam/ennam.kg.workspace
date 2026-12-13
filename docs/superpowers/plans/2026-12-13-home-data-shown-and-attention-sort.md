# Home Data Shown + Needs Attention Sort/Filter — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Plan version:** v2.1, after Opus plan reviews 1–2 (`.superpowers/sdd/2026-12-13-home-data-shown-plan-review.md`).

**Goal:** Home widgets show pack-declared, user/org-selectable metrics (layered pack → org → user per project), and Needs attention gains an event count plus sort/filter — without changing anything for retail projects that set nothing.

**Architecture:** Packs gain `laam/dashboard.yaml` and `laam/events.yaml`, loaded and merged by the LAAM pack loader. A LAAM-owned slot contract, a pure resolver and one shared project-layout module turn pack + org row + user row + live catalog into per-widget metric choices for Home and Settings. A new `home_layout` table stores sparse overrides. The rule pipeline stamps `eventCount`/`eventWindowDays`. A shared sort/filter control serves Home and All findings.

**Tech Stack:** Next.js 16, React 19, Drizzle/Postgres 15 (drizzle-orm 0.45.2, drizzle-kit 0.31.10), zod, Vitest (`--project unit|integration`, never bare); packs repo (YAML + SQL headers); Go test pins only.

**Spec:** `docs/superpowers/specs/2026-12-13-home-data-shown-and-attention-sort-design.md` (v3.1). LAAM paths relative to `LAAM/`.

## Global Constraints
- Retail projects that set nothing: identical widget queries (incl. the ranking sending exactly `PER_STORE_METRICS` so it shares the KPI call) and identical vi/en/zh text — characterised by T5 step 0 before any change.
- `widgets.server.tsx` must not import `METRIC`; `METRIC` remains only for the KPI row and `FALLBACK_CATALOG`.
- Slot contract = spec §3.3 (labor hours unit `hours`); events table = spec §3.2 incl. deliberately absent metrics.
- `isDefault` ⇔ resolved metric === `FALLBACK_CATALOG[widget][slot].default` (today's retail metric). Base `on` = `WIDGETS[i].defaultOn`; base order = `WIDGETS` order; `order` arrays are replaced, never concatenated.
- Layers pack → org P → user P; sparse overrides; atomic deep merge; first write race-safe (`INSERT … ON CONFLICT DO NOTHING` → `SELECT … FOR UPDATE` → `UPDATE`).
- `home_layout` unique `(orgId, scope, userId, projectId, kind, audience)` NULLS NOT DISTINCT; `audience` always null; `updatedBy` FK users `on delete set null`.
- Runtime fit check: cached `catalogFor()` under a 1.5 s `Promise.race`, skipped on failure/timeout; Settings writes rejected without a catalog.
- `eventCount`: integer, `Number.isFinite`, ≥ 0, `Math.round`; written explicitly (null when undeclared) on every upsert; hidden only in partial scope; never in `PARTIAL_SAFE_KEYS`.
- Sort fields read only `scoped` values (impact null under partial AND under `comparisonHidden`; events null under partial).
- Only the attention sort is persisted; filters are URL-only; saved/URL values re-validated on read.
- Viewers: no By-employee link; no employee ids ever on the client (`byEmployee: boolean` computed server-side).
- New UI strings vi/en/zh in `src/i18n/dictionaries/{intel,settings}.ts`; pack nouns/glossary en+vi (glossary keys without pack prefix).
- Git: own paths only; never stash/checkout/reset/push; only the controller runs `db:migrate` and integration tests. Before generating migrations, confirm `drizzle/` has no uncommitted files from other agents.
- `npm run build` before reporting any task that touches client components.

## Review Focus
1. Retail project with no layout rows → today's Home exactly (T5 step-0 characterisation stays green).
2. A member who changed one slot still receives a later org change to another widget's `on` (T3, T6).
3. A wrong-unit option from a third/custom pack is not offered and not rendered (T3).
4. Partial-scope and `comparisonHidden` viewers: no hidden impact/events reach the client or influence sort order (T7, T8).
5. A filter hiding critical findings always shows "N hidden (X urgent) · Clear" (T8).

---

### Task 1: Pack schema + loader (dashboard.yaml, events.yaml)

**Files:** `src/lib/intel/pack/schema.ts`, `src/lib/intel/pack/loader.ts`; tests `pack/schema.test.ts`, `pack/loader.test.ts`; update every test fixture with a `LoadedPack` literal (`grep -rln "heatmap: {" src test`).

**Produces:** `dashboardFileSchema`, `eventsFileSchema` (strict; noun `{ en: { one?, other }, vi: { other } }`; `from: value|numerator|sample_size`); `LoadedPack.dashboard: Record<string, Record<string, { default: string | null; options: string[] }>>`, `LoadedPack.events: Record<string, EventsEntry>` (required, `{}` when no files). Merge across `extends`: per slot ordered union, last declared default wins, default ∉ options → `PackError`; events child wins.

- [ ] Step 1: failing tests — schema accept/reject; parent+child merge (union order, child default wins, child cannot remove options); default∉options error; missing files → `{}`; a pack dir containing an unknown `laam/other.yaml` still loads (older-LAAM compatibility).
- [ ] Steps 2–4: implement, update fixtures, `npx vitest run --project unit src/lib/intel` PASS, tsc.
- [ ] Step 5: commit `feat(intel): pack dashboard and events catalogs`.

### Task 2: Pack content (retail + pharmacy) and release pins

**Files:** packs: `retail/laam/dashboard.yaml`, `retail/laam/events.yaml`, `pharmacy/laam/dashboard.yaml`, `pharmacy/laam/events.yaml`, `retail/laam/glossary.yaml` (+ transactions, avg_ticket, refund_count, post_void_count, labor_hours), `pharmacy/laam/glossary.yaml` (+ rx_net_sales_total, rx_sc_txn_count), both `pack.yaml` (minor bump), crosswalk `canonical:` pins in `retail/daab/crosswalks/{mockpos-demo-1,nrf-poslog-6.0,poslog-6.0,salesforce-pos-poslog}.yaml` and `pharmacy/daab/crosswalks/poslog-6.0-rx.yaml`, `CHANGELOG.md`, `PACK-PUBLISHING-GUIDE.md` (checklist: dashboard default ∈ options; content tests green). Go: `internal/intel/crosswalk_test.go` (`retail@`/`pharmacy@` pins) and `pack_070_test.go` (bare version strings). LAAM: `src/lib/intel/pack/packs-content.test.ts` (extend the existing SQL header reader at ~l.78 to parse unit/aggregation/dims).

**Consumes:** T1; T3 `SLOT_SPECS`, `fitsSlot`.

- Retail defaults = today's per-slot metrics (sales_trend net_sales; gross_margin_trend gross_margin_pct; actual_vs_forecast net_sales; store_ranking net_sales / gross_margin_pct; refund_void refund_count / void_rate; basket transactions / avg_ticket; category_sales net_sales; labor net_sales / labor_hours / labor_cost_pct).
- Fit traps the content test must enforce: `retail.post_void_count` (currency) does not fit `refund_void.a`; `pharmacy.rx_revenue` / `rx_margin` (no `category` dim) do not fit `category_sales`; `rx_sc_txn_count` fits `basket.a` and `sales_trend` only.
- Events per spec §3.2 exact `from` values.

- [ ] Step 1: failing content tests — fit per `SLOT_SPECS` against SQL headers (+ forecast membership); en+vi glossary for every option/events metric; events table pinned incl. absent metrics; retail defaults equal today's.
- [ ] Steps 2–4: YAML + glossary + bumps + pins; LAAM content tests PASS; `go test ./internal/intel/ -run 'Crosswalk|Pack'` (controller supplies DSNs if DB tests run) PASS.
- [ ] Step 5: commit per repo.

### Task 3: Slot contract, resolver and shared project-layout module

**Files:** create `src/lib/intel/home/dashboard/slots.ts`, `resolve.ts`, `layout-schema.ts`, `layout-for-project.ts` (+ tests).

**Produces:**
- `SLOT_SPECS` (spec §3.3), `FALLBACK_CATALOG` (from `METRIC`), `fitsSlot(spec, item: MetricCatalogItem, forecastKeys)`.
- `dashboardLayoutSchema` (zod) for stored layouts; invalid stored layout → ignored with `console.warn`.
- `resolveDashboard({ pack, forecastKeys, catalog, org, user, sections }): ResolvedDashboard` — `{ order: WidgetId[]; widgets: Record<WidgetId, { on; allowed; slots: Record<string, { metric: string | null; isDefault: boolean; options: { key; enabled }[] }> }> }`; rules per Global Constraints (per-slot pack→fallback, fit filter when catalog non-null, value = last of [default, org, user] in filtered options, zero-fit → fallback slot if it fits else null, persona gating last).
- `layout-for-project.ts`: `dashboardPackFor(ctx, provider): Promise<Pick<LoadedPack, "dashboard" | "forecasts" | "glossary" | "roles"> | null>` — latest run's pack via `packForSummary(runRef.summary)` (run-pinned), else `loadPacksStable(packsDir(), (await provider.listMetrics()).packs.map(p => p.key))`, else null (do NOT reuse `admin/installed-rules.ts`, which loads the active version); `resolvedLayoutFor({ ctx, provider, mode: "user" | "org" }): Promise<{ resolved: ResolvedDashboard; catalogOk: boolean; glossary }>` — reads org/user rows (T4 `readLayout`; org mode skips the user row), `catalogFor` under 1.5 s race (null → `catalogOk=false`), `forecastKeys` = pack forecasts with `location_id` in dims, `sections = runRef ? personaConfig(pack.roles, ctx.persona).sections : []` (no run → `[]`, so the forecast widget stays hidden as today).

- [ ] Step 1: failing tests — no layers → today's defaults; org then user per field; sparse case (user slot + later org `on`); stale metric fallback; wrong-unit option dropped; catalog null → no filtering; zero-fit; order replace rule; persona gating; `isDefault`; pinned older pack (no dashboard) → fallback per slot; catalog timeout → `catalogOk=false`, Home options intact; no run → `sections=[]` hides `actual_vs_forecast`.
- [ ] Steps 2–5: implement (T4's `readLayout` may be stubbed via injected deps in unit tests), PASS, commit `feat(home): slot contract, layered resolver and project layout`.

### Task 4: Schema, migrations and layout repo

**Files:** `src/db/schema.ts`; migration A via `npm run db:generate` (DDL only: `home_layout`, `finding.eventCount`, `finding.eventWindowDays`); migration B via `npx drizzle-kit generate --custom --name home_layout_backfill` (data SQL only; precedent `0016`); `src/lib/intel/home/layout-repo.ts` + `layout-repo.int.test.ts`; `src/db/home-layout-backfill.int.test.ts` (pattern: `src/db/m2-migration.int.test.ts`). **Do not touch `prefs.ts`** (its callers change in T5/T6).

**Produces:**
- Table per spec §3.4 (FKs cascade; `updatedBy` FK `on delete set null`; check `home_layout_scope_user_chk`; unique NULLS NOT DISTINCT incl. `audience`).
- Backfill SQL: `gen_random_uuid()::text` ids; for each user with non-null `homeWidgets`, one row (`scope='user'`, `kind='dashboard'`) per `user_scope` business project whose `business_project.orgId = user.orgId`; layout `{order, widgets:{id:{on}}}` with the 9 `WIDGETS` ids inlined, first occurrence via `jsonb_array_elements … WITH ORDINALITY` + `DISTINCT ON (id) … ORDER BY id, ordinality`, entries with non-boolean `on` dropped; `updatedBy` = the user, `updatedAt = now()`; `ON CONFLICT DO NOTHING`; `--> statement-breakpoint` between statements. `npm run db:generate` must report no changes afterwards.
- `readLayout`, `patchLayout` (deep merge, race-safe, arrays replaced), `deleteLayout`.

- [ ] Step 1: failing int tests — uniqueness with null userId/audience; check constraint; cascades; backfill (other-org project excluded, junk and duplicate ids handled, first occurrence wins, idempotent re-run); deep merge of nested slots; arrays replaced; concurrent first patches (Promise.all) both land.
- [ ] Steps 2–5: implement; controller runs `db:migrate` + int; commit `feat(home): home_layout table, finding event columns, backfill and repo`.

### Task 5: Widgets on resolved slots + Home loading

**Files:** step 0 characterisation test (new, e.g. `src/components/intel/home/dashboard/characterise.test.tsx`); `widgets.server.tsx`, `src/lib/intel/home/dashboard/{source.ts,metrics.ts,build.ts}`, `src/components/intel/home/dashboard/{DashboardArea.tsx,dto.ts}`, `src/lib/intel/home/load.ts` (remove `readHomeWidgets`), `src/i18n/dictionaries/intel.ts`.

**Consumes:** T3 `resolvedLayoutFor`. **Produces:** `DashboardSource` carries the resolved dashboard (order/on/allowed/slots) and the pack glossary instead of `widgets: WidgetPref[]`; widgets read slot metrics; behaviour by `unit`; ranking tabs/legends/titles/aria = today's keys when `isDefault`, else `intel.dash.metricName.<name>` when that key exists (8 today), else `metricLabel(key, glossary, locale)`; forecast history keyed by the slot metric; refund drill only when `refund_void.a === TXN_METRIC`; `metric: null` → unavailable.

- [ ] Step 0 (before any change): through the real `createDashboardSource` with a fake provider, record the de-duplicated `provider.getMetrics` calls (metricKeys, window, grain, groupBy, dimsFilter) for all widgets **and** `KpiRowServer`, record `cachedForecastHistory` calls via `vi.mock`, and the rendered titles/aria/legends in vi/en/zh, for a retail project with no rows; commit green (`test(home): characterise dashboard queries and text`). Only the expected snapshot must stay byte-identical; the test setup may change when `DashboardSource` changes.
- [ ] Step 1: failing tests — pharmacy option renders with label + unit format; percent in margin slot uses points; non-default slot text; drill only for TXN_METRIC; catalog timeout → options intact; no `METRIC` import in `widgets.server.tsx`; default slots still share `PER_STORE_METRICS`.
- [ ] Steps 2–5: implement; step-0 expected snapshot byte-identical and green; build; commit `feat(home): widgets render pack-declared slot metrics`.

### Task 6: Settings → Home Dashboard

**Files:** `src/app/(app)/settings/home-dashboard/{page.tsx,actions.ts}`, `src/components/settings/HomeDashboardSettings.tsx`, `src/i18n/dictionaries/settings.ts`, tests; remove `saveHomeWidgetsAction`/`resetHomeWidgetsAction`. Neither T5 nor T6 deletes `prefs.ts`; the **controller** deletes `src/lib/intel/home/dashboard/prefs.ts` + `prefs.int.test.ts` after W3.

**Consumes:** T3 `resolvedLayoutFor` with a provider from `providerForProject(ctx.bp, ctx.scope, { path: "settings", actingUserId })` over `scopesOf(userId)` (if it throws → `catalogOk=false`); T4 repo. **Produces:** project picker; mode switch "My layout | Organization default" (`ctx.role ∈ {owner, admin}`); per widget on/off, order, per-slot select (label + unit; disabled "no data in this project"; "availability unknown" when `catalogOk=false`); actions `saveLayoutPatch({ projectId, mode, patch })` and `resetLayout({ projectId, mode })`, patch validated by a strict zod schema (widget id enum, slot names from `SLOT_SPECS`, metric ∈ filtered options, `order` ⊆ known ids), `isOrgActive`, project ∈ caller's org and scope, rejected when `catalogOk=false`; the form submits only changed fields.

- [ ] Step 1: failing tests — member cannot use org mode; org mode resolves pack→org and writes only the org row; my-layout writes only the user row; patch only changed fields; reset deletes the right row; invalid project/slot/order rejected; no catalog → save rejected; i18n keys vi/en/zh.
- [ ] Steps 2–5: implement, PASS, build, commit `feat(settings): data shown per widget with org default mode`.

### Task 7: Affected-event count on findings

**Files:** `src/lib/intel/pipeline.ts` (explicit write of both columns), `src/lib/intel/exceptions/case-from-report.ts` (review-origin), `src/lib/intel/visibility.ts` (`FindingFigures.events: { count: number; windowDays: number } | null`), `src/lib/intel/home/derive.ts` (`CardFinding` gains `eventCount`, `eventWindowDays`, `lastSeenAt`), `src/lib/intel/findings-list.ts` (`ListFinding`), display in `src/components/intel/home/NeedsAttention.tsx`, finding detail under `src/app/(app)/home/findings/[id]` and `src/lib/intel/home/load.ts` (detail), `src/lib/intel/events-format.ts` (new), `src/i18n/dictionaries/intel.ts`.

**Consumes:** T1 `LoadedPack.events`; T4 columns. **Produces:** `eventCountOf(cand, entry): { count: number | null; windowDays: number | null }`; `formatEvents(count, windowDays, noun | null, locale)` ("12 refunds in 30 days"; null noun or zh → generic "N events in D days"; null count → "—").

- [ ] Step 1: failing tests — refund_rate→sampleSize, void_rate→numerator, refund_count→value, post_void_count→sampleSize; absent → null; non-finite/negative → null; rounding; MTD window days; upsert writes null explicitly (a previously counted finding re-detected on an undeclared metric becomes null); review-origin count = rows, kept on dedupe reuse; partial hides, `comparisonHidden` keeps; not in `PARTIAL_SAFE_KEYS`; formatter plural/zh/null noun.
- [ ] Steps 2–5: implement, PASS, commit `feat(intel): affected-event count on findings`.

### Task 8: Needs attention sort/filter (Home + All findings)

**Files:** create `src/lib/intel/home/attention-sort.ts`, `src/components/intel/home/AttentionControls.tsx` (client), `src/app/(app)/home/actions.ts` (saved-sort server action) + tests; modify `src/lib/intel/home/derive.ts` (`AttentionCard` gains scoped sort fields `impactValue: number | null`, `events: number | null`, `lastSeenAt`, `storeLabel` = `humanise(first scoped location)`, `rank` = index in `primary` followed by `more`, `byEmployee: boolean`), `src/components/intel/home/NeedsAttention.tsx`, `src/app/(app)/home/page.tsx` (`searchParams` gains `sort`, `sev`), `src/lib/intel/home/load.ts` (store filter applies to attention; saved sort read; greeting count says filtered; latest-run note), `src/lib/intel/findings-list.ts` + `findings-list-load.ts` (`loadFindingsList` sort/sev options; `pageOfFindings` sorts/filters before paging and returns totals before/after filter; `findingsListHref` carries `sort`/`sev`), `src/app/(app)/home/findings/page.tsx` (`Query` gains `sort`, `sev`), `src/lib/intel/home/dashboard/range.ts` (`homeHref` carries `sort`, `sev`), `src/i18n/dictionaries/intel.ts`.

**Consumes:** T4 repo (kind `attention`, `{ sort }`), T7 fields. **Produces:** `SORT_KEYS`; `parseAttentionParams(sp, viewerOptions)`; `sortAttention(cards, key, surface)` (impact from `scoped.figures` currency only; nulls last; ties → surface default: Home `rank`, All findings severity → lastSeenAt → id). Sorting happens on the server from the URL/saved sort (NeedsAttention stays a server component); `AttentionControls` only changes the URL and calls the save action on explicit change. Home: default + no filter → brief unchanged; else primary ∪ more as one list, first 5 + "more"; `recommendedActions(cards)` and the scenario digest keep using the **unfiltered** brief. Hidden chip "N hidden by filters (X urgent) · Clear" (urgent = critical) on Home and All findings. "View by employee" link via `exceptionsHref({ view: "employees", stores, project })` only when `byEmployee && role !== "viewer"`; `approver_id`-only dims → false.

- [ ] Step 1: failing tests — each key, nulls last, ties per surface; impact under `comparisonHidden` and partial = null; Home default unchanged; re-sorted 5 + more; actions/scenarios unaffected by filters; hidden chip counts critical; shared store param; URL/saved validation (viewer, shrunk stores); saved only on explicit change; no employee ids/raw hidden figures in client props; link absent for viewers and approver-only; `homeHref`/`findingsListHref` keep sort/sev; greeting filtered wording.
- [ ] Steps 2–5: implement, PASS, build, commit `feat(home): sort and filter for needs attention`.

## Waves
- W1: T1 ∥ T4
- W2: T3 → T2 ∥ T7 (T2 needs T3's `SLOT_SPECS`; T7 shares no files with T2/T3)
- W3: T5 ∥ T6 (both consume T3's `resolvedLayoutFor`); then the controller deletes `prefs.ts` + `prefs.int.test.ts`
- W4: T8 (after T5 on `load.ts`, T7 on `derive.ts`/`NeedsAttention.tsx`)
- Then: full unit + integration (controller), build, Opus whole-branch review, E2E (Chrome, local NRF POSLog + pharmacy; note All findings lists rule-origin findings only, review-origin counts show on the finding page), release notes incl. the three owner notes (migrated users keep their order/on; dashboard store filter now filters attention; an owner/admin edits a project's org default only where they hold a `user_scope`) and a backlog item to drop `users.homeWidgets`.
