# Post-void on the receipt, and finding a void by its number — design

Date: 2026-12-08 · Card #2 (AIO Analytics, Standard POS data model) follow-up · Owner-approved in chat.

## Problem

After packs 0.7.5 (post-void reversal tender, `sale.receipt_number`), E2E on LAAM showed:

1. The receipt of a post-voided sale (1005) reads "SALE … CARD 8.80 / CARD -8.80 / Total paid 0.00" with
   nothing saying the sale was voided after payment. The AI called it "an anomaly, cause unknown".
2. "Thông tin giao dịch 1006" (the post-void itself) finds nothing: a post-void has no sale row, and `void` has
   no receipt number. DAAB also asks back "sale_id or receipt number?", though a person never knows a sale_id.

## Decisions

- **Everything source-specific is pack data.** New canonical fields are mapped per crosswalk; Go/Python/LAAM
  code never parses landed keys or names a vendor (keeps LAAM connector-agnostic and the landed core
  industry-neutral).
- **The receipt stays a SALE.** The original receipt is still the sale (its time, cashier, lines). The void is
  another transaction with its own time, cashier and reason, so it is shown as a badge + note on the sale,
  never as a replacement title.

## Pack (retail canonical, part of the unreleased 0.7.5)

| Field | Meaning | Mapped in |
|---|---|---|
| `void.receipt_number` | Number the till printed for the void transaction (post-void: its own number; cancel: the sale's number) | mockpos `Header/@id`; poslog-6.0 `SequenceNumber` on all three void blocks |
| `tender.void_id` | The void that gave this money back; empty for ordinary payments | mockpos `tender_post_void` (= the post-void's void_id) |

- No new semantics rule: the merged pharmacy semantics is already at the 12-rule limit (retail 11 + pharmacy 1).
  The guidance lives in the `receipt_number` descriptions of `sale` and `void` (≤ 200 chars each): a number a
  person gives may be a sale or a void; search both; never filter `sale_id`/`void_id`; do not ask which.
- Re-approval: landed mappings are frozen copies of the canonical fields at approval, so the new columns appear
  only after `POST /projects/{id}/mapping/landed-autofill` is run again (with a batch replay for stored data).
- Also in 0.7.5 (own commit): Salesforce crosswalk `_not_stored` covers card PAN/expiry/holder, the whole `p:Customer`
  subtree and the delivery address (backlog item 4); a "new POS source" checklist in the packs docs.

## DAAB receipt API (`POST /api/v1/intel/record`, kg_get_record)

- `void` joins the entities the receipt binds; sale receipts get a new section **`voids`** when the void mapping
  is approved and declares the needed fields: one row per void of the sale (no date filter, so a later-day
  post-void shows), each row store-filtered on its own `location_id`, ordered by `voided_at`. Columns:
  `void_id, location_id, void_kind, voided_at, employee_id, reason_code, amount`, plus `tax_amount` and `receipt_number` only when the catalog declares
  them and the approved void mapping covers them (the refund optional-field rule).
- The `tenders` / `original_tenders` sections add `void_id` under the same rule.
- No new route, no change to refund receipts. The `kg_get_record` tool description mentions `voids`.
- This is canonical, not landed-only: a live source (PostgreSQL today; the intel dialect is Postgres only) with an approved void mapping also gets
  the `voids` section. Intended — it only adds information.
- Known limit: a post-void rung up on another store's till is not in `tenders` (the tenders query pins the
  sale's store).

## LAAM receipt drawer

- Recognises the `voids` section (provider types, DAAB parser, ReceiptDrawer `SECTION_KEYS`); the store-scope
  filter treats it like `refunds` (each row by its own `location_id`).
- Header kicker: `SALE` + badge — post_void → "Đã huỷ sau thanh toán" / "Voided after payment" / "售后作废";
  transaction_cancel → "Đã huỷ" / "Cancelled" / "已取消". Attention tone, like "No receipt".
- Inside the printed receipt, under the payment: one line per void — kind, time (with the date when it is not the
  sale's day), cashier, reason, and the void's receipt number when present
  ("Huỷ sau thanh toán · 10:25 · DEMO-C02 · REVERSED_SALE · GD 1006").
- Unknown or empty `void_kind`: generic badge "Đã huỷ" / "Voided" / "已作废" and a generic note.
- A tender row with `void_id` is labelled "Hoàn tiền – huỷ sau thanh toán" / "Refund – voided after payment" /
  "作废退款" after its tender type. When any such row exists the total reads "Thực thu" / "Net paid" / "实收合计"
  instead of "Total paid".
- The `voids` section is consumed by the printed receipt (never shown as a raw table). Older DAAB (no `voids`,
  no `void_id`) renders exactly as today.

## Later POS sources

The badge comes from `voids`, so a POSLog post-void shows the badge even while its reversal tender is not mapped
(the receipt then reads "Total paid 8.80" + badge). A post-void that arrives on a different feed than its sale
does not link (its `sale_id` takes the post-void's feed prefix) — existing limit, listed in the checklist.

## Out of scope

poslog-6.0 post-void tenders (needs a real file), chat id labels, `PANEL_MIN_ROWS`, prod release/replay
(separate owner go).

## Addendum (2026-12-08): find a record by the number on the receipt — `kg_find_record`

Measured after A1–A3: asking "giao dịch 1006" / "hoá đơn 1005" through free questions still returns
`clarification_needed` (the core planner asks whenever a concept matches two columns), and with store + date it
searches `pos.sale` only, so a post-void is never found. A lookup by number is deterministic work, not a planning
problem (AGENTS Rule 5), so it gets its own read tool. Owner-approved: works for POS (landed) AND regular data
sources; must not change any existing behaviour.

**DAAB — `POST /api/v1/intel/find-record`, MCP tool `kg_find_record`**
- Request: `project_id`, `receipt_number` (required, 1–64 chars), optional `location_id`, optional
  `business_date` (YYYY-MM-DD; bound as `:from` = day, `:to` = day + 1 via `parseDay`, matched on `sold_at` for
  sales and `voided_at` for voids).
- Binds ONLY `sale`, with `void` as an OPTIONAL entity (an approved-but-empty entity must not fail the call).
  Sale part runs when sale is approved and `sale.receipt_number` is declared AND covered by the approved mapping;
  void part likewise for `void.receipt_number`. Neither → 200, no rows, `unavailable`: "receipt numbers are not
  mapped for this source" (declared but not covered) / "this source sends no receipt numbers" (not declared).
  Never guesses another column. A source approved before 0.7.5 gets it after its mapping is re-run (landed:
  `landed-autofill`; live: re-approve the sale/void mapping).
- Each part's SQL: `receipt_number = :p`, optional `location_id`, optional date range, the caller's store
  allow-list pushed into SQL (`location_id = ANY(string_to_array(:dim_find_scope, ','))` when scoped) with
  `inScope` kept as a second check, `ORDER BY at DESC, id`, LIMIT 21. Merge, sort by `at` DESC (most recent
  first), cap 20, `truncated` when more.
- One row per transaction: rows sharing a `sale_id` collapse into one (a cancel's void and its sale carry the
  same number); the void's kind wins.
- Response (columnar, like evidence): `columns` `kind, sale_id, void_id, receipt_number, location_id, at, amount`;
  `kind` = `sale` | `return` | `exchange` (sale.transaction_type, `sale` when unmapped) | `post_void` |
  `transaction_cancel` | `void` (void.void_kind, `void` when unmapped); `amount` = `sale.net_amount` or
  `void.amount`; for a void row `sale_id` is the voided sale (open it with `kg_get_record`), `void_id` the void.
  `id_labels` maps each shown `sale_id` to its receipt number; `record_links: true`.
- Store scope: every row filtered on its own `location_id` (fail closed). A void row whose voided sale is in a
  store the caller may not see gets `sale_id` = null and no label (same masking as `GetRecord`'s
  `maskOtherStoreOriginals` / `saleOutsideLookup`). Ticket scope and project access as `kg_get_record`.
- Registered everywhere a read tool must be: handler route, `middleware/project.go` `ReadOnlyPOSTPaths`,
  scoped-key routes, delegation route class (StoreData), bridge client route + schema + compact-output list,
  bridge tool lists/counts, `bridge/connection_context.go` one sentence ("a number quoted from a receipt →
  kg_find_record"), Go CHANGELOG.
- Tool description: use it when a person quotes a receipt/transaction number; open the `sale_id` with
  `kg_get_record`; several rows = different transactions (store/day) — show them, do not ask "sale_id or number".
- Landed performance: measured with `EXPLAIN ANALYZE` as `landed_engine` on the T-log demo data before release;
  if slow, an indexed generated `receipt_number` key column is a follow-up landed migration.

**LAAM — show a lookup's rows even when there is one**
- A columnar tool result that carries `record_links: true` (read on the container itself) is a table even with
  1 row (today a table needs ≥ 3 rows, columnar parsing ≥ 2). No chart suggestion below 2 rows. Results without
  the flag behave exactly as today (a 1-row columnar result still derives `kind: "record"`).
- Its `sale_id` cells already open the receipt drawer and show the `id_labels` label. No tool name in LAAM code.
- Store-limited users get the tool only when `kg_find_record` is added to `INTEL_DIRECT_QUERY_TOOLS`
  (deploy config, `docs/DEPLOYMENT.md`) — part of this change.

**Not changed:** the free-question planner prompt, `kg_get_record`, any existing tool's output.

**Addendum (final review)**
- "Live" means PostgreSQL sources today: the intel dialect is Postgres only, so `kg_find_record` and the receipt
  sections on live sources need PostgreSQL. MSSQL/MySQL are not supported.
- `void` is bound as an OPTIONAL entity in `GetRecord`: an approved void mapping with no records yet (landed source
  not ready) binds as an empty entity; receipts still open and the `voids` section is absent.
- Source-database projects: when `kg_find_record` answers `unavailable`, the model answers with `kg_query_datasource`.
- Deploy order: `docs/deploy/2026-12-08-post-void-receipt-checklist.md`.
