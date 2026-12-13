# Home "Data shown" + Needs attention sort/filter (card #9 P1 #5 + #6) — design

Status: v2.1, 2026-12-13, after Opus reviews 1–2 (`.superpowers/sdd/2026-12-13-home-data-shown-spec-review.md`).
Owner approved layered dashboard defaults (1b) and an affected-event count on findings (2b) after a best-practice
review (Grafana/Datadog/Tableau/Looker/Metabase/Power BI layering; dbt/Cube metric catalogs; Appriss/Agilence LP
triage; PagerDuty impact+urgency). Paths relative to the workspace root.

## 1. Intent

Meeting with Matt (2026-12-09): users must **choose what the dashboard shows** and **filter/sort** what needs
attention — prioritise by money, count, cashier. Card #9 §1: a "Data shown" selector per eligible widget, saved per
user/workspace, choices from connected authorized data, unavailable shown explicitly, never as zero.

Discovery: Home widgets are hard-wired to `retail.*` keys in `LAAM/src/lib/intel/home/dashboard/metrics.ts`.
Pharmacy `extends: [retail]`, so pharmacy projects do render retail metrics, but **pharmacy-specific metrics can
never be chosen** and any future non-retail pack would get no Home. The heatmap already does it right (pack-declared
list in `retail/laam/heatmap.yaml`, merged across `extends`). LAAM must stay industry-agnostic.

### Goals
- G1 Pack-declared **dashboard catalog** (`laam/dashboard.yaml`) and **event sources** (`laam/events.yaml`); widget
  code references slots, never `retail.*` keys (the KPI row keeps its constants this iteration, see §3.3).
- G2 **Data shown** per widget slot in Settings → Home Dashboard with layered defaults pack → org (owner/admin) →
  user, "Reset to default", per business project.
- G3 Widgets render the chosen metric with label/format from the catalog; no data → existing "unavailable", never 0.
- G4 **Affected-event count** on findings, pack-declared source and noun, shown with its window
  ("12 refunds in 30 days"); "—" when undeclared.
- G5 **Sort and filter** for Needs attention (Home + All findings): Default | Impact | Events | Newest | Store;
  filters severity, store, cashier. Persisted per user per project; URL params override.
- G6 Cashier entry point: link to the POS exceptions "By employee" view (P0 #4); no new rollup.

### Non-goals
- Role/audience layer, admin-locked KPIs, shared saved views (storage leaves room: `kind`, `scope`).
- A "risk score"; new metric SQL; DAAB/Go code changes; new widgets; heatmap changes; pack-declared KPI row.

### Anti-goals
- A default order or layout that hides urgent findings. Showing 0 for unknown values. Any change for existing
  retail projects that set nothing. Leaking hidden figures, out-of-grant stores or employee data to viewers.

## 2. Approaches considered
- Scope: (1a) per user + project only; (**1b chosen**) pack → org → user layers; role layer later.
- Metric choices: hard-coded per industry (rejected, today's problem); inferred from DAAB catalog (rejected, guessing);
  (**chosen**) pack-declared next to heatmap.yaml.
- Event count: drop it (rejected); derive from units/aggregation in LAAM (rejected: `numerator` is money for
  refund_rate, margins, discount, labor cost, avg_unit_cost, rx_margin; post_void_count's count is `sample_size`);
  (**chosen**) pack declares per metric which aggregate is the event count and its noun.

## 3. Design

### 3.1 Which pack
One resolver, used by Home **and** Settings so the options match what Home renders: the latest analysis run's pack
(`packForSummary(runRef.summary)`), else `loadPacksStable(listMetrics().packs)`, else the built-in fallback catalog
(today's retail metrics). Settings shows a project picker when the user has more than one business project and
resolves per picked project.

### 3.2 Pack files
`laam/dashboard.yaml` — for each widget slot, ordered `options` and a `default`:
```yaml
dashboard:
  sales_trend:        { primary: { default: retail.net_sales, options: [retail.net_sales, retail.transactions] } }
  gross_margin_trend: { primary: { default: retail.gross_margin_pct, options: [retail.gross_margin_pct, retail.discount_rate] } }
  actual_vs_forecast: { primary: { default: retail.net_sales, options: [retail.net_sales] } }
  store_ranking:      { primary: { default: retail.net_sales, options: [...] }, secondary: { default: retail.gross_margin_pct, options: [...] } }
  refund_void:        { a: { default: retail.refund_count, options: [...] }, b: { default: retail.void_rate, options: [...] } }
  basket:             { a: { default: retail.transactions, options: [...] }, b: { default: retail.avg_ticket, options: [...] } }
  category_sales:     { primary: { default: retail.net_sales, options: [...] } }
  labor_productivity: { sales: {...}, hours: {...}, cost: {...} }
```
`laam/events.yaml` — per metric, which aggregate is the event count and its noun:
```yaml
events:
  retail.refund_rate:      { from: sample_size, noun: { en: [refund, refunds], vi: hoàn tiền } }
  retail.refund_count:     { from: value,       noun: { en: [refund, refunds], vi: hoàn tiền } }
  retail.post_void_count:  { from: sample_size, noun: { en: [post-void, post-voids], vi: hủy sau thanh toán } }
  retail.void_rate:        { from: numerator,   noun: { en: [void, voids], vi: hủy } }
  # … no_receipt_refund_pct, no_sale_rate, cash_shortage_count, manual_override_count,
  # reprint_before_refund_count; pharmacy.claim_rejection_rate. Money ratios (margins, discount_rate,
  # labor_cost_pct, avg_unit_cost, rx_margin_pct) are NOT declared → no count.
```
- New files (not new keys in `rules.yaml`, whose schema is strict: an older LAAM must not refuse the pack). An older
  LAAM ignores unknown laam files (loader reads named files only).
- Schemas strict zod; loaded with the other laam files; merge across `extends`: dashboard options ordered union per
  slot, last declared default wins, default ∉ options → error; events keyed by metric, child wins.
- Content tests (LAAM `packs-content.test.ts`): every option is a shipped metric fitting its slot (table in §3.3);
  every option and every events metric has en+vi glossary terms (zh falls back to en — stated); the events table
  above is pinned (money ratios absent).
- Retail declares today's metrics as defaults (no visual change); pharmacy adds options (e.g.
  `pharmacy.rx_net_sales_total`, `rx_revenue`, `rx_margin_pct`, `claim_rejection_rate`, `rx_sc_txn_count`) and its
  events. Pack minor bump with the release rules (crosswalk `canonical:` pins in all crosswalks + Go test pins; tag
  only on owner go).

### 3.3 Slots (LAAM-owned contract) and widgets
| Widget.slot | Units | Aggregation | Required dims | Other |
|---|---|---|---|---|
| sales_trend.primary | currency, count | any | location_id | change % vs prior |
| gross_margin_trend.primary | percent | ratio | location_id | change shown in points when unit=percent |
| actual_vs_forecast.primary | currency, count | additive | location_id | must be a metric in merged forecasts.yaml with location_id |
| store_ranking.primary | currency, count | additive | location_id | growth tab derives from primary |
| store_ranking.secondary | percent | ratio | location_id | optional; tab label from metric |
| refund_void.a | count | additive | location_id | bars link to transactions **only** when slot = the drillable metric (`TXN_METRIC`) |
| refund_void.b | percent | ratio | location_id | |
| basket.a | count | additive | location_id | |
| basket.b | currency | ratio | location_id | |
| category_sales.primary | currency, count | **additive** | location_id, category | share = sum |
| labor_productivity.sales/hours/cost | currency / **hours** / percent | as today | location_id | |
- Code keys behaviour on `unit` (e.g. percent → points, chart type), never on metric identity (`metric === K.margin`
  goes away). Tab/legend labels: the existing i18n metric label when one exists (`intel.dash.metricName.*`, so retail text in vi/en/zh is unchanged), else the catalog/glossary label (`metricLabel`).
- `widgets.server.tsx` must not import `METRIC` (test). `METRIC` stays only as the KPI row's constants and the input
  of the fallback catalog. The KPI row keeps its own fixed per-store query; the ranking no longer shares it when its
  slots differ (accepted: one extra provider call).
- Content test checks each option against this table (unit, aggregation, dims, forecast membership).

### 3.4 Layout storage and resolution
Table `home_layout`: `id`, `orgId` (FK, cascade), `scope` (`org` | `user`), `userId` (nullable FK users, cascade;
check `(scope='user') = (userId is not null)`), `projectId` (nullable FK business project, cascade), `kind`
(`dashboard` | `attention`), `layout` jsonb, `updatedBy`, `updatedAt`. Unique
`(orgId, scope, userId, projectId, kind)` **NULLS NOT DISTINCT** (PG15).
- Dashboard layout: `{ order?: WidgetId[], widgets?: { [id]: { on?: boolean, slots?: { [slot]: metricKey } } } }`.
- Layers in order: pack, org P, user null-project, user P. (Org defaults are per project only; no org null-project row is ever written.) For each widget, `on` and each slot
  take the **last layer that sets them and whose metric is in the merged options** (stale metric → next layer down).
  `order` comes from the last layer that stores an `order` (unknown ids dropped, missing ids appended in pack order).
  Null-project rows hold `order`/`on` only and are written only by the migration; Settings writes every change
  (order, on, slots) to the user's project-P row.
- Migration (SQL in the migration): copy `users.homeWidgets` raw into `user` rows (`projectId` null, kind
  dashboard, order + on). Stop all writes to `users.homeWidgets` in the same release; drop it later (backlog).
  Rollback: old code reads stale prefs (acceptable). **Consequence (tell owner):** migrated users have their own
  order/on, so an org default changes their order/visibility only after they press Reset.
- Settings: per widget on/off, order, and "Data shown" per slot (label + unit; options without data disabled with
  "no data in this project"; if the availability read fails, options stay enabled with "availability unknown").
  Owner/admin: "Save as organization default" / "Reset organization default". Everyone: "Reset to default" deletes
  their project-P row; when a migrated null-project row exists, a second action "Reset for all projects" deletes it too.
- Writes (server actions): user rows by the user; org rows only by owner/admin (session role) of an active org
  (`isOrgActive`); `projectId` must belong to the caller's org and scope; each slot value must be in that project's
  merged options; otherwise reject.
- Data scope: widgets always read through the viewer's scoped source (verified: `home/load.ts`, `source.ts`); an org
  layout only chooses keys; a key the viewer cannot read degrades to unavailable.

### 3.5 Affected-event count on findings
- New columns `findings.eventCount` (int, null), `eventWindowDays` (int, null). Pipeline: when a candidate
  creates/updates a finding, read the pack events entry for its metric: `value` | `numerator` | `sampleSize` of the
  candidate's own aggregate (a `grain: total` read over the rule window); undeclared → null. `eventWindowDays` =
  the rule window in days. Rolling window, re-stamped each run (not "since first seen").
- Review-origin findings (POS exceptions report, `origin='review'`): `eventCount` = number of selected rows,
  `eventWindowDays` = the case window; noun from the kind's metric. When a review finding is reused through its
  dedupeKey, the first values are kept (not refreshed).
- Display: "12 refunds in 30 days" (noun from events.yaml, localized, singular/plural); null → "—". Under partial
  scope it is hidden exactly like `estimatedImpact` (`scoped.figures`).

### 3.6 Needs attention sort and filter
- Keys: `default` (each surface keeps today's order: Home = severity → surfaced → priorityScore; All findings =
  severity → lastSeenAt → id), `impact` (desc), `events` (desc; cross-window — the window is shown on each card),
  `newest` (lastSeenAt desc), `store` (first **scoped** location's display name asc). Nulls last; ties → the
  surface's default order, then id.
- Scope safety: every sort/filter key reads only scoped values — under partial scope impact and events are null;
  store uses `scoped.locations`; cashier options only from findings visible in full mode.
- Home semantics: `default` with no filter shows the brief exactly as today (≤5 primary + more). Any other sort or a
  filter sorts/filters **primary ∪ more** as one list without the diversity cap; carried items unchanged; a note says
  Home shows the latest run, and "View all" carries the same params to All findings. Home sorts client-side (list is
  small and loaded; `AttentionCard` gains raw sort fields built from SCOPED values only — no raw impact/events under
  partial scope and no employee ids for viewers are ever sent to the client; tested); All findings sorts/filters server-side (paged).
- Filters: severity (multi), store (viewer's options), cashier (`dims.employee_id`, labels through the same idLabels
  path the exceptions view uses). **Viewers**: no cashier filter, no By-employee link; `emp` dropped server-side.
- Persistence: same table, `kind='attention'`, scope `user` only, `layout = { sort, sev[], store, emp }`. URL params
  are whitelisted (`sort` enum; `sev` ⊆ severities; `store`/`emp` ∈ the viewer's options, else ignored). Saved only
  on an explicit change in the control, never from an incoming URL.
- Cashier link: "View by employee" → `/home/exceptions?view=employees&stores=<viewer's granted stores>` (P0 #4).

### 3.7 i18n
All new UI strings vi/en/zh. Pack nouns and glossary are en/vi (zh falls back to en, as today).

## 4. Testing
- Pack: schemas, merges, content tests (slot table, glossary terms — add en/vi terms for transactions, avg_ticket,
  refund_count, post_void_count, labor_hours, rx_net_sales_total, rx_sc_txn_count, pinned events table incl. money ratios absent),
  fallback with no files; older-LAAM compatibility (unknown laam files ignored).
- Resolution: 4 layers per field (pack, org P, user null, user P), stale metric fallback, order rule, null-project rows never carry slots, reset.
- Storage: NULLS NOT DISTINCT uniqueness; FKs cascade; migration copies homeWidgets.
- Permissions: member/viewer cannot write org rows; projectId/slot validation; viewer gets no cashier data.
- Widgets: pharmacy option renders with label/format by unit; percent behaviour by unit; refund drill links only for
  TXN_METRIC; retail project unchanged (query snapshot); `widgets.server.tsx` does not import `METRIC`.
- eventCount: each pinned metric's source; money ratios null; review findings; hidden under partial scope.
- Sort/filter: each key, nulls last, tie order per surface; Home default = brief unchanged; scoped keys only;
  URL whitelist; persistence only on explicit change.
- E2E (Chrome, local NRF POSLog + pharmacy pack): slot change, org default by owner, member override + reset,
  sort by impact/events with windows shown, cashier filter → By employee, viewer sees no cashier controls.

## 5. Calls I made (for review)
- Event sources and nouns live in a new pack file; money ratios have no count.
- Events sort is cross-window but every card shows its window.
- Each surface keeps its current default order.
- Settings resolves the same pack as Home (latest run → listMetrics → fallback).
- KPI row stays fixed this iteration; ranking may cost one extra provider call when slots differ.
- One plan for everything, ordered so pack catalog + user layer + attention sort land before the org layer.
