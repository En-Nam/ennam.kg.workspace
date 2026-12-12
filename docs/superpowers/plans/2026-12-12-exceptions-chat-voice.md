# POS Exceptions in Chat and Constellation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The chat agent (in `/chat` and `/constellation`) runs the POS exceptions report, shows numbered rows the user can tick or name by voice, and creates incident cases / records review outcomes through the existing confirm card — same checks and audit as the report page.

**Architecture:** A per-turn intel read tool runs `runExceptionReport` and stores a run snapshot (shown rows only); two write tools join the finding-action registry (PROPOSE → sealed `$resolved` → confirm card → EXECUTE via `createCaseFromReport`/`recordOutcomes`). A new `action` body on `POST /api/chat` sends UI clicks through the same tool+gate chain. A dedicated view builder adds `selection` to the table; `ResultTables` and `DisplayPanel` render checkboxes + action bar; Constellation adds a deterministic spoken-confirm matcher.

**Tech Stack:** Next.js 16, React 19, Drizzle/Postgres, zod, Vitest (`--project unit|integration`, never bare).

**Plan version:** v2.2, after Opus plan reviews 1–3 (`.superpowers/sdd/2026-12-12-exceptions-chat-voice-plan-review.md`).

**Spec:** `docs/superpowers/specs/2026-12-12-exceptions-chat-voice-design.md` (v2.1). Reviews: `.superpowers/sdd/2026-12-12-exceptions-chat-voice-spec-review.md`. All code paths are under `LAAM/`.

## Global Constraints
- Row page size **15**; rows numbered globally (page 2 = 16–30). Window 1..31 days (`EXCEPTIONS_MAX_DAYS`).
- Tool names exactly: `intel_exceptions_report`, `intel_exceptions_create_case`, `intel_exceptions_mark_reviewed`.
- Write-tool model schemas strict; `rows` 1..15 distinct ints ≥ 1; `note` trimmed 1..500; `outcome` `no_issue` | `coaching`.
- A `$resolved`-shaped argument in propose mode is refused. EXECUTE accepts only the sealed shape.
- Latest-run default (no `run` arg) only if the run is ≤ 30 min old; an explicit `run` has no age limit.
- A run is usable only if `userId`, `conversationId` match, `status = 'ready'`, and its `projectId` is a usable intel project of the user.
- Audit args: ids and enums only — never the note, never item ids. Narration args: no ids.
- No accusation wording; "coaching" is a review outcome, never a finding against anyone; card reminder "A case is a review, not a conclusion."
- All user-visible strings in vi/en/zh.
- Spoken confirm: whole-utterance equality after normalisation; approve list (vi "xác nhận", "đồng ý", "đồng ý tạo"; en "confirm", "yes confirm", "approve"; zh "确认", "确认创建"); deny list (vi "huỷ", "hủy", "không", "thôi", "không đồng ý"; en "no", "cancel", "stop"; zh "取消", "不", "不要"); no fillers; echo guard 800 ms; disarm after 2 non-matching utterances; while a chip shows an exact approve/deny phrase is never sent to the model.
- `intel_exceptions_report` is NOT added to `INTEL_READ_TOOLS`.
- Git: agents `git add` own paths only; never stash/checkout/reset/push. Integration runs serialized by the controller.
- `npm run build` must pass before a task is reported done if it touches client components.

## Review Focus
1. A member forging `run`/`rows` (another user's run, another conversation's run, a row number the run did not store) → refused with a fixed message, no card. (T2, T4, T6 tests)
2. Spoken "có"/"ok"/"yes" or "không được"/"不是" while a chip shows → never approves; replaced/expired token → never approves. (T9 tests)
3. Selection spanning two stores, or a row already in an open case → no card, fixed message naming stores / case ref. (T4 tests)
4. 1- or 2-row report → still a selectable table, live and after reload. (T5 tests)
5. Same token confirmed twice → one case / one set of outcome rows / one domain audit (`pos_exceptions.review` or the case audit); a second card for rows already in a case → `items_in_open_case`, no second case. A second mark_reviewed card for the same rows records a second review (append-only, latest wins) by design. (T1, T4 integration tests)

---

### Task 1: Schema, migration and report/outcome hooks

**Files:**
- Modify: `src/db/schema.ts` (new `exceptionReportRun` table; `exceptionReview.idempotencyKey`)
- Create: `drizzle/0068_*.sql` via `npm run db:generate` (name as generated) + meta
- Modify: `src/lib/intel/exceptions/report.ts` (`ReportOpts.runId?: string`; include `runId` and `via` in the `pos_exceptions.run` audit target)
- Modify: `src/lib/intel/exceptions/outcomes.ts` (`RecordOutcomesInput.idempotencyKey?: string`; `onConflictDoNothing`; audit only when ≥1 row inserted)
- Test: `src/lib/intel/exceptions/report.test.ts`, `src/lib/intel/exceptions/outcomes.int.test.ts` (existing; extend its append-only test rather than duplicating)

**Interfaces:**
- Produces: table `exception_report_run` (house style, `src/db/schema.ts:1431-1445`): `id text pk $defaultFn(randomUUID)`, `orgId text not null`, `projectId text not null → businessProjects (cascade)`, `userId text not null → users (cascade)`, `conversationId text not null → chatConversations (cascade)`, `query jsonb not null`, `rows jsonb not null default '[]'`, `total integer not null default 0`, `truncated boolean not null default false`, `status text not null default 'pending'` (check `exception_report_run_status_chk` in `pending`,`ready`), `createdAt timestamp not null default now()`; index `(userId, conversationId, createdAt desc)`.
- Produces: `exception_review.idempotencyKey text null` + partial unique index on `(projectId, idempotencyKey, itemKind, itemId) WHERE idempotencyKey IS NOT NULL`.
- Produces: `ReportOpts = { via; onOrgMcpResult?; runId?: string }` — `{ runId, via }` added to the `pos_exceptions.run` audit target **only when `runId` is given** (page/workflow audits unchanged; `report.test.ts:170-179` stays green).
- Produces: `recordOutcomes(userId, projectId, input & { idempotencyKey?: string })` → `CaseOutcome<{ count: number; inserted: number }>`; `inserted` from `.returning({ id })` in the tx; audit only when `inserted > 0`. With a key: after the role/grant check, look the key up **before** the rescan; if rows exist return `{ count, inserted: 0 }` (replay is ok even if evidence moved, like `createCaseFromReport`).
- Migration: `npm run db:generate` → `drizzle/0068_<random>.sql`, `meta/0068_snapshot.json`, `_journal.json` entry — commit all three. Only the controller runs `db:migrate` and integration tests.

- [ ] Step 1: failing tests — `report.test.ts`: "audit target carries runId and via when given" (stub audit dep, assert `{ runId: "r1", via: "chat" }` in target); `outcomes` int test: "same idempotencyKey twice inserts once and audits once" (second call `inserted === 0`, `pos_exceptions.review` audit count 1); "key replay after evidence moved returns ok with inserted 0"; "audit target unchanged when runId absent".
- [ ] Step 2: run `npx vitest run --project unit src/lib/intel/exceptions/report.test.ts` → FAIL.
- [ ] Step 3: implement schema + `npm run db:generate`; report/outcomes changes.
- [ ] Step 4: unit PASS; controller runs the integration file (serialized).
- [ ] Step 5: commit `feat(intel): exception report runs table, review idempotency key, runId in run audit`.

### Task 2: Run store and handle codec

**Files:**
- Create: `src/lib/intel/exceptions/runs.ts`, `src/lib/intel/exceptions/runs.test.ts` (unit, pure parts), `src/lib/intel/exceptions/runs.int.test.ts`

**Interfaces:**
- Consumes: T1 table.
- Produces:
  - `type RunRow = { n: number; ref: ItemRef; locationId: string; day: string; time: string | null; receipt: string | null; amount: number | null }` — `time`/`receipt`/`amount` are display values only (`receipt` follows the result rule: void = label or null, never a raw `sale_id`) (for the confirm card; never used to locate evidence)
  - Own codec (do NOT reuse `chat/handles.ts` base32: private, lossy). `runHandle(id: string): string` → `"R"` + RFC4648 base32 of the 16 uuid bytes, trailing 3 bits zero-padded → 26 chars; `runIdOfHandle(h: string): string | null` — regex `^R[A-Z2-7]{26}$`, decode, re-encode and compare (non-canonical last char → null), format back to 8-4-4-4-12.
  - `createPendingRun(p: { id; orgId; projectId; userId; conversationId; query }): Promise<void>`
  - `completeRun(id: string, v: { rows: RunRow[]; total: number; truncated: boolean }): Promise<void>` (sets `status='ready'`)
  - `loadUsableRun(a: { userId; conversationId; usableProjectIds: ReadonlySet<string>; handle?: string; now: Date; maxAgeMs: number }): Promise<{ ok: true; run: { id; projectId; query; rows: RunRow[] } } | { ok: false; code: "no_run" | "stale_run" | "foreign_run" }>` — undecodable handle, pending run, or missing run → `no_run`; explicit `handle` ignores `maxAgeMs`; omitted → latest ready run of user+conversation, `stale_run` if older than `maxAgeMs` (30 min).
  - `pickRows(run, numbers: number[]): { ok: true; rows: RunRow[] } | { ok: false; code: "unknown_rows"; valid: number[] }`
  - `tightWindow(rows: RunRow[]): { from: string; to: string }` (`from = min(day)`, `to = addDays(max(day), 1)`)
  - `storesOf(rows: RunRow[]): string[]` (distinct, sorted)

- [ ] Step 1: failing tests — unit: handle round-trip; `runIdOfHandle("Fxxxx")`→null; lower-case, 25 or 27 chars, non-canonical last char → null; `pickRows` unknown/duplicate; `tightWindow([{day:"2026-12-09"},{day:"2026-12-07"}])` → `{from:"2026-12-07", to:"2026-12-10"}`. Int: run of another user → `foreign_run`; another conversation → `foreign_run`; project not in usable set → `foreign_run`; pending run not returned; latest run 31 min old without handle → `stale_run`, same run by explicit handle → ok.
- [ ] Step 2: FAIL. Step 3: implement. Step 4: unit PASS (controller runs int). Step 5: commit `feat(intel): exception report run store and handles`.

### Task 3: Read tool `intel_exceptions_report`

**Files:**
- Create: `src/lib/intel/exceptions/row-meta.ts` (+ test) — Step 0 extraction
- Modify: `src/app/(app)/home/exceptions/page.tsx` (use `rowFacts`)
- Create: `src/lib/intel/chat/exceptions-report-tool.ts`, `src/lib/intel/chat/exceptions-report-tool.test.ts`, `src/lib/intel/chat/exceptions-report-tool.int.test.ts` (pattern: `src/lib/intel/exceptions/outcomes.int.test.ts:1-25` — hoisted stub, `vi.mock("@/lib/intel/provider/factory")`, `seedOrg`)
- Modify: `src/lib/intel/chat/hook.ts` (add tool to the turn's tools; `IntelTurnOptions.conversationId?: string`)
- Modify: `src/app/api/chat/route.ts` (pass `conversationId: convId` into `intelChatTurn` options)
- Modify: `src/lib/agent/digest.ts` (`digestToolResult` returns any result carrying `no_digest: true` unchanged; + `digest.test.ts`)
- Modify: `src/i18n/dictionaries/...` only if the tool emits localized text (guidance stays English for the model)

**Interfaces:**
- Step 0 produces: `rowFacts(r: KindResult, kind: ExceptionKind, stores: string[], fallbackDay: string, sliceStart: number, pageSize: number): { ref: ItemRef | null; store: string | null; day: string; alertFindingId: string | null; reviewed: "no_issue" | "coaching" | null; inCase: HeldView | null }[]` — pure (no React/`next/*`), the logic now inside `page.tsx` `kindModel` (`:37-72`: `CASE_TIME_COLUMNS` day slice with fallback, `location_id` else single store, `itemKeyOf`, alert/reviewed/inCase). `page.tsx` switches to it; `page.test.tsx` and `ExceptionsView.test.tsx` stay green.
- Consumes: T1 `ReportOpts.runId`; lazy-import `report` (as `read/workflow.ts:197`) or inject deps so unit tests never load next-auth; T2 `createPendingRun`, `completeRun`, `runHandle`; `runExceptionReport`; `fillOriginalTender(ctx, saleIds, {via})`; `dashboardAnchor(ctx.bp.asOfOverride, undefined, await asOfOf(ctx)) ?? asOfDate(new Date(), ctx.bp.timezone)`; page helpers for row meta (`itemKeyOf`, alert/case/outcome badges as in `src/app/(app)/home/exceptions/page.tsx` `kindModel`).
- Produces: result JSON — THE single source of truth for T3 and T5 (every key below is always present; nullable keys hold `null`):
  ```
  { run: string | null,                       // null for view=employees (no run row)
    as_of: string, kind: "post_void"|"void"|"refund", view: "rows"|"employees",
    window: { from: string, to: string }, page: number, total: number, more_available: boolean,
    coverage: { available: boolean, truncated: boolean, alerts_skipped: boolean },
    header: null | { store: string, day: string, count: number, amount: number,
                     min_count: number, min_amount: number, alerted: boolean }[],
    header_note: string | null,
    rows: { n: number | null,                // null = row with no store: shown, not stored, not selectable
            store: string | null, time: string | null, receipt: string | null, amount: number | null,
            original_cashier: string | null,  // post_void: sale_employee_id; void/refund: null
            voided_by: string | null,         // post_void: employee_id; void/refund: null
            employee: string | null,          // void/refund: employee_id; post_void: null
            reason: string | null, minutes_to_void: number | null, tender: string | null,
            has_receipt: boolean | null, approver_is_cashier: boolean | null,
            in_alert: boolean, in_case: string | null /* case ref or "" when not visible */,
            reviewed: "no_issue" | "coaching" | null }[],     // ≤15; [] for view=employees
    employees: null | { rank: number, store: string, employee: string, transactions: number,
                        rate: number | null, peer_rate: number | null, gap: number | null, low_volume: boolean }[],
    can_act: boolean, guidance: string, no_digest: true }
  ```
  T5 builds its fixtures from this block only.
  Field rules: `coverage = { available: KindResult.available, truncated: totalAtLeast !== null, alerts_skipped: coverageSkipped }` (an unavailable kind says "unavailable", never 0). `alerted = (min_count > 0 && count ≥ min_count) || (min_amount > 0 && amount ≥ min_amount)`. `receipt` for void = `idLabels[sale_id]` or null (never a raw id). `time` = the `CASE_TIME_COLUMNS` value as text (no `Date`). Employees: `rollup: true`, `kinds: []`, `compareEmployees`; per kind `rate/peer_rate/gap` = post_void `postVoidRate/peerPostVoidRate/rankGap`, void `voidRate/peerVoidRate/voidGap`, refund `refundRate/peerRefundRate/refundGap`. The project is always the turn's current intel project (no `project` arg). `runExceptionReport` returning null (e.g. a member naming a non-granted store) → fixed message, no run.
- Args schema (strict, all optional): `kind`, `stores: string[]`, `day`, `from`, `to`, `view: "rows"|"employees"`, `page: int ≥ 1`.

- [ ] Step 1: failing tests (deps injected: report, runs, tender, anchor):
  - "default day is the dashboard anchor and kind post_void"
  - "rows are numbered globally: page 2 starts at 16" and "run stores exactly the shown rows with day from the time column and their time/receipt/amount display values"
  - "header is per store-day and never summed; void/refund header null with header_note"
  - "approver_is_cashier true only when approver_id === employee_id on refunds"
  - "tender only fetched for post_void shown rows"
  - "window > 31 days → fixed message, no report call"
  - "result has no raw item ids and stays under 6000 chars for 15 rows"
  - "pending run created before the report with runId passed to ReportOpts; completed after"
  - "employees view returns ≤15 ranked rows and no selection rows"
  - digest: "a result with no_digest: true is never digested" (fixture > 6000 chars and ≥ 10 rows, so it would be digested without the marker)
  - "member naming a non-granted store → fixed message, no run row"; "row with no store has n null and is not stored"
  - Int: "tool writes a ready run and a pos_exceptions.run audit carrying runId"
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS + `npx tsc --noEmit`. Step 5: commit `refactor(exceptions): row facts helper` (step 0) then `feat(intel): chat tool runs the POS exceptions report with numbered rows`.

### Task 4: Write tools in the finding-action registry

**Files:**
- Create: `src/lib/intel/chat/exceptions-actions.ts`, `src/lib/intel/chat/exceptions-actions.test.ts`, `src/lib/intel/chat/exceptions-actions.int.test.ts`
- Modify: `src/lib/intel/chat/actions.ts` — keep `ACTION_TOOL_NAMES` unchanged; add `EXCEPTION_ACTION_TOOL_NAMES` (in `exceptions-actions.ts`) and make `isActionTool` true for both lists; at the TOP of `withActionGate` (propose), `actionPreview`, `actionAuditArgs`, `actionArgsForModel` branch `if (isExceptionAction(name)) return exceptions.<fn>(…)` before any `ActionToolName`-typed lookup; extend `ActionDeps` with `conversationId: string | null` and `usableProjectIds: ReadonlySet<string>` (from `usable`, `hook.ts:107`). No `conversationId` → PROPOSE refuses `no_run` (resume never needs it).
- Modify: `src/lib/intel/chat/hook.ts` (offer the two tools when `canMutate`; fill the new `ActionDeps` fields)
- Modify: `src/lib/intel/chat/actions.test.ts` (`:42` typed `ActionDeps` literal gains the new fields)
- Modify: `src/i18n/dictionaries/intel.ts` (card title + row lines + reminder, denial messages `intel.exceptions.denial.<code>`, AND the T6 code-built user-message strings `intel.exceptions.userMsg.*` — vi/en/zh; T6/T7 add no dictionary keys of their own for these)

**Interfaces:**
- Consumes: T2 (`loadUsableRun`, `pickRows`, `tightWindow`, `storesOf`), visibility-aware `heldCases(userId, …)` (`outcomes.ts:73-79`) — a case the member cannot see gives "Row n is already in an open case" without a ref —, `locateProject(userId, run.projectId)` + `storeGrantFor` against the selected store (grant may have shrunk since the run), `disabledFindingActions` (`${KIND_DEF[kind].primaryRule}:create_case` as `case-from-report.ts:73`), `createCaseFromReport`, `recordOutcomes` (T1 key), the turn's usable project ids and `conversationId` (T3 options).
- Produces: model schemas `{ run?: string /* ^R[A-Z2-7]{26}$ */; rows: number[] }` and `{ run?; rows; outcome; note }`; resolved schema `{ $resolved: { projectId, runId, kind, locationId, from, to, items: ItemRef[], idempotencyKey: string(uuid), outcome?, note? }, display: { kind, store, days: string[], count, amount /* sum of the selected rows' amounts */, rows: {n,time,receipt,amount}[], outcome?, note? } }`.
- Card: row lines (n, time, receipt, amount) come from the stored `RunRow` display values (no rescan at PROPOSE). `actionPreview` puts the title AND the row lines into `summary` (Constellation streams/speaks only `summary`, `route.ts:1603`).
- Refusal contract: model path returns `{ error: <code>, message: <English for the model> }`; users see `intel.exceptions.denial.<code>` (T6 resolves it, never shows `message`). EXECUTE result `{ done: true, message, case_ref? }` (case ref only here; narration args stay count/store/days/outcome). Every EXECUTE refusal carries `executed: false` (`actions.ts:299,313`).
- Denial codes → fixed messages (`unknown_rows` says which rows are valid in the latest table, e.g. "rows 16–30"); EXECUTE also maps `CaseDenial` `forbidden`, `items_in_open_case`, `multi_location`, `action_unavailable`: `no_run`, `stale_run`, `foreign_run`, `unknown_rows` (lists valid numbers), `mixed_stores` (names stores), `items_in_open_case` ("Row n is already in open case INC-…"), `forbidden`, `action_unavailable`, and at EXECUTE `items_not_in_evidence`, `window_too_large`, `not_found`, `empty_selection`.

- [ ] Step 1: failing unit tests:
  - "propose with $resolved-shaped args is refused"
  - "unknown row number → fixed message with valid range, no card"
  - "mixed stores → fixed message naming 00440 and 00441"
  - "held item → 'already in open case INC-2026-0001', no card"
  - "sealed window is the tight window of selected rows"
  - "card title/lines vi/en/zh; note shown verbatim; reminder present"
  - "audit args = {projectId, runId, kind, locationId, itemCount, outcome?} — no note, no item ids"
  - "narration args carry count/store/days/outcome, no ids; execute result carries case_ref"
  - "run made, grant removed → propose forbidden"; "disabled create_case action → action_unavailable"; "held case invisible to member → message without ref"
  - "execute uses sealed projectId even when the turn project differs"
  Integration (`exceptions-actions.int.test.ts`, pattern of `outcomes.int.test.ts`): "member cannot propose on another user's run / rows outside grant"; "same token confirmed twice → one case"; "second card for the same rows → items_in_open_case"; "mark_reviewed same sealed key twice → one set of rows, one pos_exceptions.review audit".
- [ ] Step 2: FAIL. Step 3: implement. Step 4: unit PASS, tsc clean (controller runs int). Step 5: commit `feat(intel): chat actions create cases and record outcomes from report rows`.

### Task 5: View builder with selection

**Files:**
- Modify: `src/lib/agent/view.ts` (`ViewDescriptor.selection?`; `exceptionsView(result, at): ViewDescriptor | null`; `viewFor(name, result, at, query?)` wrapper; `viewKey` includes `selection?.run` so two runs never dedupe to the older handle)
- Modify: `src/lib/agent/orchestrator.ts:383-385,414-416` and `src/app/api/conversations/[id]/route.ts:180-181` to call the dedicated builder before `worthShowing`
- Test: `src/lib/agent/view.test.ts`, `src/app/api/conversations/[id]/route.test.ts`

**Interfaces:**
- Consumes: T3 result contract (can be built from the contract alone; use fixtures).
- Produces: `ViewDescriptor.selection?: { run: string; kind: "post_void"|"void"|"refund"; actions: ("create_case"|"no_issue"|"coaching")[]; stores: string[] }`; table columns `#` first then fixed per-kind columns; rows include `n` and `store`; rows with `n: null` are shown without a checkbox. `selection` only when `can_act` and `run` is non-null. The `no_digest` marker is not shown.

- [ ] Step 1: failing tests: "1-row report yields a table with selection"; "# column first"; "employees view has no selection"; "other tools unchanged (snapshot of an existing derive case)"; "reload path builds the same selection for a stored 1-row result".
- [ ] Steps 2–5 as usual; commit `feat(chat): exceptions report view with row selection`.

### Task 6: `action` body path in `/api/chat`

**Files:**
- Modify: `src/app/api/chat/route.ts` (`isActionBody`, `handleAction`)
- Test: `src/app/api/chat/route.action.int.test.ts`

**Interfaces:**
- Placement: after `isConfirmBody` (`route.ts:461-462`), before `assertCanConsume` (`:465`); session, rate limit, `requireMutator`, `assertOrgActive` already ran (`:440-458`).
- Chain built like `handleConfirm` (`route.ts:1883-1893`), NOT resume: `intel = intelTurnOrLocked(userId, { lang, canMutate: true, conversationId, onOrgMcpResult })`; `internal = [...INTERNAL_TOOLS, ...intel.tools]`; `gateUnavailableActions(intel.guardDispatch(withSafety(makeDispatch(internal, {userId, orgId, now, lang, conversationId}, onEvent, undefined, "chat"), { internal, readAllow: await mcpReadAllow(userId), maxBytes })), intel.tools)`; catch `PendingWriteSignal` → `emitPendingWriteSuspend` with a fresh `assistantMsgId`, `LOCAL_ONLY_USAGE`, sealed model = `decideForUser({ orgId, userId, requested: <conversation row model>, kind: "chat" }).model`, `replyLang` = `resolveReplyLanguage` with the stored `replyLanguage` (as `:531`).
- Refusal: `streamText(convId, localized intel.exceptions.denial.<code>)` (`:1817`, persists). The code-built user message (`intel.exceptions.userMsg.*`) is inserted before dispatch.
- Add `exp` to the `pending_write` frame (`route.ts:1607`, `lib/chat/frames.ts`) from the stored card's `exp` (`:1621`).
- Produces: body `{ conversationId: string; action: { tool: "intel_exceptions_create_case"|"intel_exceptions_mark_reviewed"; run: string; rows: number[]; outcome?; note? }; mode?: "voice" }` → stream with a persisted code-built user message (localized "Create incident case: rows 1, 3 (00440)" / "Mark reviewed (no issue): rows 2 (00441)") then `pending_write` or a persisted fixed assistant refusal.

- [ ] Step 1: failing int tests: non-`R…` run → 400; 16 rows → refused; `$resolved` key in `action` → refused; `pending_write` frame carries `exp`; missing conversationId → 400; foreign conversation → 404; other tool name → 400; viewer → existing refusal; valid → user message persisted + `pending_write` frame; then `confirm` → case created; invalid rows → fixed assistant message, no frame; no `assertCanConsume` call (spy) but `decideForUser` called.
- [ ] Steps 2–5; commit `feat(chat): action body sends report-row actions through the write gate`.

### Task 7: `/chat` selection UI

**Files:**
- Modify: `src/components/chat/ResultTables.tsx`, `src/components/chat/MessageItem.tsx` (`:116`, prop threading), `src/components/chat/MessageList.tsx` (prop threading), `src/components/chat/ChatClient.tsx` (post action: push user bubble + assistant placeholder, then stream; keeps `actedRuns: Map<token, run>` filled when the action's `pending_write` arrives and, on a successful approve in `handleConfirm` (`:690-698`), passes `clearedRuns: Set<string>` down), `src/i18n/dictionaries/chat.ts` (UI labels only: checkbox, bar, note field, refresh-badges note)
- Test: `src/components/chat/ResultTables.test.tsx`, `ChatClient` test for action posting

**Interfaces:**
- Consumes: T5 `selection`; T6 body.
- Produces: `ResultTables` props `onAction?(a: { run; tool; rows: number[]; outcome?; note? }): void` and `clearedRuns?: ReadonlySet<string>`; checkboxes render only when `view.selection && onAction` (Constellation's `ConversationLog.tsx:126` passes no `onAction` → unchanged).

- [ ] Step 1: failing tests: checkbox per row labelled "Select row n"; select-all selects all held rows; bar shows "2 selected"; mixed stores disables actions with a hint; Reviewed requires note (button disabled until 1..500 chars); pressing Create calls `onAction` with `{tool:"intel_exceptions_create_case", run, rows:[1,3]}`; selection clears and the "Run the report again to refresh badges" note shows when the run is in `clearedRuns`; note input shows its count and caps at 500; views without `selection`, or with `selection` but no `onAction`, render exactly as before.
- [ ] Steps 2–5 incl. `npm run build`; commit `feat(chat): tick report rows and act from the chat table`.

### Task 8: Constellation selection UI

**Files:**
- Modify: `src/components/constellation/DisplayPanel.tsx`, `src/components/constellation/ConstellationClient.tsx` (keep matching exceptions view on action/confirm turns; chip clears on any new send and on `exp`), `src/components/constellation/useConstellationChat.ts` (`act(action)` sending the T6 body with `mode:"voice"`), constellation dictionary
- Test: `DisplayPanel.test.tsx`, `ConstellationClient.test.tsx`, `useConstellationChat.test.ts`

**Interfaces:**
- Consumes: T5, T6 (frame carries `exp`). Produces: `useConstellationChat().act(a)`; `PendingWrite.exp: number`; `onTurnStart(kind: "send" | "act" | "confirm")` — on `act`/`confirm` keep views with `selection` when the pending/acting tool is an exceptions tool or the `act` run equals `selection.run` (store `{run}` beside `pendingWrite` when `act` sends); on `send` behave as today. Keep `constellation-v2/ConstellationV2Client.tsx:15` compiling. Card row lines come from T4's `summary` (nothing to build here).

- [ ] Step 1: failing tests: checkboxes in both densities; select-all = all held rows with "15 selected" in focus density; selection survives density toggle; action turn keeps the view whose `selection.run` matches; deny keeps table + selection; chip cleared by a new `send`; chip shows expired after `exp`; note required, mixed-store disable and refresh-badges note in DisplayPanel; `ConstellationClient.turnReset.test.tsx:92` still passes for `send`.
- [ ] Steps 2–5 incl. `npm run build`; commit `feat(constellation): select report rows in the display panel`.

### Task 9: Spoken confirmation

**Files:**
- Create: `src/components/constellation/spoken-confirm.ts`, `spoken-confirm.test.ts`
- Modify: `src/components/constellation/ConstellationClient.tsx` (arm via a TTS-ended callback from `speakReply` (`:466-580`) for the turn that carried the chip; intercept final transcripts in `submitText`; hint TTS; disarm after 2 misses), `src/i18n/dictionaries/constellation.ts` (hint strings vi/en/zh, no approve words)

**Interfaces:**
- Produces: `normalizeUtterance(s: string): string`; `matchSpokenConfirm(lang: "vi"|"en"|"zh", utterance: string): "approve" | "deny" | null`; `decideSpoken(state: { chip: { token; exp; armedAt: number | null; turnSentSince: boolean } | null; misses: number; ttsEndedAt: number | null }, utterance, lang, now): { kind: "confirm"; approve: boolean; token } | { kind: "hint" } | { kind: "pass" } | { kind: "disarm" }`.

- [ ] Step 1: failing tests (decision table): every approve/deny phrase per language; "có", "ok", "yes", "được", "是", "好", "可以" → null; "không được", "不是", "ok cancel", "xác nhận đi" → null; not armed + "xác nhận" → hint (never pass); transcript 500 ms after TTS end → hint; expired → hint; turnSentSince → hint; deny phrase while not armed → hint; non-match while armed → hint, second → disarm, after disarm a non-match → pass but an exact approve/deny phrase → hint (chip still showing); no chip → pass. `turnSentSince` is defence in depth (T8 already clears the chip on send).
- [ ] Steps 2–5 incl. `npm run build`; commit `feat(constellation): confirm a pending action by an exact spoken phrase`.

## Waves
- W1: T1 ∥ T5 ∥ T9-pure (Steps of T9 on `spoken-confirm.ts` only; its ConstellationClient wiring runs after T8)
- W2: T2
- W3: T3 → T4 (sequential: both touch `hook.ts`)
- W4: T6 ∥ T7 (T7 mocks the route)
- W5: T8 → T9 wiring
- Then: full unit + integration (controller), `npm run build`, Opus whole-branch review, E2E (Chrome DevTools, local NRF POSLog: owner + member, `/chat` and `/constellation`; voice via typed transcript where the mic is unavailable), clean up test data.
