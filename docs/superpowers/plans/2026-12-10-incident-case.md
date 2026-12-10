# Incident Cases (post-void + refund) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a post-void or refund finding, a manager selects transactions, creates one internal incident case, reviews it, writes a police report (human narrative, AI only suggests), and exports one hashed PDF for manual filing.

**Architecture:** A new retail pack rule `RET-VOID-002` (+ `create_case` pack actions) feeds LAAM findings. In LAAM one case service (`src/lib/intel/cases/*`) owns every write; three entry points call it: the Review items bulk action (`mode: case`), a finding-action workflow write hook (`case_create`), and later chat. Cases have their own tables, a status machine, a case-scoped media route and a server-built PDF stored privately in S3.

**Tech Stack:** Next.js 16 / React 19 / TypeScript, Drizzle + Postgres, Vitest (unit + `*.int.test.ts`), pdf-lib + @pdf-lib/fontkit (new), Noto Sans fonts (new), retail pack SQL/YAML, Go tests in `ennam.kg.go/internal/intel`.

**Spec:** `docs/superpowers/specs/2026-12-10-incident-case-design.md` (§8 overrides earlier sections).

**Repos / branch:** `ennam.kg.packs` and `LAAM` (both nested git repos — use `git -C <repo>`), branch `task/improve_by_feedback_19112026`. Ship order: LAAM (Tasks 1, 4–16) before the pack tag (Task 2).

## Global Constraints

- LAAM code comments and commit messages in English; every user string through i18n with vi + en + zh.
- DB changes only via `npm run db:generate` (next migration `0064_*`); never `db:push`.
- Every new HTTP handler gets a `src/test/route-inventory.ts` entry and isolation case ids in `src/test/isolation/cases.ts`.
- Nothing in a case, its report or its export may be sent outside LAAM (no connector, mail, chat send).
- No AI text enters the narrative or the PDF. AI output is suggestions only, shown beside the editor.
- Staff appear only as codes (`employee_id`), never names. Suspected loss is always labelled unverified.
- Snapshots and PDF drop customer identifiers, loyalty ids and card/account numbers.
- Export never marks a case filed; only "Record filing" does (and it closes the case with reason `filed`).
- Case visibility: org owner/admin; `store_manager` whose scope includes the case location; `regional_manager` whose scope includes it (read-only); the creator while they keep project scope. Everyone else gets 404.
- Manage (move status, edit report, export, record filing, close): org owner/admin and the `store_manager` of the case location. Reopen: owner/admin only.
- One case = exactly one location (`finding.locationIds.length === 1`).
- Pack version `0.7.6` → `0.7.7` (retail + pharmacy), all pins moved together.
- Bash runs zsh: write refspecs as `"${B}:refs/heads/x"`.

## Review Focus

- **Double click / network retry on Create** → still exactly one case (idempotency key + unique index). Sequential and parallel same-key tests in Task 6.
- **The same refund listed under two refund findings** → second case is refused with the holding case's ref (overlap is project-wide). Test in Task 6.
- **Vietnamese diacritics and Chinese characters in store names, notes and narrative** → render correctly in the PDF, not as boxes/garbled. Test in Task 13.
- **A member guessing a case id or case-media id from another store or org** → 404, never data. Isolation cases in Tasks 8 and 9.
- **A T-log re-upload changes a selected row after review** → the move to Ready to export (or export) sends the case back to In review. Test in Task 7.

---

### Task 1: LAAM accepts the new pack shapes (`mode: case`, item kind `void`)

**Files:**
- Modify: `LAAM/src/lib/intel/pack/schema.ts:52` (mode enum)
- Modify: `LAAM/src/lib/intel/actions/items.ts:2,6-12,65` (ItemKind, ITEM_KEY_COLUMNS, DATE_COLUMNS)
- Modify: `LAAM/src/db/schema.ts:1497` (`taskItems.itemKind` $type)
- Modify: `LAAM/src/app/api/intel/findings/[id]/tasks/route.ts:21`, `LAAM/src/app/api/intel/findings/[id]/workflow-actions/route.ts:9` (zod item kind enum)
- Modify: `LAAM/src/lib/intel/finding-actions.ts:70-72` (deny `mode === "case"`)
- Modify: `LAAM/src/components/intel/detail/TakeActionMenu.tsx:16-21` (group `case`), `LAAM/src/i18n/dictionaries/intel.ts` (`intel.take.group.case`)
- Test: `LAAM/src/lib/intel/pack/schema.test.ts`, `LAAM/src/lib/intel/actions/items.test.ts`, `LAAM/src/lib/intel/finding-actions.int.test.ts`, `LAAM/src/components/intel/detail/TakeAction.test.tsx`

**Interfaces:**
- Produces: `ItemKind = "sale" | "refund" | "row" | "void"`; `ITEM_KEY_COLUMNS` starts with `{ column: "refund_id", kind: "refund" }, { column: "void_id", kind: "void" }`, then the existing sale/product/employee entries; `DATE_COLUMNS = ["voided_at", "sold_at", "refunded_at", "business_date", "created_at"]`; pack `mode: "task" | "draft_task" | "case"`; `MenuGroupKey = "task" | "draft" | "case" | "workflow"`.

- [ ] **Step 1: Write failing tests**
  - `schema.test.ts`: `it("accepts mode: case on a bulk action")` parses an action `{ key: "create_case", mode: "case", scope: "bulk", action_type: "investigate", label: {en,vi}, ... }` → success.
  - `items.test.ts`: `itemKeyOf(["void_id","sale_id","amount"], ["V1","S1",40])` → `{ kind: "void", id: "V1" }`; `itemSummary` on a row with both `voided_at` and `sold_at` dates by `voided_at`.
  - `finding-actions.int.test.ts`: `it("refuses to turn a mode:case action into a task")` — stub pack with a `create_case` (`mode: case`) action; `executeCreateTask(..., actionKey: "create_case")` → `{ ok: false, denial: "action_unavailable" }` and no `task` row.
  - `TakeAction.test.tsx`: `groupMenu` puts a `mode: case` pack action in group `case`, rendered after `draft`, before `workflow`.
- [ ] **Step 2: Run** `cd LAAM && npx vitest run --project unit src/lib/intel/pack/schema.test.ts src/lib/intel/actions/items.test.ts src/components/intel/detail/TakeAction.test.tsx` and `npx vitest run --project integration src/lib/intel/finding-actions.int.test.ts` → the new tests FAIL.
- [ ] **Step 3: Implement** the listed changes (no migration: `itemKind` is a text column; only the TS `$type` widens). Group label i18n: vi "Hồ sơ vụ việc", en "Incident case", zh "事件案例".
- [ ] **Step 4: Run** the same commands + `npx tsc --noEmit -p .` → PASS / exit 0.
- [ ] **Step 5: Commit** `git -C LAAM commit -m "feat(intel): accept mode:case pack actions and void items"`

### Task 2: Pack — post-void metric, evidence, RET-VOID-002, `create_case` actions, version 0.7.7

**Files:**
- Create: `ennam.kg.packs/retail/daab/metrics/post_void_count.sql`, `ennam.kg.packs/retail/daab/evidence/post_void_count.sql`
- Modify: `ennam.kg.packs/retail/laam/rules.yaml` (add RET-VOID-002 after RET-VOID-001; add `create_case` to RET-REF-001/002/004)
- Modify: `ennam.kg.packs/retail/pack.yaml`, `ennam.kg.packs/pharmacy/pack.yaml` (`version: 0.7.7`); crosswalks `retail/daab/crosswalks/{mockpos-demo-1,poslog-6.0,salesforce-pos-poslog}.yaml`, `pharmacy/daab/crosswalks/poslog-6.0-rx.yaml` (`canonical: …@0.7.7`)
- Modify: `ennam.kg.go/internal/intel/realpacks_test.go:33` (`{"retail", 47, 29}, {"pharmacy", 72, 35}`), `pack_070_test.go:75-76,168-169` (`"0.7.7"` + history line), `crosswalk_test.go:30,50`
- Modify: `LAAM/src/lib/intel/pack/packs-content.test.ts:26,34` (`BETA_RULES` += `RET-VOID-002`; `PROVISIONAL` is a map rule id → condition: add `"RET-VOID-002": "sample_size >= 2 or value >= 100"`)
- Modify: `ennam.kg.packs/CHANGELOG.md` (0.7.7 entry) and the version comment lines in the 4 crosswalk headers

**Interfaces:**
- Produces: metric key `retail.post_void_count` (grain day, dims `[location_id]`, unit `currency`, `aggregation: additive`, `sample_size: post-voids`, `requires: [void, sale]`) returning `location_id, period_date, SUM(amount) AS value` (voided value), `COUNT(*) AS sample_size` (post-voids) — the shape of `manual_override_count.sql`. Rule expressions may only use `value, compare_value, numerator, denominator, sample_size` (`LAAM/src/lib/intel/pack/schema.ts:23`); additive metrics have null numerator/denominator. Evidence columns, in order: `void_id, sale_id, voided_at, location_id, terminal_id, employee_id, amount, amount AS _impact, reason_code, original_sold_at, original_receipt_number, _source_ref`, filtered `void_kind = 'post_void'`, returns excluded, `:from/:to`, `:dim_location_id`, ordered `amount DESC, voided_at`.
- Produces: rule `RET-VOID-002` — name "Post-voids above threshold" (vi "Huỷ sau thanh toán vượt ngưỡng"), `metric: retail.post_void_count`, `dims: [location_id]`, `window_days: 1`, `compare: none`, `min_sample: 1`, `condition: "sample_size >= 2 or value >= 100"` (pack default; the QA store lowers it with a location override, Task 3), `threshold_status: provisional`, `threshold_note: "Demo default — not in request; pending customer confirmation"` (exact text — `packs-content.test.ts:113`), `impact: "value"`, `impact_unit: currency`, `recommended_action: review`, `default_owner_role: store_manager`, `cooldown_days: 1`, actions `review_transactions` (task, scope both, as in RET-REF-001) and `create_case`.
- Produces: action block reused on all four rules:
  `{ key: create_case, label: {en: "Create incident case", vi: "Tạo hồ sơ vụ việc"}, action_type: investigate, icon: flag, color: red, scope: bulk, mode: case, approval_required: false }`.

- [ ] **Step 0: Measure the default** on `.superpowers/sdd/2026-11-11-pos-data-model-tlog-landed/e2e-data/poslog-12m-risk` (≈70 post-voids/store/year, max 2–3/day): count store-days where `sample_size >= 2 or value >= 100`; target < 5% of store-days. Adjust the two numbers (and the PROVISIONAL map entry) if not; record the measured % in the commit message.
- [ ] **Step 1: Write the metric + evidence SQL and the rule** (header format as `daab/metrics/void_rate.sql`; evidence header `-- key: retail.post_void_count`).
- [ ] **Step 2: Move pins** (pack.yaml ×2, crosswalks ×4, Go tests ×3, LAAM packs-content test).
- [ ] **Step 3: Run** `cd ennam.kg.go && PACKS_DIR=$PWD/../ennam.kg.packs go test ./internal/intel/` → PASS; `cd LAAM && npx vitest run --project unit src/lib/intel/pack/` → PASS (requires Task 1 merged in LAAM).
- [ ] **Step 4: Commit** in each repo: packs `feat(retail): RET-VOID-002 post-void rule + create_case actions (0.7.7)`; go `test(intel): pin packs 0.7.7`; LAAM `test(intel): RET-VOID-002 in pack content`.
- [ ] **Step 5: Do NOT tag** `v0.7.7` until LAAM with Task 1 is deployed (Task 16).

### Task 3: QA store-day (synthetic) on a dedicated QA store, local only

**Files:**
- Create: `scripts/landed/qa/post-void/master/*.csv` (same files/columns as the demo `master/` dir, containing only one store row `QA-001` "QA Store" plus the products used) and `scripts/landed/qa/post-void/poslog/QA-001/<DAY>.xml` (workspace repo)
- Create: `scripts/landed/qa/README.md`

**Interfaces:**
- Produces: a dedicated store `QA-001` in the **local** demo project only (never the shared demo/prod project), so the demo stores' numbers stay untouched. `<DAY>` = the project's current last data day (the as-of day the pipeline uses, `LAAM/src/lib/intel/pipeline.ts:136-141`), so RET-VOID-002 (`window_days: 1`) evaluates it. The day holds exactly: sale A $100, sale B $60, return $25 linked to A, sale C $40 fully post-voided (`TypeCode="PostVoid"`, ReasonCode "Price dispute", OriginalTransaction = C, same day), tenders for each. Expected for QA-001: net sales **$135**, `sample_size` 1, `value` 40.
- Produces: a LAAM project override for location `QA-001` lowering RET-VOID-002 to `sample_size >= 1` (existing overrides, `LAAM/src/lib/intel/overrides.ts`) — exercises the card's "configurable threshold".

- [ ] **Step 1: Write the master CSVs and the XML** (namespace/shape from `poslog-12m-risk` files and `ennam.kg.python/scripts/landed_demo/export_poslog.py` `build_post_void`).
- [ ] **Step 2: Load locally** with the script's real interface (read `scripts/landed/load-demo-data.py:30-60` first): `DEMO_DATA_DIR=scripts/landed/qa/post-void DAAB_URL=http://localhost:8082 DAAB_API_KEY=… PROJECT_ID=<local demo project> python3 scripts/landed/load-demo-data.py --poslog-dir poslog --from <DAY> --to <DAY>` → batches accepted.
- [ ] **Step 3: Verify in DAAB**: QA-001 net sales on `<DAY>` = 135.00; `retail.post_void_count` for QA-001 = value 40, sample_size 1; evidence returns one row with `amount = 40`.
- [ ] **Step 4: Add the QA-001 override and run analysis** (packs 0.7.7 loaded locally): one RET-VOID-002 finding for QA-001 with one evidence item; no new findings on PH-001..005 caused by the QA load.
- [ ] **Step 5: Commit** `chore(qa): synthetic post-void QA store-day` (add only these files).

### Task 4: Case tables (migration 0064)

**Files:**
- Modify: `LAAM/src/db/schema.ts` (new tables after `evidenceMedia`)
- Create: `LAAM/drizzle/0064_*.sql` + snapshot (generated)
- Create: `LAAM/src/lib/intel/cases/types.ts`
- Test: `LAAM/src/lib/intel/cases/schema.int.test.ts`

**Interfaces:**
- Produces tables (all `projectId` FK `businessProjects` cascade; ids `text` uuid default):
  - `incident_case`: `id, orgId, projectId, ref` (unique `(orgId, ref)`), `findingId` (FK finding, set null), `ruleId, ruleVersion int, packVersion, analysisRunId` (plain text, no FK), `evidenceRefs jsonb`, `locationId, incidentAt timestamp` (earliest `voided_at`/`refunded_at`/`sold_at` of the selected items), `timezone` (project timezone), `ownerUserId` (FK users set null; defaults to the creator), `status` (`CaseStatus`), `closeReason` (nullable `CloseReason`), `evidenceHash, reviewedEvidenceHash` (nullable), `idempotencyKey` (unique `(projectId, idempotencyKey)`), `createdBy` (FK users set null), `reviewedBy, reviewedAt`, `createdAt, updatedAt`.
  - `incident_case_item`: `id uuid, projectId, caseId` (FK cascade), `itemKind, itemId, label, row jsonb` (`{columns, lines}` minimised), `linkedContext jsonb` nullable, `active boolean default true`, `createdAt`; **partial unique index** `(projectId, itemKind, itemId) WHERE active` (raw SQL in the generated migration via drizzle `uniqueIndex(...).on(...).where(sql\`"active"\`)`).
  - `incident_case_note`: `id, caseId, authorId, body text, createdAt`.
  - `incident_case_report`: `caseId` PK, `narrative text default ''`, `excludedEvidence jsonb` (string[] of media/item ids), `version int default 1`, `updatedBy, updatedAt`.
  - `incident_case_export`: `id, caseId, version int, s3Key, sha256, byteLength int, reportVersion int, evidenceHash, exportedBy, exportedAt`; unique `(caseId, version)`.
  - `incident_case_filing`: `id, caseId, agency, submittedAt date, reference, recordedBy, recordedAt`.
  - `incident_case_event`: `id, caseId, actorId, type` (`CaseEventType`), `payload jsonb`, `createdAt`; index `(caseId, createdAt)`.
  - `incident_case_counter`: `orgId` PK, `year int`, `next int` — bumped with `INSERT … ON CONFLICT ("orgId") DO UPDATE SET next = CASE WHEN counter.year = EXCLUDED.year THEN counter.next + 1 ELSE 1 END, year = EXCLUDED.year RETURNING next` (race-free first case and year rollover).
- Produces `types.ts`: `CaseStatus = "draft" | "in_review" | "ready_to_export" | "exported" | "closed"`; `CloseReason = "filed" | "no_further_action" | "duplicate"`; `CaseEventType = "created" | "items_added" | "status" | "closed" | "reopened" | "note" | "report_saved" | "exported" | "filing" | "ai_check" | "evidence_changed"`; `CaseSource = "review_items" | "workflow" | "chat"`. Also `CaseItemView = { kind: ItemKind; id: string; label: string; columns: string[]; lines: unknown[][]; linkedContext: { kind: "sale"; id: string; label: string } | null }` (the shape Tasks 5, 11, 13 read).

- [ ] **Step 1: Write failing int test** `schema.int.test.ts`: inserting two active items with the same `(projectId, itemKind, itemId)` throws a unique violation; the same pair with the first `active=false` succeeds.
- [ ] **Step 2: Run** `npx vitest run --project integration src/lib/intel/cases/schema.int.test.ts` → FAIL (tables missing).
- [ ] **Step 3: Add tables + `npm run db:generate`**; check the SQL has the `WHERE "active"` partial index; run `npm run db:generate` again → "No schema changes".
- [ ] **Step 4: Run** the int test → PASS.
- [ ] **Step 5: Commit** `feat(cases): incident case tables (migration 0064)`.

### Task 5: Snapshot, facts and evidence hash (pure)

**Files:**
- Create: `LAAM/src/lib/intel/cases/snapshot.ts`
- Test: `LAAM/src/lib/intel/cases/snapshot.test.ts`

**Interfaces:**
- Consumes: `EvidenceItemHit` (`records.ts`), `ItemRef`.
- Produces:
  - `export const DROPPED_COLUMN = /customer|loyalty|card|account|email|phone/i;`
  - `export function minimiseItem(hit: EvidenceItemHit): { label: string; columns: string[]; lines: unknown[][] }` — drops matching columns (keeps `employee_id`).
  - `export function linkedContextOf(kind: ItemKind, columns: string[], line: unknown[]): { kind: "sale"; id: string; label: string } | null` — void → its `sale_id`; refund → its `original_sale_id`; else null.
  - `export function evidenceHash(items: { kind: ItemKind; id: string; columns: string[]; lines: unknown[][] }[]): string` — SHA-256 hex over a canonical JSON (items sorted by `kind:id`, columns sorted with their values, numbers as fixed strings, strings NFC-normalised), **excluding `_source_ref` and any column starting with `_` except `_impact`** (a replay may change source refs without changing the record).
  - `export type Fact = { key: "time" | "store" | "register" | "amount" | "reason" | "original" | "employee_code"; itemId: string; value: string }`
  - `export function caseFacts(items: CaseItemView[], tz: string): Fact[]` and `export function suspectedLoss(items: CaseItemView[]): number` (per line `_impact` if present else `amount`; never both).

- [ ] **Step 1: Write failing tests**: `minimiseItem` removes `customer_id`, `card_number`, keeps `employee_id`; `linkedContextOf("void", ["void_id","sale_id"], ["V1","S9"])` → `{kind:"sale", id:"S9", …}`; `evidenceHash` is identical for the same rows in different order, unchanged when only `_source_ref` differs, and changes when `amount` 40 → 41; `suspectedLoss` of the QA post-void = 40.
- [ ] **Step 2: Run** `npx vitest run --project unit src/lib/intel/cases/snapshot.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(cases): snapshot minimisation, facts and evidence hash`.

### Task 6: Case service — create and add items

**Files:**
- Create: `LAAM/src/lib/intel/cases/service.ts`, `LAAM/src/lib/intel/cases/access.ts`
- Test: `LAAM/src/lib/intel/cases/service.int.test.ts`, `LAAM/src/lib/intel/cases/access.int.test.ts`

**Interfaces:**
- Consumes: `ActingScope`, `loadFindingMenu`, `findAction`, `readableEvidenceRefs`, `providerForProject`, `findingEvidenceItems` (as in `finding-actions.ts` L69-87), Task 5 helpers, Task 4 tables, `auditLog`.
- Produces (`service.ts`):
  - `export type CaseDenial = "forbidden" | "action_unavailable" | "empty_selection" | "multi_location" | "items_not_in_evidence" | "items_in_open_case" | "not_found" | "bad_status";`
  - `export type CaseOutcome<T> = { ok: true; value: T } | { ok: false; denial: Exclude<CaseDenial, "items_in_open_case" | "items_not_in_evidence"> } | { ok: false; denial: "items_not_in_evidence"; items: ItemRef[] } | { ok: false; denial: "items_in_open_case"; caseId: string; caseRef: string; items: ItemRef[] };`
  - `export async function createIncidentCase(s: ActingScope, input: { actionKey: string | null; items: ItemRef[]; idempotencyKey: string; source: CaseSource }): Promise<CaseOutcome<{ caseId: string; ref: string; created: boolean }>>` — `actionKey` null only for the workflow/chat hook (they pass their own authorisation); for review_items the action must be a `mode: case` pack action available to the user.
  - `export async function addItemsToCase(s: ActingScope, caseId: string, items: ItemRef[]): Promise<CaseOutcome<{ added: number }>>` — case must be visible+manageable, same finding, status draft/in_review.
  - Idempotency lookup is scoped to `(projectId, idempotencyKey, createdBy, findingId)`; a different creator/finding with the same key → `bad_status`.
  - Order inside create: idempotency lookup → validate (empty, one location, action, evidence) → one transaction: bump counter (`UPDATE incident_case_counter … RETURNING`, insert if missing; ref `INC-${year}-${next.padStart(4,"0")}`), insert case (status `draft`, trace values copied from the finding), insert items (item unique violation aborts the transaction: after rollback, look up the active holding case and return `items_in_open_case`; an `idempotencyKey` unique violation → re-read and return the existing case with `created: false`), insert `incident_case_report` row, event `created`, `auditLog { action: "incident_case.create", target: caseId }`.
- Produces (`access.ts`):
  - `export type CaseAccess = { caseRow: IncidentCase; canManage: boolean; canReopen: boolean; scoped: Scoped }`
  - `export async function loadCase(userId: string, caseId: string): Promise<CaseAccess | null>` (null → 404) implementing the visibility rule in Global Constraints via `user_scope` + `users.role`; "scope includes the location" is resolved with the existing `storeGrantFor` (`LAAM/src/lib/intel/access.ts:72`) — an empty `locationIds` is chain-wide only for chain-wide personas.
  - `export function visibleCasesFilter(userId: string): Promise<SQL>` for list queries.

- [ ] **Step 1: Write failing int tests** (pattern from `finding-actions.int.test.ts`: mock `packForSummary` and `providerForProject`, local `seedFinding`, `userScopes` rows):
  - `"creates one draft case with trace values and minimised items"` — ref `INC-2026-0001`, `ruleVersion`/`packVersion`/`analysisRunId` copied, item `row` has no `customer_id`, void item `linkedContext.id` = sale id, one `created` event, one audit row.
  - `"same idempotency key returns the same case"` — sequential second call `created: false`, same id, one row.
  - `"same idempotency key fired twice in parallel → one case, both calls return it"` (`Promise.all`).
  - `"viewer role cannot create a case"` → forbidden.
  - `"two concurrent creates with different keys and the same item → one case, one items_in_open_case"` (`Promise.all`).
  - `"a refund already in a case under another finding is refused with that case's ref"`.
  - `"empty selection → empty_selection"`, `"row not in evidence → items_not_in_evidence"`, `"finding with 2 locations → multi_location"`, `"store_manager of another store → forbidden"` (or 404 via guard), `"mode:task action key → action_unavailable"`.
  - `"addItemsToCase adds rows and refuses on an exported case (bad_status)"`.
  - `access.int.test.ts`: owner sees; store_manager of the location sees+manages; store_manager of another store → null; regional_manager with the location sees, cannot manage; member creator sees; creator whose scope row was deleted → null; reopen only owner/admin.
- [ ] **Step 2: Run** `npx vitest run --project integration src/lib/intel/cases/` → FAIL.
- [ ] **Step 3: Implement** `service.ts`, `access.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(cases): create/add-items service with idempotency and project-wide overlap`.

### Task 7: Status machine, notes, evidence re-check, close/reopen, filing

**Files:**
- Create: `LAAM/src/lib/intel/cases/lifecycle.ts`
- Test: `LAAM/src/lib/intel/cases/lifecycle.int.test.ts`

**Interfaces:**
- Consumes: `loadCase` (Task 6), `findingEvidenceItems`, `evidenceHash` (Task 5).
- Produces:
  - `export const TRANSITIONS: Record<CaseStatus, CaseStatus[]> = { draft: ["in_review"], in_review: ["draft", "ready_to_export"], ready_to_export: ["in_review", "exported"], exported: ["ready_to_export", "closed"], closed: ["in_review"] };` (`exported` only via Task 13 export; `closed` only via close/filing; `closed → in_review` only via reopen)
  - `export async function moveCase(userId: string, caseId: string, to: "draft" | "in_review" | "ready_to_export"): Promise<CaseOutcome<{ status: CaseStatus; evidenceChanged: boolean }>>` — `draft→in_review` by creator or manager; `→ ready_to_export` manager only, runs `recheckEvidence`; on change: status stays/returns `in_review`, event `evidence_changed`, `evidenceChanged: true`; on success sets `reviewedBy/reviewedAt/reviewedEvidenceHash`.
  - `export async function recheckEvidence(access: CaseAccess): Promise<{ changed: boolean; hash: string }>` — re-runs `findingEvidenceItems` with the case's stored `evidenceRefs` and item refs; a missing item counts as changed.
  - `export async function addNote(userId: string, caseId: string, body: string): Promise<CaseOutcome<{ noteId: string }>>` (1–4000 chars; any viewer who can manage, plus the creator).
  - `export async function closeCase(userId: string, caseId: string, reason: CloseReason, note?: string): Promise<CaseOutcome<{ status: "closed" }>>` — manager; sets items `active=false`; `duplicate` requires `note` naming the other ref.
  - `export async function reopenCase(userId: string, caseId: string, reason: string): Promise<CaseOutcome<{ status: "in_review" }>>` — owner/admin; re-activates items in one transaction; unique violation → `items_in_open_case` with the other case.
  - `export async function recordFiling(userId: string, caseId: string, f: { agency: string; submittedAt: string; reference: string }): Promise<CaseOutcome<{ status: "closed" }>>` — manager; only from `exported`; inserts filing, closes with `filed`.

- [ ] **Step 1: Write failing int tests**: legal/illegal transitions table; member creator can submit but not approve; approve with unchanged evidence → `ready_to_export`; **stub provider returns amount 41 instead of 40 → approve gives `in_review` + `evidence_changed` event** (Review Focus); close sets items inactive and a new case on the same item then succeeds; reopen while the item is in the new case → `items_in_open_case`; filing from `ready_to_export` → `bad_status`; filing from `exported` → `closed` with `closeReason = "filed"` and an `incident_case_filing` row; every call writes an event + audit row; **a Closed case is read-only** — addNote / saveReport / addItemsToCase / moveCase → `bad_status`.
- [ ] **Step 2: Run** `npx vitest run --project integration src/lib/intel/cases/lifecycle.int.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(cases): status machine, evidence re-check, close/reopen, filing`.

### Task 8: Case API routes

**Files:**
- Create: `LAAM/src/app/api/intel/findings/[id]/cases/route.ts` (POST create)
- Create: `LAAM/src/app/api/intel/cases/route.ts` (GET list), `LAAM/src/app/api/intel/cases/[id]/route.ts` (GET detail), `.../[id]/items/route.ts` (POST), `.../[id]/status/route.ts` (POST `{to}`), `.../[id]/notes/route.ts` (POST), `.../[id]/close/route.ts` (POST), `.../[id]/reopen/route.ts` (POST), `.../[id]/filing/route.ts` (POST)
- Modify: `LAAM/src/test/route-inventory.ts`, `LAAM/src/test/isolation/cases.ts`, `LAAM/src/test/isolation/world.ts` (seed one case + item for the victim, a `store_manager` user scoped to another store, and add the case tables to the victim snapshot ~L553), `LAAM/src/test/isolation/intra-org.int.test.ts` (store-manager-of-other-store cases)
- Test: `LAAM/src/app/api/intel/cases/routes.int.test.ts`

**Interfaces:**
- Consumes: Tasks 6–7; `guardFinding`, `sessionUser`, `readJson`, `badRequest`, `notFound`, `errorResponse`, `noStore` (`src/lib/intel/http.ts`).
- Produces: request bodies (zod `strictObject`): create `{ actionKey: string, itemIds: {kind, id}[] (1..200), idempotencyKey: uuid }`; items `{ itemIds }`; status `{ to: "draft"|"in_review"|"ready_to_export" }`; notes `{ body }`; close `{ reason, note? }`; reopen `{ reason }`; filing `{ agency (1..200), submittedAt (YYYY-MM-DD), reference (1..200) }`. Denial → HTTP: `not_found`→404, `forbidden`→403, `items_in_open_case`→409 `{code, caseId, caseRef, items}`, `items_not_in_evidence`→422 `{code, items}`, others→409 `{code}`. GET detail returns `CaseDto` = case header, items (with `linkedContext`), facts, notes, report, events, exports (no s3Key), filing, `canManage`, `canReopen`. GET list `?status=&store=&page=` → `{ items: CaseListRow[], total }`, filtered with `visibleCasesFilter` (test: a finding viewer without case access gets an empty list and 404 on detail).

- [ ] **Step 1: Write failing int test** covering one happy call per route and the HTTP mapping above (409 body carries `caseRef`).
- [ ] **Step 2: Add inventory entries** (`auth: "session"`) and isolation cases: `intel-case.create-foreign` (POST on another org's finding → 404), `intel-case.read-foreign` (GET another org's case → 404), `intel-case.read-other-store` (store_manager of PH-002 → 404 on a PH-001 case), `intel-case.mutate-foreign` for items/status/notes/close/reopen/filing (→ 404, victim unchanged).
- [ ] **Step 3: Run** `npx vitest run --project integration src/app/api/intel/cases src/test/isolation` → FAIL.
- [ ] **Step 4: Implement routes** following `findings/[id]/tasks/route.ts`.
- [ ] **Step 5: Run** → PASS; `npx vitest run --project unit src/test/route-inventory` (inventory test) → PASS.
- [ ] **Step 6: Commit** `feat(cases): case API routes with isolation cases`.

### Task 9: Case-scoped media route

**Files:**
- Create: `LAAM/src/app/api/intel/cases/[id]/media/[mid]/route.ts`
- Create: `LAAM/src/lib/intel/cases/media.ts`
- Modify: route inventory + isolation cases
- Test: `LAAM/src/lib/intel/cases/media.int.test.ts`

**Interfaces:**
- Consumes: `loadCase`, `mediaFor`, `mediaById`, `redirectTargetOf` (from the existing media route), `evidence_media`.
- Produces: `export async function caseMedia(access: CaseAccess): Promise<CaseMediaRow[]>` — media of the case items (void → its `sale_id`, refund → refund id, sale → sale id) with `{ id, kind, cameraLabel, capturedAt, isDemo, itemId }`; route GET → **streams the bytes through LAAM** (server-side fetch of the row URL after `redirectTargetOf`'s origin check in `LAAM/src/lib/intel/media-url.ts`; supports `Range` for video) only if the media belongs to the case and the case is visible, else 404; `Cache-Control: private, no-store`. No 302: the media bucket is public by URL (`LAAM/.env.example:405-411`), so the object URL must never reach the browser from a case.

- [ ] **Step 1: Failing tests**: media of a case item resolves; a media id of the same store but not in the case → 404; non-visible user → 404; void item finds media stored under its sale.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS (+ isolation `intel-case.media-foreign`).
- [ ] **Step 5: Report bucket exposure**: `curl -sI <one INTEL_MEDIA_BASE_URL object URL>`; record the status in the task report and tell the owner (demo media is synthetic; real footage needs a private bucket — out of scope here).
- [ ] **Step 6: Commit** `feat(cases): case-scoped evidence media route`.

### Task 10: Create from Review items (UI)

**Files:**
- Create: `LAAM/src/components/intel/cases/CreateCaseDialog.tsx`
- Modify: `LAAM/src/components/intel/items/ReviewItemsView.tsx:143` (pack action with `mode: "case"` → open `CreateCaseDialog` instead of `ActionForm`)
- Modify: finding detail page task area (`LAAM/src/components/intel/detail/TaskPanel.tsx`) — "Cases" line listing linked case refs **visible to the viewer only** (server filters with `visibleCasesFilter`; test: a finding viewer without case access sees no refs)
- Modify: `LAAM/src/components/intel/items/ReviewItemsView.tsx:39`, `ItemsTable.tsx:25`, `TaskItemsList`/`TaskItemsDialog` — a `void` item opens the receipt of its linked sale
- Modify: `LAAM/src/i18n/dictionaries/intel.ts`
- Test: `LAAM/src/components/intel/cases/CreateCaseDialog.test.tsx`

**Interfaces:**
- Consumes: POST `/api/intel/findings/[id]/cases` (Task 8).
- Produces: `CreateCaseDialog({ findingId, action, items, onClose, onCreated })` — shows count, store, date range, items list; idempotency key generated once per dialog open (`crypto.randomUUID()`); submit disabled while pending; 409 `items_in_open_case` → message "Already in case INC-…" + button **"Add these rows to INC-…"** (POST items) and a link; success → `router.push("/cases/<id>")`.

- [ ] **Step 1: Failing tests**: shows "2 transactions"; double-click submits once (fetch called once); same dialog retry reuses the key; 409 renders the add-to-case button which POSTs to `/api/intel/cases/<id>/items`.
- [ ] **Step 2: Run** `npx vitest run --project unit src/components/intel/cases` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(cases): create incident case from Review items`.

### Task 11: Cases list and case page (UI) + nav

**Files:**
- Create: `LAAM/src/app/(app)/cases/page.tsx`, `LAAM/src/app/(app)/cases/[id]/page.tsx`
- Create: `LAAM/src/components/intel/cases/{CaseList.tsx, CaseView.tsx, CaseItems.tsx, CaseEvidence.tsx, CaseStatusBar.tsx, CloseCaseDialog.tsx, FilingDialog.tsx, CaseTimeline.tsx}`
- Modify: `LAAM/src/components/nav-links.tsx:37-53` (add "Cases" after Home on desktop; on the mobile bar, which is full, put it in the overflow/"More" menu — check the existing pattern), `LAAM/src/i18n/dictionaries/intel.ts`
- Test: `LAAM/src/components/intel/cases/CaseView.test.tsx`, `CaseList.test.tsx`

**Interfaces:**
- Consumes: GET list/detail, POST status/notes/close/reopen/filing/items (Task 8), case media route (Task 9).
- Produces: page sections per spec §4: header (ref, status chip, store, incident time + timezone, finding link, "Run … · RET-VOID-002 v1 · pack 0.7.7"), Selected transactions (linked context indented, labelled "Original sale — context"), Evidence cards (via `/api/intel/cases/[id]/media/[mid]`, "DEMO FOOTAGE" badge when `isDemo`), Facts (read-only), "Suspected loss: $X — unverified", Reviewer notes, status actions by `canManage/canReopen`, an alert banner when the last `moveCase`/export returned `evidenceChanged` ("Source records changed — review again"), Timeline from events, "Draft police report" button (Task 12). List: filters status + store, columns ref, store, date, status, items, suspected loss.

- [ ] **Step 1: Failing tests**: a viewer without `canManage` sees no status buttons; "unverified" text present; DEMO badge for demo media; Close requires a reason (submit disabled until chosen); Exported case shows "Record filing" and no "Filed" text before a filing exists; employee shown as code only.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (intel styles `intel.module.css`). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(cases): case list, case page and nav entry`.

### Task 12: Police report editor, code checklist and number check

**Files:**
- Create: `LAAM/src/lib/intel/cases/checklist.ts`, `LAAM/src/app/api/intel/cases/[id]/report/route.ts` (PUT), `LAAM/src/components/intel/cases/ReportEditor.tsx`
- Modify: route inventory + isolation; `lifecycle.ts` (`saveReport`)
- Test: `LAAM/src/lib/intel/cases/checklist.test.ts`, `LAAM/src/components/intel/cases/ReportEditor.test.tsx`, report case in `lifecycle.int.test.ts`

**Interfaces:**
- Produces:
  - `export type ChecklistItem = { key: "time_place" | "video" | "transactions" | "amounts" | "unverified"; done: boolean }`
  - `export function narrativeChecklist(narrative: string, facts: Fact[]): ChecklistItem[]` — `time_place` done when the narrative mentions the store id or register id and a time from facts; `transactions` when every selected item id appears; `amounts` when the total or each amount appears; `video` when the narrative contains a video/camera word (vi/en list) or no media exists; `unverified` always shown, done when the narrative contains an "unverified"/"chưa xác minh" phrase.
  - `export type NarrativeIssue = { kind: "amount_mismatch" | "time_mismatch" | "speculative" | "missing" | "unsupported"; quote: string | null; hint: string; source: "code" | "ai" }`
  - `export function numberConsistency(narrative: string, facts: Fact[]): NarrativeIssue[]` — money amounts in the text that match no fact amount or the total → `amount_mismatch` (quote = the number as written).
  - `export async function saveReport(userId: string, caseId: string, r: { narrative: string; excludedEvidence: string[]; expectedVersion: number }): Promise<CaseOutcome<{ version: number }>>` — manager; status `in_review`/`ready_to_export` (a save in `ready_to_export` moves it back to `in_review`); optimistic version → `bad_status` on stale.
  - PUT body `{ narrative (0..20000), excludedEvidence: string[], expectedVersion }`.
- UI: textarea (no AI insert control), checklist beside it, issues list, evidence include/exclude toggles; helper line "Write only what you observed" (i18n).

- [ ] **Step 1: Failing tests**: checklist on the QA narrative "At 14:31 at PH-001 REG-03, transaction TXN-C ($40.00) was post-voided…" ticks time_place, transactions, amounts; `numberConsistency` flags "$200" when the case total is $40; stale `expectedVersion` → `bad_status`; saving while `ready_to_export` returns to `in_review`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(cases): police report editor with code checklist`.

### Task 13: Server PDF export (Unicode), SHA-256, private S3, download

**Files:**
- Modify: `LAAM/package.json` (add `pdf-lib`, `@pdf-lib/fontkit`)
- Create: `LAAM/assets/fonts/NotoSans-Regular.ttf`, `NotoSans-Bold.ttf`, a **TrueType** SC font `NotoSansSC-Regular.ttf` (not the CFF .otf — fontkit subsetting of CFF is unreliable) (+ `LAAM/assets/fonts/LICENSE-OFL.txt`)
- Create: `LAAM/src/lib/intel/cases/pdf.ts`, `LAAM/src/lib/intel/cases/export.ts`
- Create: `LAAM/src/app/api/intel/cases/[id]/export/route.ts` (POST), `LAAM/src/app/api/intel/cases/[id]/exports/[version]/route.ts` (GET stream)
- Modify: `LAAM/next.config.ts:49` `outputFileTracingIncludes` (add `assets/fonts/**`, same pattern as templates; read fonts via `path.join(process.cwd(), "assets/fonts", …)`), `LAAM/docker-compose.yml` + `LAAM/.env.example` (`CASE_EXPORTS_S3_PREFIX`), route inventory + isolation
- Test: `LAAM/src/lib/intel/cases/pdf.test.ts`, `LAAM/src/lib/intel/cases/export.int.test.ts`

**Interfaces:**
- Consumes: `CaseDto` data, `caseFacts`, `suspectedLoss`, `caseMedia`, `putObject`/`getObjectStream` (`src/lib/s3/client.ts`), `moveCase` rules.
- Produces:
  - `export type CasePdfInput = { ref; store; incidentAt; timezone; finding: { ruleId; ruleVersion; packVersion; runId }; facts: Fact[]; items: CaseItemView[]; evidence: { label: string; capturedAt: string; camera: string; isDemo: boolean; link: string; image?: Uint8Array }[]; narrative: string; notes?: { author: string; at: string; body: string }[]; suspectedLoss: number; currency: string; createdBy; createdAt; reviewedBy; reviewedAt; source: { posSource: string; businessDay: string } }`
  - `export async function buildCasePdf(input: CasePdfInput, opts?: { exportSha256Placeholder?: true }): Promise<Uint8Array>` — sections in spec §5 order; last page "Source of records" with POS source, business day, export SHA-256 line, signature line.
  - Hash on the last page: build once with the line "SHA-256 of this file is recorded in LAAM export vN" plus a separate hash of the case content (`evidenceHash`) printed; the file's own SHA-256 is stored in `incident_case_export.sha256` and shown in LAAM (a file cannot contain its own hash).
  - `export async function exportCase(userId: string, caseId: string): Promise<CaseOutcome<{ version: number; sha256: string }>>` — manager; status `ready_to_export` or `exported` (re-export = new version); re-runs `recheckEvidence` (changed → back to `in_review`, `evidence_changed`); builds PDF with excluded evidence removed; `putObject(\`${caseExportsPrefix()}/${orgId}/${caseId}/v${n}.pdf\`, bytes, "application/pdf", "private, no-store")`; prefix env `CASE_EXPORTS_S3_PREFIX` default `private/laam/case-exports` (must not sit under a publicly readable prefix); inserts export row; status `exported`; event + audit. Never touches filing/closed.
  - GET stream route: visible + manager only, `Content-Disposition: attachment; filename="<ref>-v<n>.pdf"`.

- [ ] **Step 1: Failing tests**: `pdf.test.ts` — the PDF contains no text from AI suggestions (fixture passes suggestions in the case data; none appear); extract text with `pdfjs-dist` from `buildCasePdf` of a fixture containing "Cửa hàng Bến Thành", "Huỷ sau thanh toán", "门店" → all three strings present; contains "unverified"; contains no `customer`/card number from the fixture; excluded evidence label absent. `export.int.test.ts` (mock `putObject`) — sha256 equals `createHash("sha256")` of the uploaded bytes; second export → version 2; export from `in_review` → `bad_status`; changed evidence → `in_review`; status never `closed`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (fonts embedded with `subset: true`; all text NFC-normalised before drawing — pdf-lib does no shaping; a small `wrapText(text, font, size, maxWidth): string[]` helper since pdf-lib does not wrap; embedded images fetched server-side only after `redirectTargetOf`'s origin check; `putObject(key, Buffer.from(bytes), …)`; if `LAAM_S3_BUCKET` is unset, export returns 503 `exports_unavailable`, no local-disk fallback). **Step 4: Run** → PASS.
- [ ] **Step 5: Docker check**: `docker build -t laam-app:case-test .` then `docker run --rm laam-app:case-test ls assets/fonts` (or the traced path) lists the fonts.
- [ ] **Step 6: Commit** `feat(cases): server-side PDF export with Unicode fonts, SHA-256 and private storage`.

### Task 14: AI "Check" suggestions (judgment only)

**Files:**
- Create: `LAAM/src/lib/intel/cases/ai-check.ts`, `LAAM/src/app/api/intel/cases/[id]/report/check/route.ts` (POST)
- Modify: `LAAM/src/lib/llm/tasks.ts:9` (`"case_report_check"`), `LAAM/src/lib/usage/record.ts:19` (UsageSource `"case_report_check"`), `LAAM/src/lib/org/gates.ts:27` (`ConsumeSite` += `"case_report_check"`), `LAAM/src/i18n/dictionaries/ai-models.ts` (`aiModels.task.case_report_check` + `.desc`), route inventory + isolation; `ReportEditor.tsx` ("Check" button)
- Test: `LAAM/src/lib/intel/cases/ai-check.test.ts`, route int test

**Interfaces:**
- Consumes: `callModelGenerate(messages, format, undefined, { ctx: { task: "case_report_check", meter } })` (`src/lib/llm/internal.ts`), `requestMeter(org, email, "case_report_check", caseId)`, `numberConsistency`, `Fact`.
- Produces: `export async function checkNarrative(narrative: string, facts: Fact[], ctx: TaskCallCtx): Promise<NarrativeIssue[]>` — model returns JSON `{ issues: [{ kind: "speculative"|"missing"|"unsupported", quote: string|null, hint: string }] }`; **code keeps only issues whose `quote` is null or a substring of the narrative after NFC + whitespace-collapse normalisation of both** (Rule 13), drops any `kind` outside the enum, caps 10, appends `numberConsistency` results; prompt states: neutral facts only, never rewrite the text, never name or accuse anyone. Route: manager only; body `{ narrative }` (the current editor text, not saved); `assertOrgActive` + `assertCanConsume(orgId, "case_report_check")`; writes event `ai_check` (payload: issue count only) + audit; meter `finish()`.

- [ ] **Step 1: Failing tests**: mocked model returns an issue quoting "clearly stole" (present) and one quoting "took the money" (absent, altered by the model) → only the first survives; mocked model output with a `suggested_text` field is ignored (no field in `NarrativeIssue`); route without manager role → 404/403; event written without narrative text.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(cases): AI check suggests what to fix, never writes the narrative`.

### Task 15: Workflow entry — `case_create` write hook + "POS Exceptions Review" template

**Files:**
- Create: `LAAM/src/lib/workflow/case-create.ts`
- Modify: `LAAM/src/lib/connectors/registry.ts` — internal connector `laam_cases`, tool `case_create`, `kind: "write"` (so a preview records it instead of running it), `workflowSafe: true`, handler always throws `CaseCreateOutsideAlertError`
- Modify: `LAAM/src/lib/connectors/index.ts` — `laam_cases` is **hidden**: excluded from `list()` (Connectors page), `chatTools` (~L395-398) and workflow authoring tool lists except the finding-action editor; `connectionStatus` treats it as connected without stored creds (~L88-93)
- Modify: `LAAM/src/lib/intel/workflow-send.ts` — in preflight (~L106-112) skip `connectorIdForTool`/`isConnected`/`assertConnectorAllowed`/`checkRecipient` for `laam_cases.case_create`; in the loop (~L150) branch **before** `sendRecordedCall`: call `runCaseCreateWrite`; record the outcome in the run like other writes
- Modify: `LAAM/src/lib/workflow/finding-action.ts:58` (`case_create` allowed as the terminal write)
- Modify: `LAAM/src/lib/presets/templates/sales.yaml` — add template "POS Exceptions Review" (retail operations already live here; no new onboarding role, so `TEMPLATE_ROLES`, `onboarding/state.ts`, `ProfileWizard` stay unchanged — update only template-count pins in `catalog.test.ts:39` / `from-template.int.test.ts:106` if they count templates)
- Test: `LAAM/src/lib/workflow/case-create.int.test.ts`, `LAAM/src/lib/intel/workflow-send.int.test.ts` (new cases), `LAAM/src/lib/connectors/index.test.ts` (hidden)

**Interfaces:**
- Consumes: `createIncidentCase` (Task 6) with `actionKey: null, source: "workflow"`, preview `triggerInput.items` (`{kind,id,label,cols}`), `pendingWrites`.
- Produces: `export async function runCaseCreateWrite(s: ActingScope, preview: { runId: string; triggerInput: { items: { kind: ItemKind; id: string }[] } }): Promise<CaseOutcome<{ caseId: string; ref: string; created: boolean }>>` — items only from `preview.triggerInput.items` (graph args ignored), actor = the sender, `idempotencyKey = preview.runId`.
- Template: `finding_action { label {en:"Create incident case (review)", vi:"Tạo hồ sơ vụ việc (rà soát)"}, ruleIds: [RET-VOID-002, RET-REF-001, RET-REF-002, RET-REF-004], scope: bulk, personas: null, fields: [] }`; graph: a single connector node `laam_cases.case_create` with `args: {}` (no agent step — its output would have nowhere to go and must never reach the narrative).

- [ ] **Step 1: Failing tests**: send of a preview whose graph args name other item ids creates a case with exactly the trigger items; a scheduled run / Run now / test run reaching `case_create` fails with `CaseCreateOutsideAlertError` and creates nothing; a second send of the same preview returns `already_sent` and no second case; the template passes `findingActionGraphProblems` with no problems; `laam_cases` is absent from `list()`, `chatTools(...)` and recipient/consent prompts, and its send is not blocked as `connector_not_connected`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run --project integration src/lib/workflow/case-create.int.test.ts src/lib/intel/workflow-send.int.test.ts` and `npx vitest run --project unit src/lib/connectors` → PASS.
- [ ] **Step 5: Commit** `feat(cases): case_create workflow write hook and POS Exceptions Review template`.

### Task 16: Verify end to end, docs, ship

**Files:**
- Modify: `LAAM/CHANGELOG.md` ([Unreleased], Vietnamese), `LAAM/README.md` (short "Hồ sơ vụ việc" section), `LAAM/docs/DEPLOYMENT.md` (`CASE_EXPORTS_S3_PREFIX`, IAM `s3:PutObject/GetObject` on that prefix)
- Serena: `decisions/incident-case-model` (via `mcp__serena__write_memory`), checkpoint

- [ ] **Step 1: Full checks** in LAAM: `npx tsc --noEmit -p .`; `npm test`; `npm run test:int` (alone — no other int run in parallel); `npm run build` → all green; in ennam.kg.go `PACKS_DIR=… go test ./internal/intel/` → PASS.
- [ ] **Step 2: Browser E2E on local** (`docker build -t laam-app:latest . && docker compose up -d app`, port 3900; packs 0.7.7 loaded locally; QA day from Task 3): Home → RET-VOID-002 finding PH-001 → Review items → select the $40 post-void only → Create incident case → case page shows original sale as context, suspected loss $40 unverified → Draft police report, write narrative, Check → Ready to export → Export → PDF opens, Vietnamese text correct, hash shown → Record filing → Closed. Repeat create on the same row → "Add to INC-…" offered. Same flow on one refund finding. Record a short screen capture for the Trello card.
- [ ] **Step 3: Docs + changelog**, commit `docs(cases): changelog, README, deployment env`.
- [ ] **Step 3b: Export privacy check** (where S3 is configured): `curl -sI https://<bucket>.s3.<region>.amazonaws.com/<CASE_EXPORTS_S3_PREFIX>/<one export key>` → 403.
- [ ] **Step 4: Ship on the owner's go only**, in order: LAAM `main` → `deploy-dev` (merge commit as before); confirm CodePipeline `devshared-dev-laam-app` succeeded; then packs: tag `v0.7.7` on packs `main` (publish.yml) after the Go pin commit is on `ennam.kg.go` main/deploy-dev; DevOps adds `CASE_EXPORTS_S3_PREFIX` + IAM before the LAAM deploy if the default prefix is not already allowed.
- [ ] **Step 5: Load the QA day** on the demo environment (Task 3 command against the demo DAAB) and re-run Step 2 there.
