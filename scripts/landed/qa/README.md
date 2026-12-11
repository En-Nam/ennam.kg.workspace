# QA fixtures (synthetic, local only)

## post-void: store `QA-001` "QA Store"

One synthetic store-day for exercising the incident case (RET-VOID-002, post-void + refund). Never load it into a
shared demo or prod project: it adds a store.

Day `poslog/QA-001/2026-12-09.xml` (store QA-001, register REG-01, employee EMP-QA01):

| Txn | What | Amount |
|-----|------|--------|
| TXN-QA-0001 | sale A (credit card) | 100.00 |
| TXN-QA-0002 | sale B (cash) | 60.00 |
| RTX-QA-0001 | return, linked to A (OriginalTransaction) | 25.00 |
| TXN-QA-0003 | sale C (debit card) | 40.00 |
| VOID-QA-0001 | PostVoid of C, reason "Price dispute", same day | 40.00 |

Expected in DAAB (pack retail >= 0.7.7): `retail.post_void_count` for QA-001 = value 40, sample_size 1; the evidence
call returns one row with `amount` 40. `retail.net_sales` is 135 (A + B - the 25 return; the post-voided sale C is out)
with pack >= 0.7.8 (net sales v4: returns reduce net sales, owner decision 2026-12-11); it was 160 on 0.7.7, which did
not subtract the return. `retail.avg_ticket` is 67.50 (135 over the 2 sales A and B).

The pipeline's as-of day moves with the data and the clock (DAAB `as_of` was 2026-12-09 when this was written).
RET-VOID-002 has `window_days: 1`, so the XML day must equal the as-of day: if it differs, rename the file and replace
the date inside it.

### Load

`master/` holds the full demo master lists (location, product, employee) plus the QA rows. A master upload REPLACES
the entity's rows, so a QA-only list would delete the demo stores; keep the full lists.

```
set -a; . ./.env; set +a
DEMO_DATA_DIR=$PWD/scripts/landed/qa/post-void DAAB_URL=http://localhost:8082 \
DAAB_API_KEY=$KG_API_KEY PROJECT_ID=<local pharmacy demo project> \
uv run --project ennam.kg.python python scripts/landed/load-demo-data.py \
  --poslog-dir poslog --from 2026-12-09 --to 2026-12-09
```

The project must run packs >= 0.7.7 (`POST /api/v1/admin/packs/reload` after updating the packs checkout, then
recalculate the day).

### LAAM override (lowers RET-VOID-002 for QA-001 only)

The pack default is `sample_size >= 2 or value >= 200`. LAAM has no API for overrides; insert the row into the local
LAAM database (container `laam-postgres`, host port 5500, DB `laam`). Find the LAAM project id first
(`select id, name, "daabProjectId" from business_project;`, the row whose `daabProjectId` is the DAAB project):

```
docker exec -i laam-postgres sh -c 'psql -U "$POSTGRES_USER" -d laam' <<'SQL'
INSERT INTO rule_override ("id","projectId","targetKey","scope","scopeKey","value")
VALUES (gen_random_uuid()::text, '<LAAM project id>', 'RET-VOID-002',
        '{"location_id":"QA-001"}', 'location:QA-001', '{"condition":"sample_size >= 1"}')
ON CONFLICT ("projectId","targetKey","scopeKey") DO UPDATE SET value = EXCLUDED.value, "updatedAt" = now();
SQL
```

### Run the analysis (local)

1. LAAM must know `mode: case` actions (packs 0.7.7). A stale `laam-app:latest` image rejects them
   ("create_case.mode: expected task|draft_task"). Rebuild and recreate:
   `cd LAAM && docker build -t laam-app:latest . && docker compose up -d --no-build --force-recreate app`
   (wait for the container to be healthy).
2. Queue a run and poke the tick endpoint (the secret is in the container env):
```
docker exec -i laam-postgres sh -c 'psql -U "$POSTGRES_USER" -d laam' <<'SQL'
INSERT INTO analysis_run ("id","businessProjectId","trigger","status")
VALUES ('qa-run-postvoid-1','<LAAM project id>','manual','queued');
SQL
docker exec laam-v2-app sh -c 'wget -qO- -T 600 --post-data="" --header="x-workflow-tick-secret: $WORKFLOW_TICK_SECRET" http://127.0.0.1:3000/api/workflows/tick'
```
   Use a new run id each time. The response shows `"analysis":{"executed":1,"failed":0}`; a failed run has its
   reason in `analysis_run.error`.
3. Expect exactly one RET-VOID-002 finding for QA-001 (value 40, sample 1) and no new findings on PH-001..005.

### Notes

- Masters come from `.superpowers/sdd/2026-11-11-pos-data-model-tlog-landed/e2e-data/master/` (location, product,
  employee). To regenerate: copy those and append the QA rows (`QA-001,QA Store,TX,America/Chicago,2026-01-01,active`
  and `EMP-QA01,QA-001,Cashier`). `target.csv` is not uploaded, so targets stay as they are.
- The return has no refund tender line: the crosswalk builds the refund from its lines (same as the generator).
- The cashier EMP-QA01 is also the post-void supervisor; a distinct approver (e.g. EMP-QA02) would be more
  realistic but is not needed for RET-VOID-002.
- Alternative to redating the XML: set `business_project."asOfOverride"` in LAAM (affects the whole project).
- The first local attempt loaded the same store on 2026-12-08; those QA-001 rows (and their metric values) remain in
  the local project and are harmless to a 12-09 as-of run.
