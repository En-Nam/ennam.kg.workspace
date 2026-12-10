# Incident cases from POS exceptions (post-void + refund) — design

Date: 2026-12-10 · Trello card #9 "[LAAM] Prescriptive Analytics MVP", section 3 (+ the case-related parts of
section 2) · Dec 9 call with Matt · Owner-approved decisions in chat (Danh, 2026-12-10).

## Intent

Matt's pitch for AIO Analytics is "what changed, why, what to do next — with the evidence and the owner
attached". He called out that case management inside the same product "eliminates the need for a separate case
management tool". The first end-to-end demo (Matt, then Mike / West Marine, plus events next week) must show:

Home → a POS exception finding → Review items → select the suspicious transactions → **Create incident case** →
review the case → **Draft police report** → export a reviewed packet the manager files **by hand**.

"Prescriptive" means the product proposes a concrete next step and helps carry it out; it never decides guilt.

## Goals

1. A new post-void rule (the card's demo scenario) and its evidence rows, so a post-void finding exists.
2. An internal **incident case**: one case per confirmed selection of rows, with facts, reviewer notes, evidence,
   status, audit trail, and traceability to the exact finding, analysis run and rule version.
3. A **police report** on a case: human-written narrative, evidence review/redaction, export as one PDF, and
   manual recording of the filing.
4. One case service reachable from **three entry points** with the same rules: the Review items button (main
   demo path), a workflow tool + "POS Exceptions Review" template, and later chat (section 8 of the plan).
5. Works for **post-void** findings (new rule) and the existing **refund** findings `RET-REF-001`, `RET-REF-002`,
   `RET-REF-004` from day one.

## Non-goals (MVP)

- No external send of any kind: no police connector, no Gmail/Slack/etc. step can touch a case or its export.
- No video files inside the export (videos are listed + linked inside LAAM; the manager downloads clips by hand).
- No AI-written narrative. No case merging/splitting, no case assignment workflow beyond an owner field,
  no retention automation, no customer-facing sharing link.
- No new rules engine for chat or workflows: they call the same case service.

## Anti-goals (a failure even if it "works")

- Anything that names, accuses or implies theft by a person because a rule matched. A rule hit is an exception,
  not a finding of fault. "Suspected loss" is always labelled **unverified**.
- A case or export marked "filed" by the system. Only a person records a filing.
- A public or long-lived link to evidence leaving the system (bypassing the media scope check).
- Case contents visible to members who do not need to know (employee-related investigations).
- AI text in the police report narrative (prosecutors such as King County, WA refuse AI-assisted narratives;
  CA SB 524 requires disclosure). AI may only *suggest* what to write — see below.

## Constraints and facts found in the code

- Selected rows already become `task` + `task_item` (`itemKind` sale | refund | row, stored `row` jsonb) when a
  finding action runs with a selection (`src/lib/intel/finding-actions.ts`, `ActionForm`, `BulkToolbar`). Item keys
  come from evidence columns (`src/lib/intel/actions/items.ts` `ITEM_KEY_COLUMNS`: refund_id, sale_id,
  original_sale_id, product_id, employee_id).
- Pack actions are declared per rule in `retail/laam/rules.yaml` (`actions:` with `scope`, `mode: task|draft_task`,
  schema `src/lib/intel/pack/schema.ts` L52). Finding-action workflows are configured per workflow
  (`workflow.findingAction`, `finding-action-schema.ts`) and must end with their write step.
- Evidence media: `evidence_media` (sale/refund → video/image URL); served only through the LAAM media route after
  a scope check (`src/lib/intel/media-url.ts`). Videos in the store are demo files today.
- Findings carry `ruleId`, `ruleVersion`, `packVersion`, `lastRunId`, `dims`, `locationIds` — enough to stamp a case.
- Post-void data exists in DAAB landed: canonical `void` (`void_kind = 'post_void'`, `sale_id`, `amount`,
  `reason_code`, `terminal_id`, `employee_id`, `voided_at`, `receipt_number`). Semantics term `post_void_count`
  exists; there is **no** metric/evidence file and **no** rule for it. `RET-VOID-001` is void *rate vs peers*.
- Pack changes ship by bumping `pack.yaml` (0.7.6 now), re-pinning `canonical: pack@ver` in every crosswalk and the
  Go test pins, rerunning those tests, and tagging `vX.Y.Z` (see workspace memory "pack bump needs crosswalk pins").
- LAAM has `jspdf` already (client-side PDF). `audit_log` table exists.
- Repo conventions: LAAM code comments/commits English, user strings via i18n vi/en/zh, migrations via
  `db:generate`; every new HTTP handler listed in `src/test/route-inventory.ts` with isolation cases.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | Pack action `mode: case` only | Fastest, best confirm UX; misses the card's Workflows/Chat requirement |
| B | Finding-action workflow + internal tool only | Matches Huy's "workflow to send to police"; a plain DB write goes through run/preview/billing machinery, clumsy duplicate warnings |
| **C (chosen)** | **One case service, several entry points**: pack action `mode: case` (main path) + workflow tool `case_create` + "POS Exceptions Review" template; chat reuses the tool later | Slightly more work than A; one place for dedupe/permissions/traceability |

Owner picked C on 2026-12-10 ("4 days left — pick the one that can be delivered in full").

## Decided design

### 1. Post-void rule (ennam.kg.packs, retail)

- `daab/metrics/post_void_count.sql` — key `retail.post_void_count`, grain day, dims `[location_id]`,
  `requires: [void, sale]`; per store/day: `numerator` = post-voids (returns excluded, like the semantics term),
  plus the voided value so the rule can test an amount threshold.
- `daab/evidence/post_void_count.sql` — one row per post-void in the window/store: `sale_id` (the voided sale —
  this keys the item), `void_id`, `voided_at`, `location_id`, `terminal_id`, `employee_id` (code only),
  `amount`, `amount AS _impact`, `reason_code`, original sale time/receipt number, `_source_ref`.
- `laam/rules.yaml` `RET-VOID-002` "Post-voids above threshold": `window_days: 1`, `dims: [location_id]`,
  `compare: none`, condition "count ≥ N **or** voided value ≥ $X", `threshold_status: provisional`, demo
  defaults chosen so the synthetic QA day fires; thresholds overridable per customer/location (existing overrides).
  Actions: `review_transactions` (task) and `create_case` (`mode: case`, `scope: bulk`).
- Add `create_case` (`mode: case`, `scope: bulk`) to `RET-REF-001`, `RET-REF-002`, `RET-REF-004`.
- Bump pack, re-pin crosswalks + Go tests, tag. DAAB code changes only if the metric/evidence format needs it
  (expected: none).

### 2. Case model (LAAM, migration)

- `incident_case`: id, human ref (`INC-YYYY-NNNN` per org), projectId, findingId, ruleId, ruleVersion,
  packVersion, analysisRunId, locationId, incidentAt + timezone, status, ownerUserId, createdBy, timestamps,
  `selectionHash` (sorted item refs — dedupe key per finding), `evidenceVersion`.
- `incident_case_item`: caseId, itemKind, itemId, label, `row` snapshot (minimised — see privacy), `active` (§8.4), `linkedContext`
  (e.g. the original sale of a post-void / refund) — context is shown, never counted as a selected exception.
- `incident_case_note`: reviewer notes (author, time, text). Facts are not stored as text; they are rendered from
  the item snapshots.
- `incident_case_report`: narrative (human text), included evidence ids (redaction = untick), status, version.
- `incident_case_export`: immutable record per export — pdf bytes (or S3 key), SHA-256, exportedBy, exportedAt,
  report version, evidence version.
- `incident_case_filing`: manual filing record — agency, submittedAt, reference number, recordedBy.
- Every create / status change / export / filing / AI check writes `incident_case_event` + `audit_log` (§8.5).

### 3. Case service + entry points

- `createIncidentCase({ findingId, items, actor, source })` — the only writer. Validates the actor may act on the
  finding and each item belongs to that finding's evidence (server-side; no cross-store/unauthorised rows);
  rejects an empty selection; same finding + same `selectionHash` returns the **existing** case (replay = one
  case). Items already in another **non-Closed** case block a new case (owner decision 2026-12-10, option a): the
  response names that case and the UI offers **"Add these rows to INC-…"** (`addItemsToCase`, same checks) instead,
  because overlapping rows almost always mean the same incident (merge, don't duplicate).
- Entry 1 — **Review items**: `mode: case` action in the bulk toolbar → confirm dialog (count, scope, "already in
  case INC-…" warnings) → `POST /api/intel/cases` → navigate to the case.
- Entry 2 — **Workflow**: internal connector tool `case_create` (workflowSafe, never sends anything out) usable as
  the terminal write of a finding-action workflow; template "POS Exceptions Review" (scope bulk, rules
  RET-VOID-002 + the 3 refund rules): optional agent summary step → `case_create`. Scheduled runs may only notify, but `case_create` only runs from a person's pick on an alert (never on a schedule), and
  nothing in a workflow can draft, export or file a police report.
- Entry 3 — **Chat** (later, section 8): same tool behind the existing confirm gate.

### 4. Case page `/cases/[id]` and list `/cases`

- Header: ref, status, store, incident date/time + timezone, finding link, "from run … rule RET-VOID-002 v1".
- Selected transactions (with linked context), evidence (video/image cards through the media route),
  **Facts** (read-only, generated by code from snapshots), **Reviewer notes** (editable, attributed),
  "Suspected loss: **unverified**" with the summed amount. Cashier shown as a code, never a name.
- List `/cases`: filter by status and store; same visibility rule.
- Status: **Draft → In review → Ready to export → Exported → Closed** (owner decision 2026-12-10, option a).
  - Closed is reached automatically when a filing is recorded, or by hand with a **mandatory reason**
    (filed / no further action / duplicate of INC-…). Closed cases are read-only; owner/admin may reopen
    (back to In review), with the reason in the audit log. A row in a Closed case may go into a new case.
  - If the evidence version changes before export, the case drops back to In review with a notice (see §7).
  - Linking related-but-separate cases is out of MVP.

### 5. Police report

- "Draft police report" opens the report editor: narrative textarea (human-written) + evidence checklist
  (untick = redact from the export).
- **Writing aids** (owner-approved 2026-12-10):
  - Checklist by code (no model): time/place, what the video shows, which transactions, amounts, what is not
    verified; items already covered by facts are pre-ticked.
  - "Check" button (model, judgment only): flags speculative/accusatory phrasing, missing points, claims without
    evidence. Suggestions appear beside the editor; **no button inserts AI text**. Number/time consistency against
    the facts is checked by code. Suggestions never go into the PDF; the audit log records that a check ran.
    Metered like other model calls.
- Export (Ready to export → Exported): one PDF — case header, facts, selected transactions + linked context,
  evidence list (camera, captured time, file name, internal LAAM link; images embedded), narrative, reviewer
  notes (optional), unverified-loss statement, Created by / Reviewed by with times, and a last page "Source of records" (POS source, business day,
  export SHA-256, signature line for the manager). Stored immutably with its hash; re-export makes a new version.
- Export never marks the case filed. "Record filing" (agency, date, reference) is a separate manual step.

### 6. Permissions and privacy

- Create a case: anyone who may run actions on the finding (same rule as other finding actions).
- See a case: its creator, org owner/admin, and store managers of the case's store. Other members do not see it
  even if they can see the finding.
- Draft/edit report, move to Ready to export, export, record filing, close: owner/admin and the store's store
  manager. No mandatory second reviewer (owner decision 2026-12-10, option a — no standard requires one and small
  stores have one manager); the reviewer may be the creator if they hold the role. The PDF prints **Created by**
  and **Reviewed by** with times. Future (not MVP): an org setting "reviewer must differ from creator", off by
  default, for large chains.
- Snapshots keep only what the case needs: no customer identifiers, no full card/account numbers, staff as codes.
- All checks server-side; route inventory + isolation cases for every new handler.

### 7. Calls made after the builder check (author's calls — owner may override)

- **Item = the void, not the sale.** Add item kind `void` keyed by `void_id` (`ITEM_KEY_COLUMNS` gets
  `{ column: "void_id", kind: "void" }` ahead of `sale_id`). The post-voided sale is the item's `linkedContext`.
  This matches "select only the post-void; include its original as context" and avoids key collisions.
- **Evidence version** = SHA-256 of the case's own item snapshots. Re-checked by re-reading **each selected record
  by id** (existing records lookup), never the finding's moving window — so a daily rule does not churn cases.
  Checked when the case page opens and on the move to Ready to export. Changed before export → back to In review
  with a notice. Changed after Exported → a notice "source records changed since export vN"; status unchanged.
- **Case vs finding:** creating a case does not change the finding's status or create a task; the finding page
  shows its linked cases. Closing the finding does not touch its cases.
- **Demo media:** media with `isDemo = true` is allowed but labelled "DEMO FOOTAGE" in the case page and the PDF.
- **action_type:** `create_case` reuses `investigate` from `RECOMMENDED_ACTIONS`; `mode: case` is the new part.
- **Ship order:** LAAM first (accepts `mode: case`, item kind `void`, case feature), then the pack tag with
  RET-VOID-002 + `create_case` actions, then seed the QA day. Target = the environment used for demos today
  (`deploy-dev` → app.laam.ennam.vn), on the owner's go, as usual.
- **QA day data:** seeded as a small synthetic T-log XML uploaded to the demo project's landed source (new file in
  the e2e-data set), not hand-inserted rows.

### 8. Fixes from the Opus review (2026-12-10) — these override earlier sections where they conflict

1. **Workflow entry is not a connector.** Connector handlers get only `(args, creds)` — no actor, org, finding or
   run (`src/lib/connectors/types.ts`), and finding-action runs replay preview-recorded args. `case_create` is a
   dedicated **server-side write hook** of the finding-action runtime: finding + items come only from the run's
   evidence-gated trigger (`buildTriggerInput`), never from graph args; the actor is the person who confirmed the
   run; any run without a finding-action trigger (schedule, Run now, test) is refused. Chat (later) uses the same
   hook behind the existing confirm gate.
2. **`mode: case` cannot become a task.** `prepareActionTask` (`finding-actions.ts` ~L69) accepts any pack action
   by key; it must deny `mode === "case"` with `action_unavailable` (+ test). `TakeActionMenu` grouping handles the
   new mode.
3. **Evidence version** = SHA-256 of one canonical, minimised projection of the selected evidence rows, computed
   the same way at create time and at the re-check. Re-check re-runs `findingEvidenceItems` against the
   `evidenceRefs` snapshot stored on the case (not `getRecord`, which knows only sale/refund and returns a different
   shape). Checked **on the move to Ready to export and on export** only (not on every page open); a change sends
   the case back to In review. This satisfies the card's "a changed evidence version requires review again".
   Post-export change notice is dropped from MVP.
4. **Idempotency and overlap, race-safe:**
   - Create takes a client **idempotency key**; a retry with the same key returns the same case.
   - `incident_case_item.active` (true unless the case is Closed) + **partial unique index**
     `(projectId, itemKind, itemId) WHERE active` — overlap is **project-wide** (a refund can sit under two
     findings) and enforced by the DB, not a read-then-insert check. A conflict returns the holding case's ref so
     the UI offers "Add these rows to INC-…".
   - Closing sets items inactive; **reopen** re-activates them and is refused (naming the other case) if a row is
     now active elsewhere.
5. **Event history** lives in `incident_case_event` (type, actor, time, reason/payload: created, items added,
   status change, close/reopen reason, export, filing, AI check ran). `audit_log` (orgId, userId, action, target —
   no payload) still gets one row per event for the org-wide trail.
6. **PDF is built on the server** with an embedded Unicode font (e.g. Noto Sans, covers vi + zh), hashed
   (SHA-256) on the server, stored privately in S3 (existing `LAAM_S3_BUCKET`, case prefix) and served only through
   a case-scoped route. Client jspdf (Helvetica, no `addFont` anywhere) is not used.
7. **Case-scoped media.** Evidence on the case page and the PDF links go through `/cases/[id]/media/[mid]`, which
   checks case visibility (the generic `/api/intel/media/[id]` checks only location scope and 302s to the object
   URL). Before the demo, confirm the media bucket objects are private/presigned, not public.
8. **Visibility, precisely:** a user sees a case if they have a `user_scope` for the project AND (they are org
   owner/admin, OR their persona is `store_manager` with the case's location in their scope, OR they created it
   and still have scope). `regional_manager` may create cases for its stores and sees cases of stores in its scope
   (author's call — regional managers supervise those stores).
9. **Void plumbing in LAAM:** `ItemKind` gains `void` (also used by `task_item.itemKind` and client code);
   `ITEM_KEY_COLUMNS` gets `void_id` before `sale_id`; `DATE_COLUMNS` gets `voided_at` before `sold_at`; media for a
   void resolves through its `sale_id` (`evidence_media.entity` stays sale/refund).
10. **Traceability by value:** at create, copy `finding.lastRunId`, `ruleVersion`, `packVersion` and the
    `evidenceRefs` snapshot into the case row as plain values (no FK — `lastRunId` moves and is nulled on delete).
11. **Case ref** `INC-YYYY-NNNN`: per-org counter row bumped with `UPDATE … RETURNING` inside the create
    transaction, plus a unique index on (orgId, ref).
12. Minor: a case needs exactly one location — reject a finding with `locationIds.length !== 1`; RET-VOID-002
    carries a `threshold_note` (required with `provisional`); workflows do not create findings (§3 wording: a
    scheduled run may only notify).

## Demo acceptance (from the card)

- Synthetic day: $100 + $60 sales, a legitimate $25 linked return, a separate $40 sale fully post-voided → net
  sales $135; RET-VOID-002 fires for that store/day; select only the post-void (its original shows as context) →
  one case; replay → same case; changed evidence version → back to review; export → not filed; nothing in the
  case or PDF implies theft.
- Tests: missing fields, empty selection, cross-store/unauthorised rows, retry/idempotency, audit trail; reopen a
  case and trace rows to the run and rule version. Same flow works on a refund finding.
- Then validate on Matt's de-identified XML once it arrives.

## Left to the builder

- Exact SQL of the metric/evidence files and the demo threshold numbers (must fire on the QA day, not on every day).
- Table/column names, the case ref sequence, whether the PDF is built client-side (jspdf) or server-side.
- How "store manager of the case's store" is resolved from existing persona/location data.
- UI layout details within the existing intel styles; i18n wording (vi/en/zh).
- Where cases sit in navigation (suggested: a "Cases" entry under Home or the findings area).
