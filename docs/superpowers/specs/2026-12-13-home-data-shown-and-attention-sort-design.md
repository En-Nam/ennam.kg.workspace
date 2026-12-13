# Home "Data shown" + Needs attention sort/filter (card #9 P1 #5 + #6) — design

Status: v3.1, 2026-12-13, after two Opus reviews (`.superpowers/sdd/2026-12-13-home-data-shown-spec-review.md`) and an
independent fresh review (`…-spec-review-fresh.md`). Owner approved layered dashboard defaults (1b) and an
affected-event count on findings (2b) after a best-practice review (Grafana/Datadog/Tableau/Looker/Metabase/Power BI
layering; dbt/Cube metric catalogs; Appriss/Agilence LP triage; PagerDuty impact+urgency). Paths relative to the
workspace root.

## 1. Intent

Meeting with Matt (2026-12-09): users must **choose what the dashboard shows** and **sort/filter** what needs
attention — prioritise by money, count, cashier. Card #9 §1: a "Data shown" selector per eligible widget, saved per
user/workspace, choices from connected authorized data, unavailable shown explicitly, never as zero.

Discovery: Home widgets are hard-wired to `retail.*` keys in `LAAM/src/lib/intel/home/dashboard/metrics.ts`.
Pharmacy `extends: [retail]`, so pharmacy projects render retail metrics, but pharmacy-specific metrics can never be
chosen and a future non-retail pack would get no Home. The heatmap already does it right (pack-declared list in
`retail/laam/heatmap.yaml`, merged across `extends`). LAAM must stay industry-agnostic.

### Goals
- G1 Pack-declared **dashboard catalog** (`laam/dashboard.yaml`) and **event sources** (`laam/events.yaml`); widget
  code references slots, never `retail.*` keys (the KPI row keeps its constants this iteration).
- G2 **Data shown** per widget slot in Settings → Home Dashboard with layered defaults pack → org (owner/admin) →
  user, per business project; rows are sparse overrides so org changes keep reaching users.
- G3 Widgets render the chosen metric with title/label/format from the metric; no data → existing "unavailable",
  never 0.
- G4 **Affected-event count** on findings, pack-declared source and noun, shown with its window
  ("12 refunds in 30 days"); "—" when undeclared or unknown.
- G5 **Sort and filter** for Needs attention (Home + All findings): sort Default | Impact | Events | Newest | Store;
  filters severity and store. The sort persists per user per project; filters live in the URL only.
- G6 Cashier entry point: "View by employee" → POS exceptions By-employee view (P0 #4: labels, peer normalisation,
  audit); no cashier filter on findings this iteration.

### Non-goals
- Role/audience layer (column reserved), admin-locked KPIs, shared saved views, a "risk score", new metric SQL,
  DAAB/Go code changes, new widgets, heatmap changes, pack-declared KPI row, a cashier filter on findings,
  child packs removing a parent's options.

### Anti-goals
- Any order or saved state that silently hides urgent findings. Showing 0 for unknown values. Any change for
  retail projects that set nothing (same queries, same text). Leaking hidden figures, out-of-grant stores or employee
  data to viewers.

## 2. Approaches considered
- Scope: (1a) per user + project only; (**1b chosen**) pack → org → user layers.
- Metric choices: hard-coded per industry (rejected); inferred from the DAAB catalog (rejected, guessing);
  (**chosen**) pack-declared next to heatmap.yaml, plus a runtime fit check.
- Event count: drop (rejected); derive from units/aggregation (rejected: `numerator` is money for refund_rate,
  margins, discount, labor cost, avg_unit_cost, rx_margin; post_void_count's count is `sample_size`);
  (**chosen**) pack-declared per metric.
- Cashier on findings: per-finding label reads + audit (rejected for now: cost, new audit surface);
  (**chosen**) link to the existing audited By-employee view.

## 3. Design

### 3.1 Which pack
One resolver for Home **and** Settings: the latest analysis run's pack (`packForSummary(runRef.summary)`, which is
run-pinned), else `loadPacksStable(listMetrics().packs)`, else none. The **merged dashboard catalog is resolved per
slot**: a slot the loaded pack(s) do not declare (e.g. a run pinned to a pack version before this release) uses the
built-in fallback catalog for that slot (today's retail metrics). A pinned older pack therefore renders exactly
today's Home. Settings shows a project picker when the user has more than one business project.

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
`laam/events.yaml` — per metric, which aggregate is the event count, and its noun:
```yaml
events:
  retail.refund_rate:                 { from: sample_size, noun: { en: { one: refund, other: refunds }, vi: { other: hoàn tiền } } }
  retail.refund_count:                { from: value,       noun: … refunds }
  retail.post_void_count:             { from: sample_size, noun: … post-voids }
  retail.void_rate:                   { from: numerator,   noun: … voids }
  retail.no_receipt_refund_pct:       { from: numerator,   noun: … refunds without receipt }
  retail.no_sale_rate:                { from: numerator,   noun: … no-sales }
  retail.cash_shortage_count:         { from: value,       noun: … cash shortages }
  retail.manual_override_count:       { from: value,       noun: … overrides }
  retail.reprint_before_refund_count: { from: value,       noun: … reprints }
  retail.duplicate_refund_groups:     { from: value,       noun: … duplicate refund groups }
  pharmacy.claim_rejection_rate:      { from: numerator,   noun: … rejected claims }
  # Deliberately absent (no event count): gross_margin_pct, discount_rate, labor_cost_pct, avg_unit_cost,
  # rx_margin_pct (money ratios), stockout_sku_count (SKUs), overtime_hours (hours), inventory_variance_value (money).
```
- New files, not new keys in `rules.yaml` (strict schema; an older LAAM must not refuse the pack). The loader reads
  named files only, so an older LAAM ignores them.
- Schemas strict zod; noun `{ en: { one?, other }, vi: { other } }` rendered with `Intl.PluralRules`; zh UI uses a
  generic "N events in D days" wording. Merge across `extends`: dashboard options ordered union per slot (a child can
  add options, not remove them — stated limitation), last declared default wins, default ∉ options → pack load
  error (heatmap precedent; this also fails analysis runs, so shipped packs are gated by content tests — add to the
  pack publishing checklist); events keyed by metric, child wins.
- Content tests (LAAM `packs-content.test.ts`): every option fits its slot (§3.3 table against metric SQL headers);
  every option and events metric has en+vi glossary terms (add: transactions, avg_ticket, refund_count,
  post_void_count, labor_hours, rx_net_sales_total, rx_sc_txn_count); the events table above is pinned, including
  the deliberately absent metrics.
- Retail declares today's metrics as defaults; pharmacy adds options (e.g. `pharmacy.rx_net_sales_total`,
  `rx_revenue`, `rx_margin_pct`, `claim_rejection_rate`, `rx_sc_txn_count`) and its events. Pack minor bump with the
  release rules (crosswalk `canonical:` pins in all crosswalks + Go test pins; tag only on owner go).

### 3.3 Slots (LAAM-owned contract) and widgets
| Widget.slot | Units | Aggregation | Required dims | Other |
|---|---|---|---|---|
| sales_trend.primary | currency, count | any | location_id | change % vs prior |
| gross_margin_trend.primary | percent | ratio | location_id | change in points when unit=percent |
| actual_vs_forecast.primary | currency, count | additive | location_id | metric in merged forecasts.yaml with location_id |
| store_ranking.primary | currency, count | additive | location_id | growth tab derives from primary |
| store_ranking.secondary | percent | ratio | location_id | optional |
| refund_void.a | count | additive | location_id | bars link to transactions only when slot = `TXN_METRIC` |
| refund_void.b | percent | ratio | location_id | |
| basket.a | count | additive | location_id | |
| basket.b | currency | ratio | location_id | |
| category_sales.primary | currency, count | additive | location_id, category | share = sum |
| labor_productivity.sales / hours / cost | currency / hours / percent | as today | location_id | |
- **Runtime fit check**: at resolution every slot's options are filtered against the project's live catalog
  (`catalogFor()`: unit, aggregation, dims, forecast membership). A non-fitting option is dropped with a
  `console.warn`; writes validate against the filtered list. This protects against packs not in this repo.
  Placement and failure: the check runs inside layout resolution in `loadHome` using the cached catalog
  (`catalogFor()`, 5-min cache) with a 1.5 s time box; on failure or timeout it is **skipped** and the pack options
  are trusted (shipped packs are gated by content tests) — Home never empties slots because of a failed catalog read.
  Settings writes are rejected ("try again") when no catalog is available. A slot left with zero fitting options
  falls back to the built-in fallback slot when that fits, else the widget shows the existing "unavailable" state.
- Availability: an option the catalog lists as disabled (`enabled=false` / `disabledReason`) is shown disabled
  ("no data in this project"); no data probes. If the catalog read fails, options stay enabled with
  "availability unknown".
- Code keys behaviour on `unit` (percent → points, chart type), never on metric identity. **Title, aria-label,
  legends and tab labels**: when a slot holds its default metric, today's i18n text (`intel.dash.widget.*`,
  `intel.dash.chart.*`, `intel.dash.rank.*`) — retail text in vi/en/zh unchanged; otherwise the metric label
  (existing `intel.dash.metricName.*` when present, else catalog/glossary label), e.g. "Discount rate trend".
- `widgets.server.tsx` must not import `METRIC` (test). `METRIC` stays only for the KPI row and the fallback catalog.
  The KPI row keeps its own per-store query; the ranking no longer shares it when its slots differ (one extra call).
- Persona gating (`widgetAllowed(def, sections)`) still applies after resolution: no layer can turn on
  `actual_vs_forecast` for a persona without `predictions`.

### 3.4 Layout storage and resolution
Table `home_layout`: `id`, `orgId` (FK, cascade), `scope` (`org` | `user`), `userId` (nullable FK users, cascade;
check `(scope='user') = (userId is not null)`), `projectId` (NOT NULL, FK business project, cascade), `kind`
(`dashboard` | `attention`), `audience` (text, nullable, reserved for a future role layer; always null now),
`layout` jsonb, `updatedBy`, `updatedAt`. Unique `(orgId, scope, userId, projectId, kind, audience)`
NULLS NOT DISTINCT (userId and audience are nullable).
- Dashboard layout (sparse): `{ order?: WidgetId[], widgets?: { [id]: { on?: boolean, slots?: { [slot]: metricKey } } } }`.
- **Sparse overrides**: a write stores only the fields the caller changed in that action, merged into the existing
  row; `order` is stored only when the caller reorders. The form submits changes, not its resolved state.
- Layers: pack → org P → user P. For each widget, `on` and each slot take the last layer that sets them and whose
  metric passes the runtime fit check (else the next layer down). `order` comes from the last layer that stores one
  (unknown ids dropped, missing ids appended in pack order). Persona gating applies last.
- Migration (SQL in the migration): for each user with a non-null `users.homeWidgets`, write one `user` row per
  business project the user currently has a scope for (`user_scope` rows joined to `business_project` with
  `business_project.orgId = users.orgId`; `ON CONFLICT DO NOTHING`), with `order` = the ids in stored order (first occurrence
  wins, invalid entries dropped — `mergePrefs` semantics) and `widgets[id].on` from the stored entries; `orgId` from
  `users.orgId`. New projects start from org/pack. Stop all writes to `users.homeWidgets` in the same release; drop
  it later (backlog). Rolling deploy: an old instance may still write `homeWidgets` briefly — accepted (it is no
  longer read). **Consequence (tell owner):** migrated users carry their own order/on, so an org default changes their
  order/visibility only after they press Reset.
- Settings: per widget on/off, order, "Data shown" per slot. Owner/admin get a mode switch **"My layout |
  Organization default"**: org mode shows the layout resolved from pack → org only and writes only the org row
  (sparse); "Reset organization default" deletes it. My-layout mode resolves pack → org → user and writes only the
  caller's user row. Everyone: "Reset to default" (deletes their row for that project).
- Sparse writes are an atomic **deep** merge (read-modify-write in one transaction with the row locked, or a
  recursive jsonb merge); `jsonb ||` alone is shallow and not enough. The first write must not race on the
  unique key: `INSERT … ON CONFLICT DO NOTHING`, then `SELECT … FOR UPDATE`, then `UPDATE` (or one upsert whose
  `DO UPDATE` does the recursive merge).
- Writes (server actions): user rows by the user; org rows only by owner/admin (session role) of an active org
  (`isOrgActive`); `projectId` must belong to the caller's org and scope; slot values must be in that project's
  filtered options; else reject.
- Data scope: widgets always read through the viewer's scoped source (`home/load.ts`, `source.ts`); a layout only
  chooses keys; a key the viewer cannot read degrades to unavailable.

### 3.5 Affected-event count on findings
- New nullable columns `findings.eventCount` (int) and `eventWindowDays` (int, set only when `eventCount` is set).
- Pipeline: when a candidate creates/updates a finding, read the pack events entry for its metric and take
  `value` | `numerator` | `sampleSize` from the candidate aggregate the engine already read (no extra provider
  call); `eventWindowDays = daysBetween(cand.window.from, cand.window.to)` (correct for month-to-date target rules).
  Undeclared metric or an older pinned pack without events.yaml → null. Findings detected before this release stay
  null until re-detected; never-re-seen findings keep null (shown "—", sorted last).
- Review-origin findings (POS exceptions report): `eventCount` = selected rows, `eventWindowDays` = the case window,
  noun from the kind's metric; first values kept when the finding is reused via its dedupeKey.
- Display: "12 refunds in 30 days" (pack noun, plural rules); null → "—". Visibility: hidden only in **partial**
  scope (`figures === null`); `events` is added to `FindingFigures`; `eventCount` must not enter
  `PARTIAL_SAFE_KEYS`. It stays visible under `comparisonHidden` (it is the store's own figure).

### 3.6 Needs attention sort and filter
- Sort keys: `default` (each surface keeps today's order: Home = severity → surfaced → priorityScore; All findings =
  severity → lastSeenAt → id), `impact` (estimatedImpact desc where `impactUnit = 'currency'`, others null),
  `events` (eventCount desc; cross-window — the window is shown on each card), `newest` (lastSeenAt desc), `store`
  (first scoped location's display name asc). Nulls last; ties → the surface's default order, then id.
- Filters: severity (multi) and store. On Home there is **one** store control: the existing dashboard store filter
  (`?store=`) also filters Needs attention; "View all" maps it to All findings' existing `store` param. Sort param:
  `sort`; severity param: `sev`.
- Scope safety: sort/filter keys read only scoped values (partial → impact/events null; store uses
  `scoped.locations`). Home sorts client-side from raw fields on `AttentionCard` built from scoped values only (no raw
  impact/events under partial scope; tested).
- Home semantics: `default` sort with no filter shows the brief exactly as today (≤5 primary + more). Any other sort
  or a filter orders/filters **primary ∪ more** as one list without the diversity cap and shows the first 5 with
  the rest under "more", in the new order; a note says Home shows the latest run; carried items unchanged.
- Hidden-findings safeguard: whenever a filter is active, Home and All findings show "N hidden by filters (X urgent) ·
  Clear", where urgent = severity `critical`; the greeting count says when it is filtered.
- Links: `homeHref` (`home/dashboard/range.ts`) and "View all" carry `sort` and `sev` along with the existing params.
- Behaviour change (tell owner): the existing dashboard store filter on Home now also filters Needs attention.
- Persistence: only the **sort** is saved — `home_layout` kind `attention`, scope `user`, `layout = { sort }`; saved
  only on an explicit change in the control, never from an incoming URL. Filters are URL-only. Saved and URL values
  are validated on every read (`sort` enum; `sev` ⊆ severities; `store` ∈ the viewer's options; else ignored).
- Cashier: on findings that carry `dims.employee_id` and for non-viewers, a "View by employee" link →
  `/home/exceptions?view=employees&stores=<viewer's granted stores>` (labels, peer normalisation and audit live
  there). `approver_id` dims (e.g. manual-override rules) are not cashier findings. Viewers: no link.

### 3.7 i18n
All new UI strings vi/en/zh. Pack nouns/glossary en+vi; zh uses generic wording as stated.

## 4. Testing
- Pack: schemas, merges, union-only limitation, default∉options error, content tests (slot table, glossary terms,
  pinned events table incl. absent metrics), older LAAM ignores new files.
- Resolution: per-slot fallback (pinned older pack → today's Home), runtime fit check drops a wrong-unit option,
  3-layer sparse resolution (user changes one slot, org changes another widget's `on` → user sees the org change),
  deep-merge writes, fit check skipped on catalog failure/timeout (Home unchanged) and Settings write rejected,
  zero-fitting-options slot falls back/unavailable, org-mode switch writes only the org row,
  order rule, persona gating, reset.
- Storage: unique key incl. NULLS NOT DISTINCT; FKs cascade; migration writes one row per scoped project with
  mergePrefs semantics.
- Permissions: member/viewer cannot write org rows; projectId/slot validation; inactive org rejected.
- Widgets: non-default slot changes title/aria/legend/tab text; default slot keeps today's text in vi/en/zh; percent
  behaviour by unit; refund drill only for TXN_METRIC; retail project query snapshot unchanged; no `METRIC` import.
- eventCount: each pinned metric's source; absent metrics null; MTD window; review findings kept on reuse; hidden in
  partial, visible under comparisonHidden.
- Sort/filter: each key, nulls last, currency-only impact, tie order per surface; Home default = brief unchanged;
  re-sorted Home shows 5 + more; hidden-findings chip counts urgent; one store control on Home; sort persisted only
  on explicit change; stored/URL values re-validated (viewer/stores shrink); scoped values only on the client.
- E2E (Chrome, local NRF POSLog + pharmacy): slot change, org default by owner reaching a member who changed another
  slot, member reset, sort by impact/events with windows, store filter shared with the dashboard, hidden chip,
  By-employee link (not for viewer).

## 5. Calls I made (for review)
- Rows are sparse overrides; migration writes per scoped project (no null-project layer).
- Only the sort is persisted; filters are URL-only with a hidden-findings chip.
- Cashier filter deferred; G6 link covers the cashier entry point.
- Runtime fit check against the live catalog in addition to content tests.
- Events sort is cross-window; every card shows its window.
- `audience` column reserved for a future role layer.
- KPI row stays fixed this iteration; the ranking may cost one extra provider call when slots differ.
- Runtime fit check is time-boxed and skipped on failure (pack options trusted); org-default editing is a separate mode.
