# Deploy checklist: post-void receipts and kg_find_record

Spec: `docs/superpowers/specs/2026-12-08-post-void-receipt-design.md`. Ships on branch `task/improve_by_feedback_19112026`.

- Deploy only when the owner gives the go. Deploys go main → `deploy-*` branches.
- Order matters. Landed mappings are frozen at approval, and an old bridge image does not have `kg_find_record`.
- `kg_find_record` on live (database) sources needs PostgreSQL; the intel dialect is Postgres only.

## Order

1. **Landed migration 000008 (BEFORE the kg-server deploy).** Run `make landed-migrate` as `landed_maintenance` in a quiet window. It adds `landed_record.receipt_number_key` and its index: the table is rewritten and ingest writes are blocked while the index builds (no `CONCURRENTLY` on a partitioned table). Local measurement: 1.8 s for 159k rows / 198 MB; time it against prod's row count first. The engine picks the column up within 2 minutes; the AI views (free questions) only after the next DAAB restart. Rollback: prefer leaving 000008 in place (additive; DAAB works with or without it). If `000008 down` is unavoidable, restart DAAB AFTER it (the engine caches the column flag for the process life; the CASCADE drops the AI views until SyncAIViews rebuilds them).
2. **Packs v0.7.5.** Tag `v0.7.5` (check `grep -rn "@0.7.4"` is clean in packs and `ennam.kg.go/internal/intel` first). Deploy the worker and pack-registry so ingest extracts the new fields (`receipt_number`, `void_id`, `tax_amount`, `refund.receipt_number`). 0.7.5 is still untagged and now also carries `refund.receipt_number` while the crosswalk versions (poslog-6.0 1.4.0, mockpos 1.1.0) were not bumped: any environment that already loaded those crosswalks (including local dev) must restart kg-server and the worker so the pack registry reloads.
3. **kg-server.** Deploy kg-server with the optional-void fix. Without it a landed project with an approved but empty `void` entity answers 500 on every `kg_get_record`.
4. **kg-bridge.** Rebuild and deploy kg-bridge. The old bridge image lacks `kg_find_record`.
5. **Re-approve mappings.** Run `POST /projects/{id}/mapping/landed-autofill` on every prod landed project (landed mappings are frozen at approval, so older ones lack the new fields).
6. **Replay data.** Admin replay (`allow_supersede`) of every batch, so stored data gets `receipt_number` / `void_id` / `tax_amount` / `refund.receipt_number`. Run it right after the pack deploy. Until the replay finishes, refund numbers find nothing (the answer is empty with the no-match note, not `unavailable`). The definitive "does not exist" note appears only after every record of every searched part has a number, so it needs the replay to be complete.
7. **LAAM.** Deploy LAAM, then set `INTEL_DIRECT_QUERY_TOOLS=kg_query_datasource,kg_query_datasource_status,kg_find_record,kg_get_record` (`kg_get_record` lets a store manager open a row `kg_find_record` found) (plus `LANDED_FREE_QUESTIONS=1` for store-limited users) and restart. Only after steps 3 and 4 are live. The LAAM build must include the empty-result deferral (LAAM commits 97863a72, 8e913756).
8. **Gates before release:**
   - `EXPLAIN ANALYZE` of the three find queries (sale, void, refund) as `landed_engine` on T-log data (pg15).
   - Run the landed-DB Go tests (`KG_TEST_LANDED_URL`) and the Python DB suites; both are skipped or red without those databases.
   - Store-limited user chat E2E: PH-001 sees no store-001 rows.
   - A receipt on a landed project with zero voids opens (fix for the optional void).
9. **Verify on live LAAM:**
   - "hoá đơn <n>" and "giao dịch <post-void n>" answer without a clarification question.
   - A receipt drawer opens from a result row.
   - Refund `RTX-000187` finds and opens the refund receipt.
   - An exchange number shows the exchange sale and its refund (two rows).
   - Store-limited E2E for a refund number (store manager): finds only own-store refunds and can open them with `kg_get_record`.
   - A normal metric question is unchanged.
   - Owner asks a made-up UPPER-CASE number on fully replayed landed data: the answer is "does not exist" after one tool call (no `kg_query_datasource`).
   - The same number in lower case, or with a store filter: the hedged note (it may not be loaded yet / search again without the filter).
   - Store manager on a project with a source database: no `kg_query_datasource` after a store-limited miss.
