# POS Exceptions in Chat and Constellation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The chat agent (in `/chat` and `/constellation`) runs the POS exceptions report, shows numbered rows the user can tick or name by voice, and creates incident cases / records review outcomes through the existing confirm card — same checks and audit as the report page.

**Architecture:** A per-turn intel read tool runs `runExceptionReport` and stores a run snapshot (shown rows only); two write tools join the finding-action registry (PROPOSE → sealed `$resolved` → confirm card → EXECUTE via `createCaseFromReport`/`recordOutcomes`). A new `action` body on `POST /api/chat` sends UI clicks through the same tool+gate chain. A dedicated view builder adds `selection` to the table; `ResultTables` and `DisplayPanel` render checkboxes + action bar; Constellation adds a deterministic spoken-confirm matcher.

**Tech Stack:** Next.js 16, React 19, Drizzle/Postgres, zod, Vitest (`--project unit|integration`, never bare).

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
5. Double confirm (same token twice, or two cards for the same rows) → one case, one set of outcome rows, one audit. (T1, T4 integration tests)

---

### Task 1: Schema, migration and report/outcome hooks

**Files:**
- Modify: `src/db/schema.ts` (new `exceptionReportRun` table; `exceptionReview.idempotencyKey`)
- Create: `drizzle/0068_*.sql` via `npm run db:generate` (name as generated) + meta
- Modify: `src/lib/intel/exceptions/report.ts` (`ReportOpts.runId?: string`; include `runId` and `via` in the `pos_exceptions.run` audit target)
- Modify: `src/lib/intel/exceptions/outcomes.ts` (`RecordOutcomesInput.idempotencyKey?: string`; `onConflictDoNothing`; audit only when ≥1 row inserted)
- Test: `src/lib/intel/exceptions/report.test.ts`, `src/lib/intel/exceptions/outcomes.int.test.ts` (existing or new int file)

**Interfaces:**
- Produces: table `exception_report_run` columns `id uuid pk`, `orgId text not null`, `projectId text not null`, `userId text not null`, `conversationId text not null`, `query jsonb not null`, `rows jsonb not null default '[]'`, `total integer not null default 0`, `truncated boolean not null default false`, `status text not null default 'pending'` (check in `pending`,`ready`), `createdAt timestamp not null default now()`; index `(userId, conversationId, createdAt desc)`.
- Produces: `exception_review.idempotencyKey text null` + partial unique index on `(projectId, idempotencyKey, itemKind, itemId) WHERE idempotencyKey IS NOT NULL`.
- Produces: `ReportOpts = { via; onOrgMcpResult?; runId?: string }`; `recordOutcomes(userId, projectId, input & { idempotencyKey?: string })` returns the existing result shape with `inserted: number`.

- [ ] Step 1: failing tests — `report.test.ts`: "audit target carries runId and via when given" (stub audit dep, assert `{ runId: "r1", via: "chat" }` in target); `outcomes` int test: "same idempotencyKey twice inserts once and audits once" (second call `inserted === 0`, audit rows for action `pos_exceptions.review` count 1); "no key keeps append-only behaviour" (two rows).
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
  - `type RunRow = { n: number; ref: ItemRef; locationId: string; day: string }`
  - `runHandle(id: string): string` → `"R" + base32(uuid bytes)` (26 chars, `[A-Z2-7]`); `runIdOfHandle(h: string): string | null` (round-trip; anything else → null)
  - `createPendingRun(p: { id; orgId; projectId; userId; conversationId; query }): Promise<void>`
  - `completeRun(id: string, v: { rows: RunRow[]; total: number; truncated: boolean }): Promise<void>` (sets `status='ready'`)
  - `loadUsableRun(a: { userId; conversationId; usableProjectIds: ReadonlySet<string>; handle?: string; now: Date; maxAgeMs: number }): Promise<{ ok: true; run: { id; projectId; query; rows: RunRow[] } } | { ok: false; code: "no_run" | "stale_run" | "foreign_run" }>` — explicit `handle` ignores `maxAgeMs`; omitted → latest ready run of user+conversation, `stale_run` if older than `maxAgeMs` (30 min).
  - `pickRows(run, numbers: number[]): { ok: true; rows: RunRow[] } | { ok: false; code: "unknown_rows"; valid: number[] }`
  - `tightWindow(rows: RunRow[]): { from: string; to: string }` (`from = min(day)`, `to = addDays(max(day), 1)`)
  - `storesOf(rows: RunRow[]): string[]` (distinct, sorted)

- [ ] Step 1: failing tests — unit: handle round-trip; `runIdOfHandle("Fxxxx")`→null; `pickRows` unknown/duplicate; `tightWindow([{day:"2026-12-09"},{day:"2026-12-07"}])` → `{from:"2026-12-07", to:"2026-12-10"}`. Int: run of another user → `foreign_run`; another conversation → `foreign_run`; project not in usable set → `foreign_run`; pending run not returned; latest run 31 min old without handle → `stale_run`, same run by explicit handle → ok.
- [ ] Step 2: FAIL. Step 3: implement. Step 4: unit PASS (controller runs int). Step 5: commit `feat(intel): exception report run store and handles`.

### Task 3: Read tool `intel_exceptions_report`

**Files:**
- Create: `src/lib/intel/chat/exceptions-report-tool.ts`, `src/lib/intel/chat/exceptions-report-tool.test.ts`
- Modify: `src/lib/intel/chat/hook.ts` (add tool to the turn's tools; `IntelTurnOptions.conversationId?: string`)
- Modify: `src/app/api/chat/route.ts` (pass `conversationId: convId` into `intelChatTurn` options)
- Modify: `src/lib/agent/digest.ts` (exempt `intel_exceptions_report` by name)
- Modify: `src/i18n/dictionaries/...` only if the tool emits localized text (guidance stays English for the model)

**Interfaces:**
- Consumes: T1 `ReportOpts.runId`; T2 `createPendingRun`, `completeRun`, `runHandle`; `runExceptionReport`; `fillOriginalTender(ctx, saleIds, {via})`; `dashboardAnchor(ctx.bp.asOfOverride, undefined, await asOfOf(ctx)) ?? asOfDate(new Date(), ctx.bp.timezone)`; page helpers for row meta (`itemKeyOf`, alert/case/outcome badges as in `src/app/(app)/home/exceptions/page.tsx` `kindModel`).
- Produces: result JSON (the contract T5 reads — every key always present):
  ```
  { run: string, as_of: string, kind: "post_void"|"void"|"refund", window: {from,to}, page: number, total: number,
    more_available: boolean, coverage: { missing: {store,day}[], truncated: boolean },
    header: null | {store, day, count, amount, min_count, min_amount, alerted}[],
    header_note: string | null,
    rows: { n, store, time, receipt, amount, employee, reason, minutes_to_void, tender, has_receipt,
            approver_is_cashier, in_alert, in_case, reviewed }[],   // ≤15, nulls for absent
    employees: null | { rank, store, employee, transactions, rate, peer_rate, gap, low_volume }[],
    can_act: boolean, guidance: string }
  ```
- Args schema (strict, all optional): `kind`, `stores: string[]`, `day`, `from`, `to`, `view: "rows"|"employees"`, `page: int ≥ 1`.

- [ ] Step 1: failing tests (deps injected: report, runs, tender, anchor):
  - "default day is the dashboard anchor and kind post_void"
  - "rows are numbered globally: page 2 starts at 16" and "run stores exactly the shown rows with day from the time column"
  - "header is per store-day and never summed; void/refund header null with header_note"
  - "approver_is_cashier true only when approver_id === employee_id on refunds"
  - "tender only fetched for post_void shown rows"
  - "window > 31 days → fixed message, no report call"
  - "result has no raw item ids and stays under 6000 chars for 15 rows"
  - "pending run created before the report with runId passed to ReportOpts; completed after"
  - "employees view returns ≤15 ranked rows and no selection rows"
  - digest: "intel_exceptions_report is never digested"
- [ ] Step 2: FAIL. Step 3: implement. Step 4: PASS + `npx tsc --noEmit`. Step 5: commit `feat(intel): chat tool runs the POS exceptions report with numbered rows`.

### Task 4: Write tools in the finding-action registry

**Files:**
- Create: `src/lib/intel/chat/exceptions-actions.ts`, `src/lib/intel/chat/exceptions-actions.test.ts`, `src/lib/intel/chat/exceptions-actions.int.test.ts`
- Modify: `src/lib/intel/chat/actions.ts` (extend `ACTION_TOOL_NAMES`/`isActionTool`; dispatch PROPOSE/EXECUTE, `actionPreview`, `actionAuditArgs`, `actionArgsForModel`, `gateUnavailableActions` to the new module for the two names)
- Modify: `src/lib/intel/chat/hook.ts` (offer the two tools when `canMutate`)
- Modify: `src/i18n/dictionaries/intel.ts` (card titles, row lines, reminder, denial messages vi/en/zh)

**Interfaces:**
- Consumes: T2 (`loadUsableRun`, `pickRows`, `tightWindow`, `storesOf`), `holdingCases(projectId, refs)`, `createCaseFromReport`, `recordOutcomes` (T1 key), the turn's usable project ids and `conversationId` (T3 options).
- Produces: model schemas `{ run?: string; rows: number[] }` and `{ run?; rows; outcome; note }`; resolved schema `{ $resolved: { projectId, runId, kind, locationId, from, to, items: ItemRef[], idempotencyKey: string(uuid), outcome?, note? }, display: { kind, store, days: string[], count, amount, rows: {n,time,receipt,amount}[], outcome?, note? } }`.
- Denial codes → fixed messages: `no_run`, `stale_run`, `foreign_run`, `unknown_rows` (lists valid numbers), `mixed_stores` (names stores), `items_in_open_case` ("Row n is already in open case INC-…"), `forbidden`, `action_unavailable`, and at EXECUTE `items_not_in_evidence`, `window_too_large`, `not_found`, `empty_selection`.

- [ ] Step 1: failing unit tests:
  - "propose with $resolved-shaped args is refused"
  - "unknown row number → fixed message with valid range, no card"
  - "mixed stores → fixed message naming 00440 and 00441"
  - "held item → 'already in open case INC-2026-0001', no card"
  - "sealed window is the tight window of selected rows"
  - "card title/lines vi/en/zh; note shown verbatim; reminder present"
  - "audit args = {projectId, runId, kind, locationId, itemCount, outcome?} — no note, no item ids"
  - "narration args carry count/store/days/case ref, no ids"
  - "execute uses sealed projectId even when the turn project differs"
  Integration: "member cannot propose on another user's run / rows outside grant"; "confirm twice → one case"; "mark_reviewed confirm twice → one set of rows".
- [ ] Step 2: FAIL. Step 3: implement. Step 4: unit PASS, tsc clean (controller runs int). Step 5: commit `feat(intel): chat actions create cases and record outcomes from report rows`.

### Task 5: View builder with selection

**Files:**
- Modify: `src/lib/agent/view.ts` (`ViewDescriptor.selection?`; `exceptionsView(result, at): ViewDescriptor | null`; `viewFor(name, result, at, query?)` wrapper)
- Modify: `src/lib/agent/orchestrator.ts:383-385,414-416` and `src/app/api/conversations/[id]/route.ts:180-181` to call the dedicated builder before `worthShowing`
- Test: `src/lib/agent/view.test.ts`, conversations reload test (existing file for that route)

**Interfaces:**
- Consumes: T3 result contract (can be built from the contract alone; use fixtures).
- Produces: `ViewDescriptor.selection?: { run: string; kind: "post_void"|"void"|"refund"; actions: ("create_case"|"no_issue"|"coaching")[]; stores: string[] }`; table columns `#` first then fixed per-kind columns; rows include `n` and `store`. `selection` only when `can_act` and view is rows.

- [ ] Step 1: failing tests: "1-row report yields a table with selection"; "# column first"; "employees view has no selection"; "other tools unchanged (snapshot of an existing derive case)"; "reload path builds the same selection for a stored 1-row result".
- [ ] Steps 2–5 as usual; commit `feat(chat): exceptions report view with row selection`.

### Task 6: `action` body path in `/api/chat`

**Files:**
- Modify: `src/app/api/chat/route.ts` (`isActionBody`, `handleAction`)
- Test: `src/app/api/chat/route.action.int.test.ts`

**Interfaces:**
- Consumes: T4 tools via the same chain `gateUnavailableActions(intel.guardDispatch(withSafety(makeDispatch(...))))`, `emitPendingWriteSuspend`, `decideForUser`.
- Produces: body `{ conversationId: string; action: { tool: "intel_exceptions_create_case"|"intel_exceptions_mark_reviewed"; run: string; rows: number[]; outcome?; note? }; mode?: "voice" }` → stream with a persisted code-built user message (localized "Create incident case: rows 1, 3 (00440)" / "Mark reviewed (no issue): rows 2 (00441)") then `pending_write` or a persisted fixed assistant refusal.

- [ ] Step 1: failing int tests: missing conversationId → 400; foreign conversation → 404; other tool name → 400; viewer → existing refusal; valid → user message persisted + `pending_write` frame; then `confirm` → case created; invalid rows → fixed assistant message, no frame; no `assertCanConsume` call (spy) but `decideForUser` called.
- [ ] Steps 2–5; commit `feat(chat): action body sends report-row actions through the write gate`.

### Task 7: `/chat` selection UI

**Files:**
- Modify: `src/components/chat/ResultTables.tsx`, `src/components/chat/ChatClient.tsx` (post action: push user bubble + assistant placeholder, then stream), `src/i18n/dictionaries/chat.ts` (or the dictionary ResultTables uses)
- Test: `src/components/chat/ResultTables.test.tsx`, `ChatClient` test for action posting

**Interfaces:**
- Consumes: T5 `selection`; T6 body.
- Produces: `ResultTables` prop `onAction?(a: { run; tool; rows: number[]; outcome?; note? }): void`.

- [ ] Step 1: failing tests: checkbox per row labelled "Select row n"; select-all selects all held rows; bar shows "2 selected"; mixed stores disables actions with a hint; Reviewed requires note (button disabled until 1..500 chars); pressing Create calls `onAction` with `{tool:"intel_exceptions_create_case", run, rows:[1,3]}`; selection clears after a successful confirm result; views without `selection` render exactly as before.
- [ ] Steps 2–5 incl. `npm run build`; commit `feat(chat): tick report rows and act from the chat table`.

### Task 8: Constellation selection UI

**Files:**
- Modify: `src/components/constellation/DisplayPanel.tsx`, `src/components/constellation/ConstellationClient.tsx` (keep matching exceptions view on action/confirm turns; chip clears on any new send and on `exp`; chip summary carries row lines), `src/components/constellation/useConstellationChat.ts` (`act(action)` sending the T6 body with `mode:"voice"`), constellation dictionary
- Test: `DisplayPanel.test.tsx`, `ConstellationClient.test.tsx`, `useConstellationChat.test.ts`

**Interfaces:**
- Consumes: T5, T6. Produces: `useConstellationChat().act(a)`; `PendingWrite` gains `exp?: number` if the frame carries it (else computed from receipt time + 5 min).

- [ ] Step 1: failing tests: checkboxes in both densities; select-all = all held rows with "15 selected" in focus density; selection survives density toggle; action turn keeps the view whose `selection.run` matches; deny keeps table + selection; chip cleared by a new `send`; chip shows expired after `exp`.
- [ ] Steps 2–5 incl. `npm run build`; commit `feat(constellation): select report rows in the display panel`.

### Task 9: Spoken confirmation

**Files:**
- Create: `src/components/constellation/spoken-confirm.ts`, `spoken-confirm.test.ts`
- Modify: `src/components/constellation/ConstellationClient.tsx` (arm after chip summary TTS ends; intercept final transcripts in `submitText`; hint TTS; disarm after 2 misses)

**Interfaces:**
- Produces: `normalizeUtterance(s: string): string`; `matchSpokenConfirm(lang: "vi"|"en"|"zh", utterance: string): "approve" | "deny" | null`; `decideSpoken(state: { chip: { token; exp; armedAt: number | null; turnSentSince: boolean } | null; misses: number; ttsEndedAt: number | null }, utterance, lang, now): { kind: "confirm"; approve: boolean; token } | { kind: "hint" } | { kind: "pass" } | { kind: "disarm" }`.

- [ ] Step 1: failing tests (decision table): every approve/deny phrase per language; "có", "ok", "yes", "được", "是", "好", "可以" → null; "không được", "不是", "ok cancel", "xác nhận đi" → null; not armed + "xác nhận" → hint (never pass); transcript 500 ms after TTS end → hint; expired → hint; turnSentSince → hint; non-match while armed → hint, second → disarm, after disarm → pass; no chip → pass.
- [ ] Steps 2–5 incl. `npm run build`; commit `feat(constellation): confirm a pending action by an exact spoken phrase`.

## Waves
- W1: T1 ∥ T5 ∥ T9-pure (Steps of T9 on `spoken-confirm.ts` only; its ConstellationClient wiring runs after T8)
- W2: T2
- W3: T3 → T4 (sequential: both touch `hook.ts`)
- W4: T6 ∥ T7 (T7 mocks the route)
- W5: T8 → T9 wiring
- Then: full unit + integration (controller), `npm run build`, Opus whole-branch review, E2E (Chrome DevTools, local NRF POSLog: owner + member, `/chat` and `/constellation`; voice via typed transcript where the mic is unavailable), clean up test data.
