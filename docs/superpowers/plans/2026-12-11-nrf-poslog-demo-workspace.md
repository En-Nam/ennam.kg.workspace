# NRF POSLog demo workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local demo workspace ("AIOS POSLog Demo Co") whose DAAB project reads Huy's NRF POSLog 6.0 file for store 00440 on 2026-12-09 correctly (net $400 / tax $26 / total $426), with 2–3 months of synthetic history for 5 stores, an org in local Ennam Admin + LAAM configured like the prod tlog org, and the Home → post-void → draft case flow working via an owner-set threshold.

**Architecture:** One generic ingest change (`neg()` field form, Python + Go validator), one standalone crosswalk `nrf-poslog-6.0` in the retail pack, pack metrics v4 (`net_sales` = sales − discounts − returns, post-voided excluded) bumped to 0.7.8 together with the already-built threshold `params`, then data tools (sanitizer, `nrf` export dialect) and local setup (DAAB project, Admin org, LAAM config copy) done as scripted, re-runnable steps.

**Tech Stack:** Python 3.12 (uv, pytest) in `ennam.kg.python`; Go in `ennam.kg.go`; YAML/SQL in `ennam.kg.packs`; LAAM (Next.js, Vitest) only as a consumer; Chrome DevTools for E2E and prod config export.

**Spec:** `docs/superpowers/specs/2026-12-11-nrf-poslog-demo-workspace-design.md` — the "Bổ sung …" sections at the end override earlier sections (re-review 4 > 3 > review 2 > body). Decisions: `.serena/memories/decisions/nrf-poslog-demo-and-rule-thresholds.md`. Spec reviews: `.superpowers/sdd/2026-12-11-nrf-poslog-spec-review.md`, `.superpowers/sdd/2026-12-11-specs-review-2.md` (I5 table = what config to copy).

## Global Constraints

- Repos are nested git repos on branch `task/improve_by_feedback_19112026`: `ennam.kg.python`, `ennam.kg.go`, `ennam.kg.packs`, `LAAM`, workspace root (scripts/demo_data). No push, merge, tag or deploy. Pack version becomes `0.7.8` in files only; tagging is the owner's call.
- Agents never `git stash`, `checkout`, `reset`; `git add <own paths>` only. One integration-test runner per repo at a time.
- Huy's file `/Users/danhtrinh/Projects/Exnodes/EnnamKG/ennam.kg.workspace/.superpowers/poslog_store00440_20261209_batch.xml` is reference input: read it, never commit it or a copy of it, never paste it into Trello. Committed fixtures are hand-built synthetic XML with the same element structure and different values.
- No prod DB access; prod config is read only through the LAAM app API as owner.tlog (GET only). Never print or commit secrets, env values, passwords or real emails.
- `neg()` forms allowed: `neg(<path>)`, `neg(sum(<path>))`; not inside a multi-term `+` sum; rejected on id/ref/key/date/`group_key` fields; text coerced to numeric first; unmapped coverage treats `neg(p)` like `p`.
- `retail@0.7.8` everywhere a `canonical:` pin or Go test pin says `0.7.7`; retail + pharmacy versions move together.
- Expected 2026-12-09 records from Huy's file: sale 7, sale_line 7, tender 8, refund 1, void 1 (`void_kind = post_void`, `sale_id` = sale of 1001), register_event 0.
- Reconciliation 2026-12-09 (SQL, not metrics): net $400.00, tax $26.00, total $426.00; tenders Cash 0, Credit 56.50, Check 106.50, Gift Card 156.50, Debit 106.50. Metric values on Home: `retail.net_sales` 400, `sc_net_sales_tlog` 500, `sr_value` 100, `sc_tax` 32.50.
- Names (ruling, spec left them to the builder): org "AIOS POSLog Demo Co"; DAAB project "AIOS POSLog Demo"; stores 00440, 00441, 00442, 00443, 00444 relabelled from PH-001..PH-005 in that order; users `owner.poslog@yopmail.com` (owner, all stores), `admin.poslog@yopmail.com` (admin, all stores), `member.poslog@yopmail.com` (store manager, 00440 only).
- Python tests: `uv run pytest <path>`; Go: `go test ./internal/... -run <Name>` (DB tests need `KG_TEST_DATABASE_URL`/`KG_TEST_DSN` on :5433; after landed tests restore the `landed_ai` password from `LANDED_AI_URL`); LAAM: `npx vitest run --project unit|integration`.
- Every task ends with its repo's linters/tests green: `uv run ruff check`, `go vet ./...` + `make lint` where touched.

## Review Focus

1. A return-only transaction whose lines carry positive numbers in some other feed, or an exchange (Sale + Return lines in one transaction) → net sales subtracts exactly the returned lines, never doubles or flips (Task 2 golden "exchange", Task 3 fixture "exchange").
2. Re-uploading the same 09/12 file, or a byte-different file with identical content → no duplicate sales; totals unchanged (Task 3 `test_reupload_unchanged`, Task 7 step).
3. A sensitive element present in a variant the list does not name (attribute instead of element, different nesting under `Tender`) → still absent from stored raw and from `unmapped` samples (Task 3 `test_no_sensitive_in_unmapped` uses a fixture with both forms; Task 4 sanitizer test).
4. A synthetic history day that falls across the UTC boundary (sale at 19:30 ET) → stays on its local business date in daily metrics (Task 5 test `test_offset_uses_zoneinfo_and_keeps_business_date`).
5. Old pack 0.7.7 still loads in the new DAAB/LAAM after `neg()` and metric changes (Task 6 runs the Go/LAAM suites against both 0.7.7 via `git archive` and the working tree).

---

## Execution order and parallelism

Wave A (parallel): Task 1, Task 2, Task 4, Task 5. Wave B: Task 3 (needs Task 1). Wave C: Task 6 (needs 2, 3). Then Task 7 → Task 8 → Task 9 (operations; Task 8 export step can run any time). Task 1 and Task 2 both touch `ennam.kg.go` but in different packages (`internal/intel`, `internal/landedapi` vs `internal/intel/filedata`, `internal/service`, `internal/intel/landedsource`).

---

### Task 1: `neg()` field form (Python ingest + Go validator + shared corpus)

**Files:**
- Modify: `ennam.kg.python/src/ennam_kg/landed_ingest/paths.py` (`_FUNC_RE` :16, kinds :23, `split_sum_terms` :59, `parse_form` :87, `resolve` :136, `coverage` :185), `ennam.kg.python/src/ennam_kg/landed_ingest/crosswalk.py` (field-kind checks that reject forms on ids/refs/keys/dates/group_key)
- Modify: `ennam.kg.go/internal/intel/crosswalk_paths.go` (`formFuncRe` :20, `CheckFormPath` :37), `ennam.kg.go/internal/intel/crosswalk_validate.go`, `ennam.kg.go/internal/landedapi/matchpaths.go`
- Modify: `ennam.kg.packs/_testdata/crosswalk_paths.json`, `ennam.kg.packs/_testdata/crosswalk_coverage.json`
- Test: `ennam.kg.python/tests/landed_ingest/test_crosswalk.py` (or new `test_neg_form.py`), `test_path_parity.py`; Go `crosswalk_paths_test.go`, `matchpaths_parity_test.go`

**Interfaces:**
- Produces: form kind `NEG = "neg"` wrapping an inner form (`PATH` or `SUM`); `resolve()` returns `-value` (Decimal) or `None` when the inner value is `None`; non-numeric → the existing coercion_error path. Go `CheckFormPath("neg(p:A/p:B)")` and `neg(sum(...))` valid; `neg(exists(...))`, `neg(neg(...))`, `sum(a)+neg(b)`, `neg(=1)` invalid.

- [ ] **Step 1: Failing tests (Python):** `test_neg_path_flips_sign` (`-106.50` → `106.50`, `"25.00"` text → `-25.00`), `test_neg_null_stays_null`, `test_neg_sum`, `test_neg_rejected_forms` (the four invalid forms above raise `FormError`), `test_neg_rejected_on_id_ref_key_date_group_key` (crosswalk validation error naming the field), `test_coverage_treats_neg_like_path`.
- [ ] **Step 2: Failing tests (Go + corpus):** add the valid/invalid cases to `crosswalk_paths.json` / `crosswalk_coverage.json`; `TestCheckFormPathNeg`; parity tests read the corpus so both languages must agree.
- [ ] **Step 3: Run** `uv run pytest tests/landed_ingest -k "neg or parity"` and `go test ./internal/intel/ ./internal/landedapi/ -run 'Neg|Parity|FormPath'` → FAIL.
- [ ] **Step 4: Implement** in the files above (Go `formFuncRe` gains `neg`; nesting exactly one level; same rejection list as Python).
- [ ] **Step 5: Run** full `uv run pytest tests/landed_ingest`, `go test ./internal/intel/... ./internal/landedapi/...`, `uv run ruff check`, `go vet ./...` → PASS.
- [ ] **Step 6: Commit** each repo: `feat(landed): neg() field form for sign-flipped amounts` (python, go), `test(packs): neg() cases in the shared crosswalk corpus` (packs).

### Task 2: Pack metrics v4 — net sales after returns, post-voids out

**Files:**
- Modify: `ennam.kg.packs/retail/daab/metrics/net_sales.sql` (v4), `avg_ticket.sql` (v4); create `retail/daab/metrics/net_sales_total.sql`, `pharmacy/daab/metrics/rx_net_sales_total.sql`, `retail/daab/evidence/net_sales.sql`
- Modify: `retail/daab/semantics.yaml` (`net_sales`), `pharmacy/daab/semantics.yaml` (`net_sales` → `retail.net_sales_total`, `rx_revenue` → `pharmacy.rx_net_sales_total`, `front_store_revenue` consistent), `ennam.kg.packs/CHANGELOG.md` (Unreleased: revenue numbers change; list forecasts/scenarios/`scoring.yaml` `severity_by_impact.sales_metric`/RET-SALES-001 targets kept on the old definition/RET-MARGIN-002 companion)
- Verify, change only if the population filter differs: `sc_net_sales_tlog.sql`, `sc_tax.sql`, `sr_*.sql`, `pharmacy/daab/metrics/rx_sc_*.sql`, `rx_sr_*.sql` (values must NOT change)
- Modify Go pins: `ennam.kg.go/internal/intel/filedata/golden_070_return_test.go` (`TestLegacyMetricsIgnoreReturnTransactions` rewritten: returns and exchange return lines REDUCE net sales), `filedata/parity_sc_070_test.go` (`TestSalesCaptureGolden`, `TestRxSplitRollup`, `TestSummaryReconciles`, `TestRxMetricsMirrorRetail`), `filedata/golden_070_rx_sc_return_test.go`, `internal/intel/landedsource/mockpos_fit_integration_test.go`, `internal/service/semantics_integration_test.go` (`TestSemanticsMatchMetrics` pairs: retail `net_sales`↔`retail.net_sales`, pharmacy `net_sales`↔`retail.net_sales_total`, `rx_revenue`↔`pharmacy.rx_net_sales_total`); golden coverage `TestGoldensCoverEverySalesMetric` gets the two new metrics
- Modify: `ennam.kg.go/scripts/landed/qa/README.md` (QA expectation $135)

**Interfaces:**
- Produces metric keys: `retail.net_sales` (v4, excludes regulated lines), `retail.net_sales_total` (v1, all lines), `pharmacy.rx_net_sales_total` (v1, Rx lines only), `retail.avg_ticket` (v4 = `retail.net_sales` ÷ completed sale transactions excluding return-only and post-voided). Population for all: `sale.status = 'completed'`, not training, not cancelled, not post-voided (`void.void_kind = 'post_void'` on `sale_id`). Return subtraction by line: `sale_line.is_return = true` lines are subtracted (data is canonical-positive), regardless of `transaction_type`.

- [ ] **Step 1: Failing goldens** (Go, in `filedata`): `TestNetSalesV4QACard` — 2 sales $100 + $60, return $25, sale $40 post-voided → `retail.net_sales` 135; `TestNetSalesV4Exchange` — exchange (sell $30, return $20 in one txn) → +10; `TestNetSalesTotalIncludesRx` — Rx line $50 + front $20 → `net_sales` 20, `net_sales_total` 70, `rx_net_sales_total` 50, and `net_sales_total = rx_net_sales_total + front_store` identity; `TestSalesCaptureIdentity` — header comment states the fixture preconditions (each refund equals the net of its returned lines, no line discount on returned lines, no returned line cancelled, no return post-voided); asserts `sc_net_sales_tlog − sr_value = retail.net_sales_total` on data containing regulated lines, and `= retail.net_sales = 400` on a 09/12-shaped fixture (sales 500, return 100); `TestAvgTicketV4`.
- [ ] **Step 2: Run** `go test ./internal/intel/filedata/ -run 'NetSales|SalesCapture|AvgTicket'` → FAIL.
- [ ] **Step 3: Implement** the SQL (keep `-- key/version/grain/dims/unit/aggregation/sample_size/requires/optional` headers; `net_sales_total` dims `[location_id, category]`, `rx_net_sales_total` dims `[location_id]`), evidence SQL listing sold and subtracted return lines, semantics, CHANGELOG; update the existing pins listed above to the new numbers with why-comments ("owner decision 2026-12-11: returns reduce net sales").
- [ ] **Step 4: Run** `go test ./internal/intel/... ./internal/service/...` (DB-backed ones with the :5433 DSNs), LAAM `PACKS_DIR=<packs> npx vitest run --project unit src/lib/intel/pack` (packs-content metric checks) → PASS; restore `landed_ai` password if landed tests ran.
- [ ] **Step 5: Commit** packs `feat(packs): net sales v4 — returns subtract, post-voids excluded; net_sales_total, rx_net_sales_total`; go `test(intel): goldens for net sales v4`.

### Task 3: Crosswalk `nrf-poslog-6.0` (standalone)

**Files:**
- Create: `ennam.kg.packs/retail/daab/crosswalks/nrf-poslog-6.0.yaml` (header comment: standalone copy of poslog-6.0 semantics for NRF-ARTS element names — fixes to poslog-6.0 must be mirrored by hand; `gross_amount` null so `sale_lines_sum_to_gross` / `gross_minus_discount_is_net` are unavailable; exchanges load as `transaction_type = sale`; no `title:`; `canonical: retail@0.7.7` now, Task 6 bumps it)
- Create: `ennam.kg.python/tests/landed_ingest/fixtures/nrf_poslog_synthetic.xml` (hand-built: same structure as Huy's file — 6 sales incl. one split tender over Credit/Debit/Check/Gift, one return linked to a sale, one PostVoid ControlTransaction linked to a sale, one exchange, one CancelFlag=true, one TrainingModeFlag=true, sensitive elements present in every listed form; values different from Huy's)
- Create: `ennam.kg.python/tests/landed_ingest/test_nrf_poslog.py`; modify `tests/landed_ingest/helpers.py` (crosswalk merge helper takes the crosswalk name — no hard-coded poslog-6.0)

**Interfaces:**
- Consumes: Task 1 `neg()`.
- Produces: crosswalk id `nrf-poslog-6.0`; blocks `sale` (no pure return), `sale_return` (`where: _has_return and not _has_sale`, `transaction_type: "=return"`, `net_amount`/`tax_amount`/`total_due` via `neg()`), all child blocks (sale_line, refund, tender, adjustment, …) declared under BOTH; status `Finished` → completed (enum_map + every text `where`, e.g. `price_override.where`); store key `RetailStoreID` in `group_key`, every `natural_key`/`ids`/ref/`location_id`; post-void `void_post_control.each: p:ControlTransaction[p:PostVoid]`, `amount: neg(p:PostVoid/p:Amount)`, `event_control.where` excludes PostVoid via scratch `_pv: exists(p:PostVoid)`; links `void.sale_id`, `sale_line.orig_sale_ref`, `refund.original_sale_id` list the 4 `TransactionLink` children in key order RetailStoreID, WorkstationID, BusinessDayDate, SequenceNumber; `has_receipt: exists(…/TransactionLink)`; reason from `p:Return/p:Reason`; `refund.item_count` counts Return lines without `@TypeCode`; tender type = `CreditDebit/@CardType` when `@TenderType='CreditDebit'` else `@TenderType`, refund tenders keep their negative sign; tax from `Total[@TotalType='TransactionTaxAmount']`; `_ignored` gets `LineItem/Tax`, `p:Sale/p:Tax/*`, `p:Return/p:Tax/*` (+ attributes); `_training: "^@TrainingModeFlag"`; `@CancelFlag=true` → status cancelled; `_not_stored`: `p:Tender/p:CreditDebit/p:{PrimaryAccountNumber,ExpirationDate,CardBrand}`, `p:Tender/p:GiftCard/p:CardNumber`, `p:Tender/p:Check/p:{BankID,AccountNumber,CheckNumber}`, `p:Tender/p:Authorization/p:{AuthorizationCode,ReferenceNumber}`, `^p:OperatorID/@OperatorName`.

- [ ] **Step 1: Failing tests** in `test_nrf_poslog.py` on the synthetic fixture: `test_record_counts` (exact counts for the fixture, written in the test header), `test_return_is_positive_canonical` (return sale + lines + refund amounts > 0), `test_exchange_stays_sale_with_return_line_positive_is_return`, `test_links` (void.sale_id and refund.original_sale_id equal the linked sales' sale_id), `test_tender_types_and_refund_tender_negative`, `test_cancel_and_training_excluded_status`, `test_no_sensitive_in_unmapped` (no listed value appears in any stored record or unmapped sample — pattern of `test_salesforce_pii.py`), `test_reupload_unchanged` (byte-different, same content → `unchanged`), `test_reconciliation_sql_on_records` (compute net/tax/total/tenders from the parsed records with the same logic as the Task 7 SQL). Opt-in `test_huy_file_matches_expectations` reads `$NRF_POSLOG_SAMPLE` (skip when unset) and asserts the Global Constraints counts and reconciliation values.
- [ ] **Step 2: Run** `uv run pytest tests/landed_ingest/test_nrf_poslog.py` → FAIL.
- [ ] **Step 3: Write the crosswalk** (`neg()` per Interfaces; Go validator must accept it: `go test ./internal/intel/ -run Crosswalk`).
- [ ] **Step 4: Run** the file + `NRF_POSLOG_SAMPLE=<Huy file> uv run pytest tests/landed_ingest/test_nrf_poslog.py -k huy` → PASS (record the counts/values in the report); full `uv run pytest tests/landed_ingest`.
- [ ] **Step 5: Commit** packs `feat(packs): nrf-poslog-6.0 crosswalk (standalone)`; python `test(landed): nrf-poslog-6.0 fixture and checks`.

### Task 4: POSLog sanitizer

**Files:**
- Create: `ennam.kg.python/scripts/landed_demo/sanitize_poslog.py`, `ennam.kg.python/scripts/landed_demo/sanitize_poslog.toml` (element/attribute list = the `_not_stored` list + `OperatorID/@OperatorName`; employee map `3830 = <synthetic employee id>` filled in Task 7; HMAC key read from env `POSLOG_PSEUDONYM_KEY`, never committed)
- Test: `ennam.kg.python/tests/landed_ingest/test_sanitize_poslog.py`

**Interfaces:**
- Produces: CLI `uv run python scripts/landed_demo/sanitize_poslog.py --in <xml> --out <xml> --config <toml>`; function `sanitize(xml_bytes: bytes, cfg: SanitizeConfig, key: bytes) -> bytes`. Mapped OperatorIDs use the table; unmapped ones become `E` + first 8 hex of HMAC-SHA256(key, id).

- [ ] **Step 1: Failing tests** on the Task 3 synthetic fixture shape (inline small XML is fine): `test_removes_every_listed_element_and_attribute`, `test_amounts_and_times_unchanged` (all numeric text and datetimes equal before/after), `test_operator_mapped_then_hmac`, `test_deterministic_bytes` (two runs identical), `test_config_driven` (adding a path to the toml removes it — no code change).
- [ ] **Step 2–4:** run → FAIL; implement (stdlib `xml.etree`, keep namespace prefixes and declaration); run → PASS + ruff.
- [ ] **Step 5: Commit** `feat(landed-demo): config-driven POSLog sanitizer`.

### Task 5: `nrf` dialect for `export_poslog.py`

**Files:**
- Modify: `ennam.kg.python/scripts/landed_demo/export_poslog.py` (`main` :572 args, `_day_key` :480, builders `build_sale` :170, `build_refund` :261, `build_post_void` :311, `_header` :118, `_original_ref` :135)
- Test: `ennam.kg.python/tests/landed_ingest/test_export_poslog.py`

**Interfaces:**
- Produces flags: `--dialect {poslog,nrf}` (default `poslog`, unchanged output), `--relabel-store PH-001=00440,PH-002=00441,PH-003=00442,PH-004=00443,PH-005=00444` (header, every original reference, `_day_key`), `--skip-date 2026-12-09` (repeatable). NRF output: elements as in Huy's file (`RetailStoreID`, `WorkstationID`, `SequenceNumber`, `BusinessDayDate`, `BeginDateTime`/`EndDateTime` with the America/New_York offset from `zoneinfo`, `OperatorID`, `RetailTransaction@TransactionStatus="Finished"`, return lines negative in ExtendedAmount/Quantity/Totals, `Return/TransactionLink`, `ControlTransaction/PostVoid/TransactionLink` without `@TypeCode`, `Tender@TenderType` + `CreditDebit/@CardType`, refund tender with the refund method, no `@RX`/`ItemAttributes`), exchanges if the source has them.

- [ ] **Step 0: Check source data** (read-only): `pharmacy_demo` has transactions for PH-001..PH-005 between 2026-09-15 and 2026-12-10, has a refund payment-method column (name it in the report), and whether exchanges exist. If the date range is missing, report NEEDS_CONTEXT.
- [ ] **Step 1: Failing tests:** `test_default_dialect_unchanged` (byte-identical to current output on the existing fixture), `test_nrf_shape_matches_reference_elements` (element/attribute names set ⊆ the reference names list in the test, derived from Huy's structure), `test_relabel_store_everywhere`, `test_skip_date`, `test_offset_uses_zoneinfo_and_keeps_business_date` (a 19:30 ET sale on 2026-10-20 has offset −04:00 and BusinessDayDate 2026-10-20; on 2026-11-20 offset −05:00), `test_return_negative_and_linked`, `test_nrf_output_ingests_with_nrf_crosswalk` (skip until Task 3 lands; then counts > 0, no coercion errors).
- [ ] **Step 2–4:** run → FAIL; implement; run → PASS + ruff.
- [ ] **Step 5: Commit** `feat(landed-demo): nrf POSLog dialect, store relabel, skip-date`.

### Task 6: Pack 0.7.8 version bump and pins

**Files:**
- Modify: `ennam.kg.packs/retail/pack.yaml`, `pharmacy/pack.yaml` (version 0.7.8), `canonical:` pins in `retail/daab/crosswalks/{poslog-6.0,mockpos-demo-1,salesforce-pos-poslog,nrf-poslog-6.0}.yaml`, `pharmacy/daab/crosswalks/poslog-6.0-rx.yaml` → `retail@0.7.8`; `CHANGELOG.md` Unreleased → `0.7.8` (params, neg(), nrf crosswalk, net sales v4, release order: deploy DAAB + worker + LAAM first)
- Modify: `ennam.kg.go/internal/intel/pack_070_test.go`, `internal/intel/crosswalk_test.go` (pins), any other pin `grep -rn "0\.7\.7"` finds in `ennam.kg.go`, `ennam.kg.python`, `LAAM/src` (LAAM reads the version from pack.yaml — confirm)

- [ ] **Step 1:** `grep -rn "0\.7\.7"` across the four repos (exclude CHANGELOG history and the LAAM 0.7.7 fixture) → list in the report.
- [ ] **Step 2:** bump; run `go test ./internal/intel/... ./internal/service/...`, `uv run pytest tests/landed_ingest`, LAAM `PACKS_DIR=<packs> npx vitest run --project unit src/lib/intel` → PASS.
- [ ] **Step 3: Old-pack check:** `git -C ennam.kg.packs archive v0.7.7 | tar -x -C <scratch>`; run the same Go and LAAM suites with `PACKS_DIR=<scratch>` → only tests that assert 0.7.8 content may fail; list them.
- [ ] **Step 4: Commit** packs `chore(packs): 0.7.8`; go `test(intel): pin retail@0.7.8`.

### Task 7: DAAB local project, catalog, history, 09/12 file, reconciliation (operations)

**Files:**
- Create: `ennam.kg.python/scripts/landed_demo/build_nrf_demo.py` (one re-runnable driver: export history with Task 5 flags, export catalogs, sanitize Huy's file with Task 4, upload through the local DAAB API in order catalog → history → 09/12), `ennam.kg.python/scripts/landed_demo/reconcile_poslog_day.sql` (M8: excludes post-voided sales via `void.sale_id`, drops their tenders, keeps refund tender signs, groups by tender type with Credit/Debit split by `@CardType`), `ennam.kg.python/scripts/landed_demo/README-nrf-demo.md` (steps, expected numbers, store/employee map)
- Generated data goes to `.superpowers/nrf-demo/` (git-ignored), never committed.

- [ ] **Step 1:** pick the synthetic employee: the PH-001 employee with the most transactions 2026-09-15..2026-12-10 → record its id in `sanitize_poslog.toml` (`3830 = <id>`).
- [ ] **Step 2:** catalogs: stores 00440–00444 (names from pharmacy_demo, tz `America/New_York`), products (incl. SKU `123456789` with a category), employees (incl. the mapped one), same relabel table.
- [ ] **Step 3:** local DAAB (API :8082): create project "AIOS POSLog Demo", enable retail + pharmacy, feed with crosswalk `nrf-poslog-6.0`; upload catalogs, history (2026-09-15..2026-12-10, `--skip-date 2026-12-09`), then sanitized 09/12 file. Re-upload the 09/12 file once → `unchanged`.
- [ ] **Step 4:** run `reconcile_poslog_day.sql` as `landed_engine` for 00440 / 2026-12-09 → exactly the Global Constraints values; run `kg_get_metrics` for `retail.net_sales`, `sc_net_sales_tlog`, `sr_value`, `sc_tax` → 400 / 500 / 100 / 32.50. Evidence for 09/12 shows names, not codes.
- [ ] **Step 5:** if a crosswalk fix is needed after upload: replay (`POST …/batches/{id}/replay`, `allow_supersede`). Restore `landed_ai` password if Go landed tests ran. Commit scripts + README: `feat(landed-demo): NRF demo driver, reconciliation SQL`.

### Task 8: Ennam Admin org + LAAM config copy (operations, needs the owner's Admin login)

**Files:**
- Create: `scripts/demo_data/laam_config/export.js` (runs in a Chrome DevTools page logged in to prod app.laam as owner.tlog; GET only; returns JSON), `scripts/demo_data/laam_config/import.js` (runs in a local LAAM page as the demo owner; idempotent upserts by name), `scripts/demo_data/laam_config/remap.mjs` + `remap.test.mjs` (`node --test`): pure function `remap(exported, idMap) -> importPayload` that rewrites agent/skill/workflow/preset/connector-slug/user ids, replaces workflow recipients with the 3 demo users, strips every email not in the demo-user list from workflow graphs.
- Export output: `.superpowers/nrf-demo/prod-config.json` (git-ignored).

**Interfaces:** copy set = I5 table in `.superpowers/sdd/2026-12-11-specs-review-2.md`: org agents + skills + links (`/api/org-items`, `/api/org-items/agent/[id]/skills`, `/api/org-items/agent/[id]/presets`), owner personal agents/skills (`/api/custom-agents`, `/api/skills`), presets + items + assignments (`/api/presets`, current published version only), workflows + graph + schedules + recipients (`/api/workflows`, `/api/workflows/schedules`), project schedule and finding actions of the tlog business project. Not copied: chats, cases, findings, preset version history, rule overrides (none exist).

- [ ] **Step 1: Failing tests** `remap.test.mjs`: `rewrites every id kind`, `replaces recipients with demo users`, `strips foreign emails from graph text and params`, `unknown id fails loudly` (throws naming the id), `idempotent` (remap twice = once).
- [ ] **Step 2:** implement `remap.mjs`, `export.js`, `import.js`; `node --test scripts/demo_data/laam_config` → PASS. Commit `feat(demo): LAAM config export/remap/import scripts`.
- [ ] **Step 3 (controller, browser):** export from prod (owner.tlog) → JSON; check it contains no secrets.
- [ ] **Step 4 (owner logs in to Admin :3200 when asked):** pre-flight env (Admin: `DAAB_API_URL`, `DAAB_MCP_URL`, `DAAB_ADMIN_KEY` present; LAAM: `MCP_HOST_ALLOWLIST`, `CONNECTOR_KEY` present — check names only); create org "AIOS POSLog Demo Co", unlimited tokens, attach DAAB project from Task 7, invite the 3 users; re-open "Pharmacy T-log Demo Co" and confirm unchanged.
- [ ] **Step 5:** LAAM local: business project on the org's connector slug, tz America/New_York, as-of 2026-12-09, scopes (member → 00440); run `import.js`; Owner Home = all 9 widgets on (by hand), admin/member default.

### Task 9: Demo flow E2E (Chrome DevTools) and card note draft

- [ ] **Step 1:** as owner.poslog: Settings → business project → "Ngưỡng cảnh báo" → store 00440 → RET-VOID-002 `min_count = 1` (`min_amount` default) → Run analysis.
- [ ] **Step 2:** Home shows the post-void finding for 00440 on 2026-12-09, value 106.50, sample 1, "Ngưỡng: Số lần huỷ trong ngày: 1 · Chỉnh"; open → Create incident case → draft packet shows the frozen threshold; Home revenue for 09/12 = $400; Chat "net sales 00440 on Dec 9" → $400.
- [ ] **Step 2b:** as member.poslog: sees only 00440, no "Chỉnh", case actions per role.
- [ ] **Step 3:** confirm "Pharmacy T-log Demo Co" Home/settings unchanged.
- [ ] **Step 4:** write `.superpowers/nrf-demo/card-note.md` (vi, for the owner to post): environment/build, reconciliation table with the SQL, "history is synthetic", tax note ($32.50 on Home vs $26 reconciliation), `rx_*` empty on this demo, questions for Huy (CancelFlag/TrainingMode exclusion, unlinked returns), what is left for server rollout. Do not post.
