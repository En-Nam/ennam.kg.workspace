# POS exceptions in Chat and Constellation (card #9 P1 #7) — design

Status: v2.1, 2026-12-12, after Opus reviews 1 and 2 (`.superpowers/sdd/2026-12-12-exceptions-chat-voice-spec-review.md`).
Owner approved approach B (one path for click and voice) and both selection modes (tick + voice).
Builds on: `2026-12-12-pos-exceptions-report-design.md` (v3.1, report page), chat finding actions
(`LAAM/src/lib/intel/chat/actions.ts`), confirm card (`2026-06-05-fe-confirm-card-design.md`), Larvis display panel
(`2026-08-04-larvis-display-panel-design.md`). Code paths below are relative to `LAAM/`.

## 1. Intent

Card #9 §2: "Use the same report and action from Chat and Workflows; do not create a separate rules engine for chat."
Flow **Run report → Review findings → Select rows → Take action** for post-voids, voids and refunds. The owner wants it
on the voice screen `/constellation` as well as `/chat` (both call `POST /api/chat`).

Success: a store manager asks "post-voids at store 00440 on Dec 9", hears/reads what happened and what *may* explain it,
picks rows by ticking them or saying "rows 1 and 3", chooses Create incident case or Reviewed: no issue / coaching,
confirms (button; on Constellation also a spoken "xác nhận"/"confirm"), and gets exactly what the report page would
have created — same checks, same audit.

### Goals
- G1 Read tool running the existing `runExceptionReport` for the user's scope, with numbered rows.
- G2 Two write tools reusing `createCaseFromReport` / `recordOutcomes`, registered with the finding-action gate
  (PROPOSE → confirm card → sealed token → EXECUTE).
- G3 Numbered rows with checkboxes + action bar in `/chat` `ResultTables` and the Constellation `DisplayPanel`; the
  selection reaches the server only as *(run handle, row numbers)*.
- G4 Voice: the model maps spoken row numbers to the same write tools; on Constellation a pending card can be approved
  or denied by an exact spoken phrase under strict binding rules (§3.6).
- G5 Run history: each chat run is stored (query + the shown rows) and actions record the run they came from.

### Non-goals
- No new rules/thresholds; no police report from chat; no external sends; no Workflows or weekly-template change; no
  `constellation-v2` (unlinked); no actions in the By-employee view (read only); no Home "Data shown" (P1 #6).
- Viewers: `/api/chat` already refuses viewers (`route.ts:450-452`, `requireMutator`), so chat has no viewer path.
  Tool-level role checks stay as defence in depth only.

### Anti-goals
- Wording that implies guilt; "Reviewed: coaching" phrased as a finding against an employee.
- Any write without an explicit confirm bound to *that* card; a spoken everyday "yes/có/ok" approving anything.
- A member reaching a store outside their grant (chat, voice, stale or foreign run, forged row number).
- Executing model- or browser-shaped arguments; raw ids or notes in audit or narration.

## 2. Approaches considered
- A. Buttons call the page's REST routes, voice goes through the model: two paths, two previews, two audits. Rejected.
- **B (chosen).** Click and voice both become *(run, rows)* and go through the same tool + gate chain; one preview,
  one audit, one permission path.
- C. Post item refs back from the view: browser-supplied ids. Rejected.

## 3. Design

### 3.1 Run snapshot
Table `exception_report_run`: `id` uuid (pre-generated before the report runs), `orgId`, `projectId`, `userId`,
`conversationId` NOT NULL, `query` jsonb `{kind, stores, from, to, view}`, `rows` jsonb ordered
`[{n, ref: ItemRef, locationId, day}]` — **only the shown rows (≤ 15, §3.2)** — `total` int, `truncated` bool, `status` (`pending` | `ready`),
`createdAt`. Index `(userId, conversationId, createdAt desc)`. `day` is taken from the same time-column slice as
`rescan.ts:59-63` (`CASE_TIME_COLUMNS`).
- Run handle: `R` + base32(id) (same codec style as finding handles, `chat/handles.ts`). Never shown to users.
- A run is usable only when `run.userId === userId` AND `run.conversationId === convId` AND `run.projectId` is still
  one of the user's usable intel projects.
- Retention: kept as run history; purge policy → backlog.

### 3.2 Read tool `intel_exceptions_report`
- Lives in `src/lib/intel/chat/`, kind `read`, built per turn like the other intel chat tools. **Not** added to
  `INTEL_READ_TOOLS` (workflows/MCP never create chat runs).
- Strict args, all optional: `kind` (`post_void` | `void` | `refund`, default `post_void`), `stores` (codes the user
  said), `day` or `from`+`to` (ISO; window 1..31 days), `view` (`rows` | `employees`), `page` (1.., 15 rows per page; rows are numbered globally: page 2 holds 16–30).
- Default day: the page/workflow anchor — `dashboardAnchor(bp.asOfOverride, …, asOfOf(ctx))`, else the project
  zone's today (as `read/workflow.ts:195`).
- Calls `runExceptionReport(userId, projectId, q, { via: "chat", runId })`. `ReportOpts` gains optional
  `via`/`runId`, written into the existing `pos_exceptions.run` audit target (`report.ts:209-211`). The run row is inserted
  first with `status: 'pending'` (`ctx.conversationId`, available to tool handlers, `route.ts:1016`), then updated
  with rows/total/`status: 'ready'` after the report returns (so the audit never names a missing run); only `ready`
  runs are usable.
- Result (small, so the digest never samples it — design target < 6000 chars; also add the tool to the digest
  exemption list in `agent/digest.ts` as a backstop):
  - `run` handle, `as_of`, `kind`, `window`, `total`, `more_available`, `page`.
  - `coverage`: missing store-days / truncated, stated as unavailable, never as zero.
  - `header` (post_void only, per store-day, never summed): count, amount, threshold "alert at ≥ n or ≥ $x", alerted.
    Void and refund: `header: null` with a fixed note "no threshold summary for this kind".
  - `rows` (≤ 15, every key present, null when absent): `n, store, time, receipt, amount, employee, reason,
    minutes_to_void, tender, has_receipt, approver_is_cashier, in_alert, in_case, reviewed`.
    Sources: `tender` via `fillOriginalTender` (post_void only, extra source calls, only for the shown rows);
    `approver_is_cashier` computed per refund row (`approver_id === employee_id`); others from the row/meta as the page.
  - `employees` (view=employees): the page's ranked rows (rollup), read only, top 15.
  - `guidance` (fixed text, localized by the model): state what happened with numbers from `header`/`rows`; give
    possible explanations only by citing row facts (minutes to void, approver = cashier, no receipt, reason code,
    alerted threshold) and name what is missing; never state a cause as fact, never accuse or name guilt; "coaching"
    is a review outcome, not a finding against anyone; refer to rows by `n`; never show the run handle; propose an
    action only for rows the user named after seeing the table; do not re-propose a cancelled action unless asked; suggest "Review selected exceptions" / "Create
    incident case" as next steps.
- View: a dedicated builder keyed by tool name (in `agent/view.ts`), checked **before** the `worthShowing` gate at all
  three call sites — `agent/orchestrator.ts:383-385` and `:414-416` (live) and `api/conversations/[id]/route.ts:180`
  (reload) — so `NO_VIEW_TOOLS`/the 3-row floor never hide it: reads `result.rows` explicitly, fixed columns with `#` first,
  bypasses the 3-row floor (a 1-row report is still selectable), adds
  `selection: { run, kind, actions: ["create_case","no_issue","coaching"], stores: string[] }`. `employees` view: plain
  table, no selection.

### 3.3 Write tools
`intel_exceptions_create_case` and `intel_exceptions_mark_reviewed`, added to the finding-action registry so all
hooks apply (`ACTION_TOOL_NAMES`/`isActionTool`, `withActionGate`, `gateUnavailableActions`, `actionPreview`,
`actionAuditArgs`, `actionArgsForModel` in `chat/actions.ts`).
- Model schemas (strict): create_case `{ run?: handle, rows: int ≥ 1 distinct, 1..15 items, each must be a number the run stored }`; mark_reviewed
  `{ run?, rows, outcome: "no_issue" | "coaching", note: string 1..500 (trimmed) }`. The note is the user's own words,
  unchanged (same accepted pattern as `intel_dismiss_finding`), shown verbatim on the card.
- Resolved schemas (sealed): `{ $resolved: { projectId, runId, kind, locationId, from, to, items: ItemRef[],
  idempotencyKey: uuid, outcome?, note? }, display: {...} }`. A `$resolved`-shaped argument in propose mode is refused.
- PROPOSE (in `withActionGate`; no data-source rescan):
  1. `run` omitted (voice/model path) → latest usable run of this user in this conversation; refuse if none or older
     than 30 min ("Run the report again first"). An explicit `run` (click path) has no age limit; EXECUTE's rescan
     still guards the evidence.
  2. Rows → stored refs; unknown number → fixed message with the valid range.
  3. One store per action (as the page's `oneStore`); otherwise fixed message naming the stores.
  4. Role (not viewer) and store-in-grant for `run.projectId`; `disabledFindingActions` for the project.
  5. create_case: `holdingCases` for the items — any already in an open case → fixed message "Row n is already in open
     case INC-…" (+ link if visible); no card.
  6. Window = tight window of the selected rows: `from = min(day)`, `to = max(day) + 1` (as `ExceptionsView.tsx:157-167`),
     so the EXECUTE rescan stays under `CASE_WINDOW_MAX_ROWS`.
  7. Build `$resolved` + `display {kind, store, days, count, amount, rows: [{n, time, receipt, amount}], outcome?, note?}`.
- Card (`actionPreview`, vi/en/zh): title "Create incident case — 2 post-voids at 00440" / "Mark 2 refunds reviewed:
  no issue"; one line per row; note verbatim; reminder "A case is a review, not a conclusion."; for Constellation the
  row lines are also in `summary` (its chip has no `fields`).
- EXECUTE: sealed shape only; uses the sealed `projectId` (not the turn's project — `handleConfirm` builds its turn
  without the home cookie); calls `createCaseFromReport` / `recordOutcomes` (they re-check role, grant, evidence).
  create_case is idempotent on the sealed key + `ITEM_UNIQUE`. mark_reviewed: add a nullable `idempotencyKey` column
  to `exception_review` with a partial unique index on `(projectId, idempotencyKey, itemKind, itemId)` where the key is
  not null; insert with `ON CONFLICT DO NOTHING` and write the audit row only when rows were inserted (double confirm on
  two instances = one set of rows, one audit).
- Audit (`actionAuditArgs`): `{projectId, runId, kind, locationId, itemCount, outcome?}` — ids and enums only, never the
  note or item ids. Narration args (`actionArgsForModel`): count, store, days, case ref / outcome — no ids.
- Denials → fixed messages (vi/en/zh): `forbidden`, `not_found`, `empty_selection`, `items_not_in_evidence` ("These rows
  changed since the report ran; run it again"), `items_in_open_case`, `window_too_large`, `action_unavailable`,
  stale/foreign run, mixed stores, token expired (existing).
- `conversationId` plumbing: `IntelTurnOptions.conversationId` (from `convId`, `route.ts:556`) so PROPOSE can find the
  latest run; `handleConfirm` needs none (EXECUTE uses sealed values).

### 3.4 Selection UI and the direct action path
- `ResultTables` (`/chat`) and `DisplayPanel` (Constellation), when the view has `selection`: a checkbox per row
  ("Select row n"), select-all for shown rows, an action bar "n selected · Create incident case · Reviewed: no issue ·
  Reviewed: coaching"; Reviewed asks for a required note inline. Actions are disabled when the selection spans more
  than one store (server message is the backstop). Select-all means every row the view holds (≤ 15), also in
  Constellation's focus density where only 3 are visible; the bar always shows the count ("15 selected"). After a
  successful action the selection clears and a note says "Run the report again to refresh badges". Selection state is keyed by run handle and survives re-render and
  the density toggle (Constellation reuses its existing focus/detail toggle, `FOCUS_ROWS = 3`).
- Pressing an action: `POST /api/chat` `{ conversationId, action: { tool, run, rows, outcome?, note? } }`.
  Route rules:
  1. Same guards as a turn: session, `requireMutator`, `assertOrgActive`, rate limit; conversation ownership check
     (`route.ts:518-527`, 404 for foreign); missing `conversationId` → 400 (an action never creates a conversation).
  2. `action.tool` must be exactly `intel_exceptions_create_case` or `intel_exceptions_mark_reviewed` (anything else →
     400). `action` is untrusted: validated with the same strict model schema, then sent once through the same chain the
     model uses — `gateUnavailableActions(intel.guardDispatch(withSafety(makeDispatch(...))))` — catching
     `PendingWriteSignal` → `emitPendingWriteSuspend`. No second PROPOSE implementation.
  3. No model call → no `assertCanConsume`; the sealed `model` comes from the same `decideForUser` decision a normal
     turn makes (`route.ts:559`), so credit/strong-AI limits apply to the confirm narration; `replyLang` = the
     conversation's resolved language.
  4. Persist a code-built user message ("Create incident case: rows 1, 3 (00440)", localized) before the card, so
     history reads naturally and the confirm narration has alternating turns. Refusals are a persisted fixed
     assistant message.
  5. ChatClient pushes a user bubble + assistant placeholder before streaming (as the confirm path, `ChatClient.tsx:695`).
- Constellation: action and confirm turns must not clear an exceptions view whose `selection.run` matches the pending
  action (`onTurnStart`, `ConstellationClient.tsx:363-371`); after deny the table and selection remain.

### 3.5 Voice selection
The model calls the write tools with the numbers the user said. Guidance: use the latest table's numbers; if unsure
which table, ask. The card always shows kind, store, day and per-row time/receipt/amount, and Constellation speaks the
card title and summary.

### 3.6 Spoken confirmation (Constellation only)
Binding (all required for the action to run):
- A chip is "armed" only after its title+summary finished speaking: store `{token, armedAt}`.
- Accept a spoken answer only if the same token is still showing, no other turn was sent since it arrived, the token
  is not expired, and the final transcript arrived ≥ 800 ms after TTS ended (echo guard).
- The chip state clears on any new send and when its `exp` passes (chip shows "expired").
Matching: whole-utterance equality after normalization (lowercase, NFC, strip punctuation, collapse spaces); lists
keyed by the STT language; no contains/prefix matching.
- approve — vi: "xác nhận", "đồng ý", "đồng ý tạo"; en: "confirm", "yes confirm", "approve"; zh: "确认", "确认创建".
  No fillers ("có", "ok", "được", "yes", "是", "好", "可以").
- deny — vi: "huỷ", "hủy", "không", "thôi", "không đồng ý"; en: "no", "cancel", "stop"; zh: "取消", "不", "不要".
- While a chip is showing, an exact approve/deny phrase is NEVER sent to the model: if the binding fails (not armed
  yet, echo window, token replaced) the chip stays and the hint is spoken. Exact whole-utterance matching is the main
  echo defence; the 800 ms guard is secondary.
- While armed, a non-matching utterance is NOT sent to the model; Constellation speaks a fixed hint without approve
  words in it ("Nói 'xác nhận' để tiếp tục hoặc 'huỷ' để bỏ" — the echo guard covers it) and keeps the chip. After 2 non-matching utterances the chip disarms (chip and buttons stay; later speech goes to the
  model normally, which clears the chip per the send rule), so a hands-free user is never stuck.
- Buttons always work. Decision code is deterministic and unit-tested: stale chip + "có", replaced token, "không được",
  "不是", "ok cancel", echo within 800 ms, expired token.

### 3.7 Permissions summary
Chat users are owner/admin/member. Member: report intersected with grant; PROPOSE and EXECUTE re-check grant;
runs private to their user+conversation. Owner/admin: all stores. Store codes in replies come only from visible rows.

## 4. Limits
- Local models: `withSafety` bounds results at 8192 bytes (`guardrails.ts:93-118`); the ≤ 15-row result fits.
- Rows are numbered globally across pages (page 2 = 16–30); "page 2" re-runs and stores a new run holding those numbers, so two tables never share a number for different transactions.

## 5. Testing
- Unit: schemas (model vs resolved, `$resolved` in propose refused); run handle codec; run usability (user, conversation,
  project, age); rows→refs (unknown, duplicate, mixed store); tight window; held-item refusal; card text vi/en/zh;
  audit/narration args carry no ids/note; view builder (1-row report selectable, `#` column, reload path); digest
  exemption; ResultTables/DisplayPanel checkboxes, select-all, mixed-store disable, note required, selection survives
  density toggle; spoken-confirm decision table (§3.6 cases).
- Integration: read tool writes a run + audit with runId; member cannot use another user's or another conversation's
  run, nor rows outside grant; action body → pending_write → confirm → one case (double confirm → same case); outcomes
  idempotent; foreign conversationId → 404; missing → 400.
- E2E (Chrome DevTools, local NRF POSLog): owner + member in `/chat` and `/constellation`: run, tick, create case,
  confirm; voice via typed transcript where the mic is unavailable; spoken-confirm decision via the matcher; clean up.

## 6. Calls I made (for review)
- 15 rows per page shown and stored (voice answers stay short; digest never samples); paging re-runs.
- No rescan at PROPOSE (EXECUTE already rescans); held-case check at PROPOSE.
- Spoken approve stays in scope (owner chose voice + tick) but only with the §3.6 binding and explicit verbs.
- Latest-run default expires after 30 minutes.
- mark_reviewed gains an idempotency key column (small migration) instead of accepting duplicates.
