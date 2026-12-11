# NRF POSLog demo workspace Implementation Plan (v2.2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local demo workspace ("AIOS POSLog Demo Co") whose DAAB project reads Huy's NRF POSLog 6.0 file for store 00440 on 2026-12-09 correctly (net $400 / tax $26 / total $426), with 2–3 months of synthetic history for 5 stores, an org in local Ennam Admin + LAAM configured like the prod tlog org, and the Home → post-void → draft case flow working via an owner-set threshold.

**Architecture:** One generic ingest change (`neg()` field form, Python + Go validator), one standalone crosswalk `nrf-poslog-6.0` in the retail pack, pack metrics v4 (`net_sales` = sales − discounts − returns, post-voided excluded) bumped to 0.7.8 with the already-built threshold `params`, then data tools (sanitizer, `nrf` export dialect) and local setup (DAAB project, Admin org, LAAM config copy) as scripted, re-runnable steps.

**Tech Stack:** Python 3.12 (uv, pytest) in `ennam.kg.python`; Go in `ennam.kg.go`; YAML/SQL in `ennam.kg.packs`; LAAM (Next.js, Vitest) as a consumer; Node `node --test` for the config scripts; Chrome DevTools for E2E and the prod config export.

**Spec:** `docs/superpowers/specs/2026-12-11-nrf-poslog-demo-workspace-design.md` — "Bổ sung …" sections override earlier ones (re-review 4 > 3 > review 2 > body). Decisions: `.serena/memories/decisions/nrf-poslog-demo-and-rule-thresholds.md`. Spec reviews: `.superpowers/sdd/2026-12-11-nrf-poslog-spec-review.md`, `.superpowers/sdd/2026-12-11-specs-review-2.md` (I5 table). Plan review v1: `.superpowers/sdd/2026-12-11-nrf-plan-review.md` (C1–C2, I1–I16, M1–M13 folded in).

## Global Constraints

- Repos (nested git, branch `task/improve_by_feedback_19112026`): `ennam.kg.python`, `ennam.kg.go`, `ennam.kg.packs`, `LAAM`, workspace root. No push, merge, tag or deploy. Pack version becomes `0.7.8` in files only.
- Agents never `git stash`, `checkout`, `reset`; `git add <own paths>` only; never `git add .gitignore` (it has someone else's uncommitted edits). Commits to one repo are serialized by the controller (no two agents committing to the same repo at once). One integration-test runner per DB at a time.
- Huy's file `/Users/danhtrinh/Projects/Exnodes/EnnamKG/ennam.kg.workspace/.superpowers/poslog_store00440_20261209_batch.xml` is reference input: read it, never commit or copy it, never paste it into Trello. Committed fixtures are hand-built synthetic XML with the same structure and different values.
- Generated data and exports live in `.superpowers/nrf-demo/` (the controller adds it to `.git/info/exclude` before Task 7 and checks with `git check-ignore`).
- No prod DB access; prod config is read only through the LAAM app API as owner.tlog, GET only, in a browser session the owner logs in to. Never print or commit secrets, env values, passwords or real emails. Demo users live on public `@yopmail.com` inboxes: their passwords are used nowhere else.
- `neg()`: `neg(<path>)` and `neg(sum(<path>))` only; not inside a multi-term `+` sum; refused on `natural_key`, `business_date`, `ids.*`, fields named in `refs`, and `group_key`; text coerced to numeric first; unmapped coverage treats `neg(p)` like `p`. Implementation: a `negate: bool` flag on the existing `Form` dataclass (not a new kind).
- Pins: `<pack>@0.7.8` wherever `<pack>@0.7.7` appears (`retail@` for retail crosswalks, `pharmacy@` for `poslog-6.0-rx.yaml`); retail + pharmacy versions move together.
- Expected 2026-12-09 records from Huy's file: sale 7, sale_line 7, tender 8, refund 1, void 1 (`void_kind = post_void`, `sale_id` = sale of 1001), register_event 0.
- Expected metric values 00440 / 2026-12-09: `retail.net_sales` 400 (sample 5), `retail.avg_ticket` 80 (400 / 5), `retail.sc_net_sales_tlog` 500, `retail.sr_value{function=refund}` 100 (unfiltered day total is 200 because post_void adds 1001), `retail.sc_tax` 32.50. RET-VOID-002 finding with store threshold `min_count = 1`: value 106.50, sample 1.
- Reconciliation SQL (Huy's checklist, not a metric; spec S2-M8) — saved verbatim by Task 7 as `reconcile_poslog_day.sql`, mirrored on parsed records by Task 3. `sale`/`tender`/`void` exist only as the generated `pos.*` views over `landed_record`, which filter on a server-minted DB ticket: a direct DB connection returns EMPTY, not an error. So the SQL runs only through DAAB's landed query path (`kg_query_datasource` on the demo project's landed datasource, names `pos.`-qualified as that path expects), and an empty result is a failure, never "Cash absent". `business_date` is a system column on every view.

```sql
-- :loc / :day — post-voided sales and their tenders are out; refund tenders keep their sign.
WITH pv AS (SELECT sale_id FROM pos.void WHERE void_kind = 'post_void' AND sale_id IS NOT NULL),
txn AS (
  SELECT s.sale_id,
         CASE WHEN s.transaction_type = 'return' THEN -1 ELSE 1 END AS sgn,
         s.net_amount, s.tax_amount, s.total_due
  FROM pos.sale s
  WHERE s.location_id = :loc AND s.business_date = :day AND s.status = 'completed'
    AND s.sale_id NOT IN (SELECT sale_id FROM pv))
SELECT 'net' AS k, SUM(sgn * net_amount) AS v FROM txn UNION ALL
SELECT 'tax', SUM(sgn * tax_amount) FROM txn UNION ALL
SELECT 'total', SUM(sgn * total_due) FROM txn UNION ALL
SELECT 'tender:' || t.tender_type, SUM(t.amount) FROM pos.tender t JOIN txn USING (sale_id) GROUP BY t.tender_type;
```
  Expected: net 400.00, tax 26.00, total 426.00; tender Credit 56.50, Check 106.50, GiftCard 156.50, Debit 106.50, Cash 0.00 (the only cash tender belongs to post-voided 1001, so the Cash row is absent from the result; the test and the card treat "absent" as 0 and say so).
- Names (ruling): org "AIOS POSLog Demo Co"; DAAB project "AIOS POSLog Demo"; stores 00440–00444 relabelled from PH-001..PH-005 in order; users `owner.poslog@yopmail.com` (owner, all stores), `admin.poslog@yopmail.com` (admin, all stores), `member.poslog@yopmail.com` (store manager, 00440 only).
- Test commands: Python `uv run pytest <path>` (DB-backed tests need `LANDED_TEST_URL`; export tests need `PHARMACY_DEMO_URL`; both fail, not skip, without env); Go `go test <pkgs> -run <Name>` (DB tests need `KG_TEST_DATABASE_URL`/`KG_TEST_DSN` on :5433); LAAM `npx vitest run --project unit|integration`. After any landed DB test (Python or Go) restore the `landed_ai` password from `LANDED_AI_URL`.
- Each task gates only on its own tests, named by FILE (never a bare `-k` over the whole folder: `test_export_poslog.py` and `test_handler.py` fail without `PHARMACY_DEMO_URL`/`LANDED_TEST_URL`). The controller runs full suites per repo at the end of each wave.
- Before wave A the controller records "Pharmacy T-log Demo Co" Home net sales for one day (the "before" value for Task 9 Step 4), while local services still run pack 0.7.7 metrics.

## Review Focus

1. An exchange (Sale + Return lines in one transaction) or a return-only transaction → net sales subtracts exactly the returned lines (Task 2 `TestNetSalesV4Exchange`, Task 3 fixture exchange + `test_return_is_positive_canonical`).
2. Re-uploading the same 09/12 file, or a byte-different file with identical content → `unchanged`, totals unchanged (Task 3 integration `test_reupload_unchanged`, Task 7 Step 4).
3. Sensitive elements: every form present in the fixture (element and attribute) is listed in `_not_stored` and absent from stored records and unmapped samples; an UNLISTED variant is a known engine gap (backlog `py-not-stored-subtree-prefix`) pinned by a strict xfail; the sanitizer strips by local name at any depth so the stored raw file is safe for variants (Task 3, Task 4).
4. A sale at 19:30 ET → XML keeps its local business date and offset (Task 5), and the DAAB daily bucket counts it on that local date (Task 7 Step 4 with the DAAB project tz = America/New_York).
5. Old pack 0.7.7 still loads in the new DAAB/LAAM/worker (Task 6 targeted check with a named expected-fail list).

---

## Execution order and parallelism

- Wave A: Task 1 ∥ Task 4 (Task 5 was re-scoped after wave A — it now needs Task 3's crosswalk for its round-trip test). Task 2 starts after Task 1's Go files are committed (both compile package `ennam.kg.go/internal/intel`); Task 2 may run in parallel with Task 4/5.
- Wave B: Task 3 (needs Task 1; starts after Task 2's packs commit because both use the packs working tree and the :5433 DB). Wave C: Task 6 (needs 2, 3). Then Task 7 → Task 8 → Task 9. Task 8 Steps 1–2 (scripts + tests) may run in any wave.

---

### Task 1: `neg()` field form (Python ingest + Go validator + shared corpus)

**Files:**
- Modify Python: `ennam.kg.python/src/ennam_kg/landed_ingest/paths.py` (`_FUNC_RE` :16, `Form`, `split_sum_terms` :59, `parse_form` :87, `resolve` :136, `coverage` :185); `crosswalk.py` — ADD in `_load_block` (after `all_forms`, ~:291) a check refusing `neg` in `nkey`, `bdate`, `ids.*` and fields named in `refs` (`group_key` already refuses forms at `_load_group_key` ~:431 — extend to `neg`). "Date" means `business_date` only, not timestamp fields.
- Modify Go: `ennam.kg.go/internal/intel/crosswalk_paths.go` (`formFuncRe` :20, `CheckFormPath` :37); `crosswalk_validate.go` — add `neg(` to the prefix checks at ~:204 (composite keys) and ~:408 (group_key); `internal/landedapi/matchpaths.go`.
- Modify corpus: `ennam.kg.packs/_testdata/crosswalk_paths.json`, `crosswalk_coverage.json`.
- Test: `ennam.kg.python/tests/landed_ingest/test_neg_form.py` (new), `test_path_parity.py`; Go `crosswalk_paths_test.go`, `landedapi/matchpaths_parity_test.go`.

**Interfaces:**
- Produces: `Form.negate: bool` (default False); `parse_form("neg(p:A)")` → `Form(kind=PATH, …, negate=True)`, `neg(sum(...))` → `Form(kind=SUM, negate=True)`; `resolve()` returns `-value` (Decimal) or `None` when the inner value is `None`; non-numeric → existing coercion_error. Go accepts the same two shapes; refuses `neg(exists(...))`, `neg(neg(...))`, `sum(a)+neg(b)`, `neg(=1)`.

- [ ] **Step 1: Failing tests (Python):** `test_neg_path_flips_sign` (`-106.50` → `106.50`, text `"25.00"` → `-25.00`), `test_neg_null_stays_null`, `test_neg_sum`, `test_neg_rejected_forms` (the four invalid forms raise `FormError`), `test_neg_rejected_on_key_date_ids_refs_group_key` (each raises a crosswalk validation error naming the field), `test_coverage_treats_neg_like_path`.
- [ ] **Step 2: Failing tests (Go + corpus):** add valid/invalid cases to both corpus JSONs; `TestCheckFormPathNeg`; composite-key and group_key `neg(` refusals.
- [ ] **Step 3: Run** `uv run pytest tests/landed_ingest/test_neg_form.py tests/landed_ingest/test_path_parity.py` and `go test ./internal/intel/ ./internal/landedapi/ -run 'Neg|FormPath|MatchedPaths|Corpus'` → FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Gate:** `uv run pytest tests/landed_ingest/test_neg_form.py tests/landed_ingest/test_path_parity.py tests/landed_ingest/test_crosswalk.py tests/landed_ingest/test_crosswalk_hardening.py`, `go test ./internal/intel/ ./internal/landedapi/` (package roots only, no DB subpackages), `uv run ruff check`, `go vet ./internal/intel/ ./internal/landedapi/` → PASS.
- [ ] **Step 6: Commit** python `feat(landed): neg() field form for sign-flipped amounts`; go `feat(intel): accept neg() crosswalk forms`; packs `test(packs): neg() cases in the shared crosswalk corpus`.

### Task 2: Pack metrics v4 — net sales after returns, post-voids out

**Files:**
- Packs: modify `retail/daab/metrics/net_sales.sql` (v4), `avg_ticket.sql` (v4), `retail/daab/evidence/net_sales.sql` (exists: list sold lines and subtracted return lines); create `retail/daab/metrics/net_sales_total.sql`, `pharmacy/daab/metrics/rx_net_sales_total.sql`; `retail/daab/semantics.yaml`: new anchor `&pop_lines_v4` (signed `line_net`, post-void out, return-only transactions in) used by `net_sales` and `avg_ticket` only — `&pop_lines` stays for `discount_amount`/`discount_rate`; `pharmacy/daab/semantics.yaml`: `net_sales` → `retail.net_sales_total`, `rx_revenue` → `pharmacy.rx_net_sales_total`, `front_store_revenue` on the same shared v4 population (identity `net_sales = rx_revenue + front_store_revenue` holds), other pharmacy terms untouched; `CHANGELOG.md` Unreleased (revenue numbers change; forecasts, scenarios, `scoring.yaml` `severity_by_impact.sales_metric`, RET-SALES-001 targets on the old definition, RET-MARGIN-002 companion).
- Verify only (values must NOT change; edit only if the population filter differs from v4's completed / not training / not cancelled / not post-voided): `sc_net_sales_tlog.sql`, `sc_tax.sql`, `sr_*.sql`, `pharmacy/daab/metrics/rx_sc_*.sql`, `rx_sr_*.sql`.
- Go pins: `internal/intel/filedata/golden_070_return_test.go` (`TestLegacyMetricsIgnoreReturnTransactions` → returns and exchange return lines REDUCE net sales; remove `retail.avg_ticket` from `legacySaleMetrics`), `filedata/parity_sc_070_test.go` (`TestSalesCaptureGolden`, `TestRxSplitRollup`, `TestSummaryReconciles`, `TestRxMetricsMirrorRetail`), `filedata/golden_070_rx_sc_return_test.go`, `filedata/golden_070_test.go` (`golden070Metrics`), `filedata/parity_pack_test.go` (:75, :107), `internal/intel/packtest/fixture_test.go` (:153-163 expected map), `internal/intel/landedsource/mockpos_fit_integration_test.go`, `landedsource/keycols_integration_test.go`, `internal/service/semantics_integration_test.go` (`TestSemanticsMatchMetrics` pairs: retail `net_sales`↔`retail.net_sales`, `avg_ticket`↔`retail.avg_ticket`, pharmacy `net_sales`↔`retail.net_sales_total`, `rx_revenue`↔`pharmacy.rx_net_sales_total`), `internal/bridge/*_test.go` where they pin net_sales; `TestGoldensCoverEverySalesMetric` covers the two new metrics.
- Workspace root: `scripts/landed/qa/README.md` (QA expectation $135), committed in the workspace repo.

**Interfaces:**
- `retail.net_sales` v4 (excludes regulated lines; `sample_size` = completed sale transactions excluding return-only and post-voided — same set as the avg_ticket denominator), `retail.net_sales_total` v1 (all lines, same sample), `pharmacy.rx_net_sales_total` v1 (Rx lines only), `retail.avg_ticket` v4 = `retail.net_sales` ÷ that sample. Population: `sale.status = 'completed'`, not post-voided (`void.void_kind = 'post_void'` on `sale_id`). Return subtraction by line: `sale_line.is_return = true` lines subtracted (canonical-positive data), regardless of `transaction_type`.

- [ ] **Step 1: Failing goldens** (`filedata`): `TestNetSalesV4QACard` (sales $100 + $60, return $25, $40 sale post-voided → 135); `TestNetSalesV4Exchange` (one txn: sell $30, return $20 → +10); `TestNetSalesTotalIncludesRx` (Rx $50 + front $20 → `net_sales` 20, `net_sales_total` 70, `rx_net_sales_total` 50); `TestSalesCaptureIdentity` (header states preconditions: each refund equals the net of its returned lines, no line discount on returned lines, no returned line cancelled, no return post-voided; asserts `sc_net_sales_tlog − sr_value{function=refund} = retail.net_sales_total` on data with regulated lines, and `= retail.net_sales = 400` on a 09/12-shaped fixture incl. a post-void: sc 500, sr refund 100); `TestAvgTicketV4` (09/12 shape → 80, sample 5).
- [ ] **Step 2: Run** `go test ./internal/intel/filedata/ -run 'NetSales|SalesCapture|AvgTicket'` → FAIL.
- [ ] **Step 3: Implement** SQL (keep the header comment keys), evidence, semantics, CHANGELOG; update listed pins with why-comments ("owner decision 2026-12-11: returns reduce net sales; post-voids out").
- [ ] **Step 4: Gate:** `go test ./internal/intel/filedata/ ./internal/intel/landedsource/ ./internal/intel/packtest/ ./internal/service/ ./internal/bridge/` with the :5433 DSNs, then `go test ./internal/...`. Any other pin that turns red is updated with a why-comment and listed; a red pin on a metric other than net_sales / avg_ticket / net_sales_total / rx_net_sales_total is a STOP (report BLOCKED). LAAM `PACKS_DIR=<packs> npx vitest run --project unit src/lib/intel/pack`. Restore `landed_ai`.
- [ ] **Step 5: Commit** packs `feat(packs): net sales v4 — returns subtract, post-voids excluded; net_sales_total, rx_net_sales_total`; go `test(intel): goldens and pins for net sales v4`; workspace `docs(qa): net sales expectation 135`.

### Task 3: Crosswalk `nrf-poslog-6.0` (standalone)

**Files:**
- Create: `ennam.kg.packs/retail/daab/crosswalks/nrf-poslog-6.0.yaml` (header: standalone copy of poslog-6.0 semantics for NRF-ARTS names — mirror fixes by hand; `gross_amount` null so `sale_lines_sum_to_gross` / `gross_minus_discount_is_net` unavailable; exchanges load as `transaction_type = sale`; no `title:`; `canonical: retail@0.7.7`, Task 6 bumps).
- Create: `ennam.kg.python/tests/landed_ingest/fixtures/nrf_poslog_synthetic.xml` (hand-built; header comment lists expected counts): 6 sales incl. one split tender over CreditDebit(Credit)/CreditDebit(Debit)/Check/GiftCard, one return linked to a sale, one PostVoid ControlTransaction linked to a sale, one exchange, one `CancelFlag="true"`, one `TrainingModeFlag="true"`; every sensitive form listed in `_not_stored` present (elements and `OperatorID/@OperatorName`), plus one UNLISTED variant (e.g. `p:Tender/p:CreditDebit/p:Track2` or a nested `p:Authorization/p:Extra/p:AuthorizationCode`) for the xfail.
- Create: `tests/landed_ingest/test_nrf_poslog.py`; modify `tests/landed_ingest/helpers.py`: ADD `load_crosswalk(name: str)` for standalone files; keep `merged_crosswalk()` signature and defaults unchanged.

**Interfaces:**
- Consumes: Task 1 `neg()`.
- Produces crosswalk id `nrf-poslog-6.0`:
  - Parent blocks: `sale` (`where: not (_has_return and not _has_sale) and _training != true`), `sale_return` (`where: _has_return and not _has_sale and _training != true`, `transaction_type: "=return"`, `net_amount`/`tax_amount`/`total_due` = `neg(...)`). Cancel mirrors poslog-6.0 (`poslog-6.0.yaml:68-71,186,694-712`): a `@CancelFlag="true"` transaction stays a sale row with its children, `status` maps to `cancelled` (scratch `_cancel` + status mapping), and a `void_cancel` block writes a void row with `void_kind = 'transaction_cancel'` — so `sr_*`, `sc_savings`, `rx_sr_*` and `void_rate` read cancels as on other feeds. Every child block (sale_line, refund, tender, adjustment, price_override, …) is declared under BOTH `sale` and `sale_return`.
  - `neg()` fields: return lines `quantity`, `extended_amount`; `refund.amount = neg(sum(p:LineItem/p:Return/p:ExtendedAmount))`; `void_post_control.amount = neg(p:PostVoid/p:Amount)`; `sale_return` totals. `unit_price` NOT negated.
  - Status `Finished` → completed (enum_map + every text `where`, e.g. `price_override.where`); store key `RetailStoreID` in `group_key`, every `natural_key`/`ids`/ref/`location_id`.
  - Post-void: `void_post_control.each: p:ControlTransaction[p:PostVoid]`; `event_control.where` excludes PostVoid via scratch `_pv: exists(p:PostVoid)`.
  - Links `void.sale_id`, `sale_line.orig_sale_ref`, `refund.original_sale_id`: the 4 `TransactionLink` children in key order RetailStoreID, WorkstationID, BusinessDayDate, SequenceNumber; `has_receipt: exists(…/TransactionLink)`; reason `p:Return/p:Reason`; `refund.item_count` counts Return lines without `@TypeCode`.
  - Tender type = `CreditDebit/@CardType` when `@TenderType='CreditDebit'` else `@TenderType`; refund tenders keep their negative sign.
  - Tax from `Total[@TotalType='TransactionTaxAmount']`; `_ignored`: `LineItem/Tax`, `p:Sale/p:Tax/*`, `p:Return/p:Tax/*` (+ attributes).
  - `_training: "^@TrainingModeFlag"` (also in `event_training`); training transactions become `register_event` through `event_training`, not sales.
  - `_not_stored` (in tender, sale, sale_return blocks as relevant): `p:Tender/p:CreditDebit/p:{PrimaryAccountNumber,ExpirationDate,CardBrand}`, `p:Tender/p:GiftCard/p:CardNumber`, `p:Tender/p:Check/p:{BankID,AccountNumber,CheckNumber}`, `p:Tender/p:Authorization/p:{AuthorizationCode,ReferenceNumber}`, `^p:OperatorID/@OperatorName`, plus every other form the fixture carries except the deliberate unlisted variant.

- [ ] **Step 1: Failing unit tests** (pure parse, no DB): `test_record_counts` (fixture header counts incl. cancelled + training), `test_return_is_positive_canonical` (return sale totals > 0; return line qty 1, unit_price = the sale price, extended 100-style positive; refund.amount positive), `test_exchange_stays_sale_with_positive_return_line`, `test_links`, `test_tender_types_and_refund_tender_negative`, `test_cancel_is_cancelled_sale_with_children_and_transaction_cancel_void`, `test_training_is_register_event_not_sale`, `test_no_listed_sensitive_value_anywhere` (no value of a listed form in any record or unmapped sample), `test_unlisted_variant_is_a_known_gap` (`@pytest.mark.xfail(strict=True, reason="backlog py-not-stored-subtree-prefix")` asserting the unlisted value is absent), `test_reconciliation_on_records` (the Global Constraints SQL rules applied to parsed records). Opt-in `test_huy_file_matches_expectations` reads `$NRF_POSLOG_SAMPLE` (skip when unset): counts + reconciliation per Global Constraints.
- [ ] **Step 2: Failing integration test** in `tests/landed_ingest/test_nrf_poslog_integration.py` using the `env` fixture of `test_conflict_policy.py` (`LANDED_TEST_URL`): `test_reupload_unchanged` (same content, byte-different → `unchanged`, totals unchanged).
- [ ] **Step 3: Run** unit file → FAIL.
- [ ] **Step 4: Write the crosswalk**; Go must accept it: `go test ./internal/intel/ -run Crosswalk`.
- [ ] **Step 5: Gate:** unit file PASS; `NRF_POSLOG_SAMPLE=<Huy file> uv run pytest tests/landed_ingest/test_nrf_poslog.py -k huy` PASS (report counts/values); integration file PASS; restore `landed_ai`; `uv run ruff check`.
- [ ] **Step 6: Commit** packs `feat(packs): nrf-poslog-6.0 crosswalk (standalone)`; python `test(landed): nrf-poslog-6.0 fixture and checks`.

### Task 4: POSLog sanitizer

**Files:**
- Create: `ennam.kg.python/scripts/landed_demo/sanitize_poslog.py`, `scripts/landed_demo/sanitize_poslog.toml` (local names to strip at ANY depth, elements and attributes: `PrimaryAccountNumber`, `ExpirationDate`, `CardBrand`, `CardNumber`, `BankID`, `AccountNumber`, `CheckNumber`, `AuthorizationCode`, `ReferenceNumber`, `Track1`, `Track2`, attribute `OperatorName`; employee map `[employees] "3830" = "<filled in Task 7>"`).
- Test: `ennam.kg.python/tests/landed_ingest/test_sanitize_poslog.py`.

**Interfaces:**
- CLI `uv run python scripts/landed_demo/sanitize_poslog.py --in <xml> --out <xml> --config <toml>`; `sanitize(xml_bytes: bytes, cfg: SanitizeConfig, key: bytes) -> bytes`. Key from env `POSLOG_PSEUDONYM_KEY` (kept in an untracked local env file; missing key = error, never a random fallback). Mapped OperatorIDs use the table; unmapped → `E` + first 8 hex of HMAC-SHA256(key, id). Output keeps the default namespace (`ET.register_namespace("", NS)`), XML declaration, UTF-8; comments are dropped.

- [ ] **Step 1: Failing tests:** `test_removes_every_listed_name`, `test_removes_variant_nesting_and_attribute_forms` (same name nested deeper and as an attribute), `test_amounts_and_times_unchanged`, `test_operator_mapped_then_hmac`, `test_missing_key_is_an_error`, `test_deterministic_bytes`, `test_default_namespace_kept`, `test_config_driven`.
- [ ] **Step 2–4:** run → FAIL; implement (stdlib `xml.etree`); run `uv run pytest tests/landed_ingest/test_sanitize_poslog.py` → PASS + ruff.
- [ ] **Step 5: Commit** `feat(landed-demo): config-driven POSLog sanitizer`.

### Task 5: Landed canonical records → NRF POSLog XML (history source = the T-log demo project)

Owner decision 2026-12-11: the history comes from the local landed DB (project "Pharmacy Demo (T-log)", `project_id 48bd45cc-8f18-4ebb-bde0-e4807a80b890`, data PH-001..PH-005 continuous 2026-09-15..2026-12-08), not from `pharmacy_demo` (ends 2026-11-08). Read-only; the T-log project is never written. This replaces the spec §5 `export_poslog.py --dialect nrf` design; `export_poslog.py` is not changed.

**Files:**
- Create: `ennam.kg.python/scripts/landed_demo/dump_landed_records.sh` (runs `docker exec daab-postgres psql -d ennam_landed` with `SET default_transaction_read_only=on`, `COPY (SELECT entity, location_id, business_date, natural_key, data FROM landed_record WHERE project_id = :pid AND business_date BETWEEN :from AND :to [plus all location/product/employee rows]) TO STDOUT` as JSON lines → `.superpowers/nrf-demo/landed/<entity>.jsonl`; no DSN, no password needed; refuses to run without `--project` and `--from/--to`).
- Create: `ennam.kg.python/scripts/landed_demo/landed_to_nrf.py` (pure converter: JSONL dir → one NRF POSLog file per store per business date `<out>/<store>/<YYYY-MM-DD>.xml`, plus master CSVs `location.csv`, `product.csv`, `employee.csv` in the format of `scripts/landed/qa/post-void/master/`).
- Test: `ennam.kg.python/tests/landed_ingest/test_landed_to_nrf.py` (hand-built small JSONL fixture under `tests/landed_ingest/fixtures/landed_jsonl/` — synthetic values, same field names as the canonical model).

**Interfaces:**
- CLI `uv run python scripts/landed_demo/landed_to_nrf.py --in <jsonl dir> --out <dir> --relabel-store PH-001=00440,PH-002=00441,PH-003=00442,PH-004=00443,PH-005=00444 --skip-date 2026-12-09 [--skip-date …] --tz America/New_York`; `convert(records: Iterable[dict], cfg: ConvertConfig) -> dict[tuple[str, date], bytes]`.
- Canonical → NRF (the inverse of the Task 3 crosswalk; element names exactly as in Huy's file): `sale` → `Transaction` (`RetailStoreID`, `WorkstationID` from terminal, `SequenceNumber` from the sale natural key, `BusinessDayDate`, `BeginDateTime`/`EndDateTime` with the America/New_York offset from `zoneinfo`, `OperatorID`, `CurrencyCode USD`, `RetailTransaction@TransactionStatus="Finished"`); `sale_line` → `LineItem/Sale` (return lines → `LineItem/Return` with NEGATIVE `Quantity`/`ExtendedAmount`, positive unit prices, `Return/TransactionLink` to the original sale when known); `tender` → `LineItem/Tender@TenderType` (`CreditDebit` + `@CardType` for credit/debit; refund tenders negative); totals `Total[@TotalType]` incl. `TransactionTaxAmount`; return-only sale → return transaction with negative totals; post-void `void` → `ControlTransaction/PostVoid` with `TransactionLink` to the voided sale and negative `Amount`; `transaction_cancel` void → `Transaction@CancelFlag="true"`; training register events → `@TrainingModeFlag="true"`; `price_override` → the line's price modifier as the crosswalk reads it. Store codes relabelled everywhere (header, links, file path). No sensitive fields are emitted (none exist in canonical data).
- Round-trip contract: converting a fixture and ingesting the result with the `nrf-poslog-6.0` crosswalk reproduces the fixture's canonical records (ids aside) — sale/sale_line/tender/refund/void counts, amounts, signs, links.

- [ ] **Step 0: Dump** (controller-approved read-only): run `dump_landed_records.sh --project 48bd45cc-8f18-4ebb-bde0-e4807a80b890 --from 2026-09-15 --to 2026-12-08` → report per entity/store counts; confirm continuous dates and count sales after 19:00 local per store.
- [ ] **Step 1: Failing tests** (`test_landed_to_nrf.py`): `test_element_names_match_reference` (names ⊆ a reference list written in the test), `test_relabel_store_everywhere`, `test_skip_date`, `test_offset_uses_zoneinfo_and_keeps_business_date` (19:30 ET on 2026-10-20 → −04:00, BusinessDayDate 2026-10-20; 2026-11-20 → −05:00), `test_return_negative_and_linked`, `test_post_void_control_transaction`, `test_cancel_flag_and_training_flag`, `test_tender_card_type_split`, `test_deterministic_bytes`, `test_masters_csv_shape`, `test_round_trip_through_nrf_crosswalk` (fixture → XML → ingest with `load_crosswalk("nrf-poslog-6.0")` → same counts/amounts/signs/links).
- [ ] **Step 2–3:** run → FAIL; implement; `uv run pytest tests/landed_ingest/test_landed_to_nrf.py` → PASS + ruff.
- [ ] **Step 4:** convert the Step 0 dump into `.superpowers/nrf-demo/history/` and masters; report file counts and totals per store (net sales per store over the window from the canonical records vs from re-parsing the XML with the crosswalk — must match).
- [ ] **Step 5: Commit** `feat(landed-demo): landed records to NRF POSLog converter`.

### Task 6: Pack 0.7.8 version bump and pins

**Files:**
- Packs: `retail/pack.yaml`, `pharmacy/pack.yaml` → 0.7.8; `canonical:` in `retail/daab/crosswalks/{poslog-6.0,mockpos-demo-1,salesforce-pos-poslog,nrf-poslog-6.0}.yaml` → `retail@0.7.8`, `pharmacy/daab/crosswalks/poslog-6.0-rx.yaml` → `pharmacy@0.7.8`; `CHANGELOG.md` Unreleased → `0.7.8` (params, neg(), nrf crosswalk, net sales v4, release order: deploy DAAB + Python worker + LAAM first, then tag).
- Go: `internal/intel/pack_070_test.go`, `internal/intel/crosswalk_test.go` (:50 → `pharmacy@0.7.8`; retail pins → `retail@0.7.8`), any other `0.7.7` pin found.
- LAAM: `CHANGELOG.md` line "revenue numbers change with pack 0.7.8 (net sales after returns, post-voids out)".

- [ ] **Step 1:** `grep -rn "0\.7\.7"` across the four repos (exclude CHANGELOG history and `LAAM/src/lib/intel/pack/fixtures/rules-0.7.7.json`) → list in the report; confirm LAAM reads the version from pack.yaml.
- [ ] **Step 2:** bump; gate: `go test ./internal/...` (DSNs), `uv run pytest tests/landed_ingest/test_neg_form.py tests/landed_ingest/test_path_parity.py tests/landed_ingest/test_crosswalk.py tests/landed_ingest/test_nrf_poslog.py`, LAAM `PACKS_DIR=<packs> npx vitest run --project unit src/lib/intel` → PASS; `test_nrf_output_ingests_with_nrf_crosswalk` RUN and PASS.
- [ ] **Step 3: Old-pack check** (`git -C ennam.kg.packs archive v0.7.7 | tar -x -C <scratch>`), pass criteria: (1) `PACKS_DIR=<scratch> go test ./internal/intel/ -run 'Registry|Pack|Crosswalk|LoadPoslogTemplate'` — expected fails exactly `TestPack070Catalog`, `TestPack070Pharmacy`, `TestLoadPoslogTemplate` (0.7.8 pins); (2) every 0.7.7 crosswalk loads with the Python loader: `PACKS_DIR=<scratch> uv run pytest tests/landed_ingest/test_crosswalk.py tests/landed_ingest/test_path_parity.py`; (3) `PACKS_DIR=<scratch> npx vitest run --project unit src/lib/intel/pack` — expected fails exactly the `packs-content` tests "every param default is within bounds…" and "RET-VOID-002 exposes its two thresholds as params" plus the four `params-equivalence` tests that read params (params arrived after the v0.7.7 tag). Anything else red is BLOCKED.
- [ ] **Step 4: Commit** packs `chore(packs): 0.7.8`; go `test(intel): pin 0.7.8`; LAAM `docs: changelog for pack 0.7.8 revenue change`.

### Task 7: DAAB local project, catalog, history, 09/12 file, reconciliation (operations)

**Files:**
- Create: `ennam.kg.python/scripts/landed_demo/build_nrf_demo.py` (imports `landed_driver.Driver`, same sequence as `scripts/landed/load-demo-data.py`: enable packs → `upload_master` ×3 → feed (crosswalk `nrf-poslog-6.0`) → `upload_all` history → upload sanitized 09/12 → `autofill(<same entity list as load-demo-data>)` → `recalculate(2026-09-15, 2026-12-10)`; env `DAAB_URL`, `DAAB_API_KEY`, `PROJECT_ID`, never printed), `scripts/landed_demo/reconcile_poslog_day.sql` (verbatim from Global Constraints), `scripts/landed_demo/README-nrf-demo.md` (steps, expected numbers, store/employee map, how to rerun).
- Master CSVs follow `scripts/landed/qa/post-void/master/{location,product,employee}.csv` (location has `timezone`).

- [ ] **Step 0: Pre-flight (controller):** add `.superpowers/nrf-demo/` to `.git/info/exclude`, `git check-ignore` it; rebuild + restart from the branch: `docker compose up -d --build kg-server worker kg-bridge` (workspace), LAAM `docker build -t laam-app:latest . && docker compose up -d app`; confirm local DAAB and LAAM `PACKS_DIR` point at the packs repo root (0.7.8); `GET` the crosswalk list includes `nrf-poslog-6.0`; LAAM Settings shows RET-VOID-002 params; `LANDED_AI_URL` still logs in (restore if not). (The "before" value was recorded before wave A.)
- [ ] **Step 1:** synthetic employee = the PH-001 employee with the most sales 2026-09-15..2026-12-08 in the Task 5 dump → `sanitize_poslog.toml` `"3830" = <id>`.
- [ ] **Step 2:** catalogs = Task 5 masters (stores 00440–00444 with tz `America/New_York`, products, employees) plus SKU `123456789` (non-regulated, with a category) added to product.csv; same relabel table.
- [ ] **Step 3:** the controller creates project "AIOS POSLog Demo" in the local DAAB dashboard (:3500) — project creation is UI-only for this run; `Driver.enable` enables retail + pharmacy; set the intel project setting `ProjectSettings.Timezone` (`ennam.kg.go/internal/intel/engine/availability.go:220`) to `America/New_York` through the project's intel settings (the location CSV `timezone` column does NOT cover bucketing when that setting is unset); run `build_nrf_demo.py` (history = Task 5 output in `.superpowers/nrf-demo/history/` and its masters, then sanitized 09/12). Re-upload the 09/12 file once → `unchanged`.
- [ ] **Step 4:** run `reconcile_poslog_day.sql` for 00440 / 2026-12-09 through `kg_query_datasource` on the demo project's landed datasource (empty result = FAIL) → Global Constraints values; `kg_get_metrics` → `retail.net_sales` 400, `retail.avg_ticket` 80, `sc_net_sales_tlog` 500, `sr_value` with `function=refund` 100, `sc_tax` 32.50; a synthetic 00440 sale on 2026-12-08 after 19:00 ET counts on 12-08; 09/12 evidence shows names, not codes.
- [ ] **Step 5:** crosswalk fix after upload → replay (`POST …/batches/{id}/replay`, `allow_supersede`). Restore `landed_ai` if needed. Commit scripts + README: `feat(landed-demo): NRF demo driver, reconciliation SQL`.

### Task 8: Ennam Admin org + LAAM config copy

**Files:**
- Create in workspace root: `scripts/demo_data/laam_config/export.js` (runs in a Chrome DevTools page on prod app.laam logged in as owner.tlog; wraps `fetch` and throws on any method other than GET; returns JSON), `import.js` (runs in a local LAAM page as owner.poslog; idempotent upserts by name), `remap.mjs` + `remap.test.mjs` (`node --test`): `remap(exported, idMap) -> importPayload`.
- Export output: `.superpowers/nrf-demo/prod-config.json` (git-ignored).

**Interfaces (copy set = I5 table):** GET `/api/org-items` (agents, skills and their `skillIds` links), `/api/custom-agents`, `/api/skills` (owner personal; personal agent→skill links have no GET — note them, redo by hand if any), `/api/presets` + `/api/presets/[id]` (current published version only), `/api/workflows`, `/api/workflows/[id]` (graph), `/api/workflows/[id]/finding-action`, `/api/workflows/schedules`, `/api/settings/workflow-recipients`, `/api/intel/admin/projects/[id]` (schedule) and its finding-actions route. Import uses the matching POST/PUT routes incl. `PUT /api/org-items/agent/[id]/skills` and `/presets`. Not copied: chats, cases, findings, preset version history, rule overrides.

- [ ] **Step 1: Failing tests** `remap.test.mjs`: `rewrites every id kind` (agent, skill, workflow, preset, connector slug, user), `replaces recipients with demo users`, `strips foreign emails from graphs, agent system prompts and skill instructions`, `refuses secrets` (throws when any key or value matches `/(api[_-]?key|token|secret|password|authorization|bearer)/i` or a URL with credentials), `unknown id fails loudly`, `idempotent`.
- [ ] **Step 2:** implement; `node --test scripts/demo_data/laam_config` → PASS. Commit (workspace) `feat(demo): LAAM config export/remap/import scripts`.
- [ ] **Step 3 (controller; ask the owner to log in to prod as owner.tlog):** run `export.js` → JSON; run the secret scan on the file and report counts only.
- [ ] **Step 4 (ask the owner to log in to Admin :3200):** pre-flight env names only (Admin `DAAB_API_URL`, `DAAB_MCP_URL`, `DAAB_ADMIN_KEY`; LAAM `MCP_HOST_ALLOWLIST`, `CONNECTOR_KEY`); create org, unlimited tokens, attach the Task 7 DAAB project, invite the 3 users; re-open "Pharmacy T-log Demo Co": org, members, settings unchanged.
- [ ] **Step 5:** LAAM local (owner.poslog logs in when asked): business project on the org's connector slug, tz America/New_York, as-of 2026-12-09, scopes (member → 00440); run `import.js`; Owner Home = all 9 widgets (by hand), admin/member default.

### Task 9: Demo flow E2E (Chrome DevTools) and card note draft

- [ ] **Step 1:** as owner.poslog: Settings → business project → "Ngưỡng cảnh báo" → store 00440 → RET-VOID-002 `min_count = 1` (`min_amount` default) → Run analysis.
- [ ] **Step 2:** Home: post-void finding for 00440 on 2026-12-09, value 106.50, sample 1, "Ngưỡng: Số lần huỷ trong ngày: 1 · Chỉnh"; net sales 09/12 $400, avg ticket $80; open → Create incident case → draft packet shows the frozen threshold; Chat "net sales 00440 on Dec 9" → $400.
- [ ] **Step 3:** as member.poslog: only 00440, no "Chỉnh".
- [ ] **Step 4:** "Pharmacy T-log Demo Co": org, members, settings, thresholds unchanged; revenue numbers move per v4 as expected — report before/after for the recorded day.
- [ ] **Step 5:** write `.superpowers/nrf-demo/card-note.md` (vi, for the owner to post): environment/build, reconciliation table with the SQL, "history is synthetic", tax note (Chat/`kg_get_metrics` show $32.50 vs $26 reconciliation), `rx_*` empty on this demo, questions for Huy (CancelFlag/TrainingMode exclusion, unlinked returns), what is left for server rollout. Do not post.
