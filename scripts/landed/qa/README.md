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
call returns one row with `amount` 40. `retail.net_sales` is 160 (A + B): the metric excludes returns and the
post-voided sale C, it does not subtract the 25 return.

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

The pack default is `sample_size >= 2 or value >= 200`. Insert into LAAM's `rule_override`:

```
targetKey = 'RET-VOID-002', scope = {"location_id":"QA-001"}, scopeKey = 'location:QA-001',
value = {"condition":"sample_size >= 1"}
```

Then run an analysis: exactly one RET-VOID-002 finding for QA-001 (value 40, sample 1).
