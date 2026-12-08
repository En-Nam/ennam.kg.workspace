# Deploy checklist: post-void receipts and kg_find_record

Spec: `docs/superpowers/specs/2026-12-08-post-void-receipt-design.md`. Ships on branch `task/improve_by_feedback_19112026`.

- Deploy only when the owner gives the go. Deploys go main → `deploy-*` branches.
- Order matters. Landed mappings are frozen at approval, and an old bridge image does not have `kg_find_record`.
- `kg_find_record` on live (database) sources needs PostgreSQL; the intel dialect is Postgres only.

## Order

1. **Packs v0.7.5.** Tag `v0.7.5` (check `grep -rn "@0.7.4"` is clean in packs and `ennam.kg.go/internal/intel` first). Deploy the worker and pack-registry so ingest extracts the new fields (`receipt_number`, `void_id`, `tax_amount`).
2. **kg-server.** Deploy kg-server with the optional-void fix. Without it a landed project with an approved but empty `void` entity answers 500 on every `kg_get_record`.
3. **kg-bridge.** Rebuild and deploy kg-bridge. The old bridge image lacks `kg_find_record`.
4. **Re-approve mappings.** Run `POST /projects/{id}/mapping/landed-autofill` on every prod landed project (landed mappings are frozen at approval, so older ones lack the new fields).
5. **Replay data.** Admin replay (`allow_supersede`) of every batch, so stored data gets `receipt_number` / `void_id` / `tax_amount`. Without it a find answers empty (not `unavailable`).
6. **LAAM.** Deploy LAAM, then add `kg_find_record` to `INTEL_DIRECT_QUERY_TOOLS` (plus `LANDED_FREE_QUESTIONS=1` for store-limited users) and restart. Only after steps 2 and 3 are live.
7. **Gates before release:**
   - `EXPLAIN ANALYZE` of the two find queries as `landed_engine` on T-log data (pg15).
   - Store-limited user chat E2E: PH-001 sees no store-001 rows.
   - A receipt on a landed project with zero voids opens (fix for the optional void).
8. **Verify on live LAAM:**
   - "hoá đơn <n>" and "giao dịch <post-void n>" answer without a clarification question.
   - A receipt drawer opens from a result row.
   - A normal metric question is unchanged.
