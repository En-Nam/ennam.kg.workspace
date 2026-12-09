# Checkpoint: claude — 2026-12-09 (due reminder lead, Huy feedback)

## What was done
- LAAM (task/improve_by_feedback_19112026): "Nhắc trước hạn" choice in both create-task forms (6h/12h/1/2/3 days = leads 6/12/39/63/87 h before end of due day in PROJECT zone); new nullable `task.dueReminderLeadHours` (migration 0061; null = 39h); API validates against DUE_REMINDER_LEADS; deadline sweep + nextReminderOf use per-task lead; card says "{lead} trước hạn".
- Spec/plan: LAAM/docs/superpowers/{specs,plans}/2026-12-09-due-reminder-lead*.md
- Clarified with user: meeting said "3 reminders" but code has 2 (due_soon + overdue); Huy wants the before-due lead selectable, ONE reminder, not recurring (research: Asana/ClickUp/Monday default one-shot; repeats always need a stop condition).

## Verified
- npm test 10076 pass, intel int tests (deadline sweep 19/19), tsc, eslint, build.
- E2E on :3900 (local migration applied via `npm run db:migrate`, DATABASE_URL = laam-postgres :5500): owner.tlog created "Review pricing" on finding aa4d7539 (PH-001) for member.tlog, due 2026-12-10, lead 12h → DB lead=12; member sees bell "You were assigned a task", finding card "Next reminder: 12 hours before it is due". Screenshots .superpowers/action-icons/e2e-*.png.
- Found + fixed: picker used browser zone; project is America/New_York → now uses project zone.

## Later the same session
- Option B (user decision): restricted assigners only assign to self or people whose stores ⊆ theirs (`assignableBy` in access.ts; ownerCandidates/ownerChoices/chat handles use `assignerOf(ctx)`); API returns 400 for upward assignment.
- Non-approval tasks: "Approve" → "Nhận việc/Accept", decision shown "đã nhận việc"; approval-required keeps "Duyệt". UI only; server permissions unchanged. e2e/intel-smoke.spec.ts clicks /approve|accept/i.
- Layout: date clear ✕ inside the date field; lead picker full width.

- Recall: POST /api/intel/tasks/[id]/recall (creator or senior; denyRecall), planRecallTask → cancelled + event task_cancelled{cause:"recalled"} + tasks_withdrawn; task_recalled notice (bell+mail). denyDecision on non-approval tasks = assignee only. Route inventory + isolation case intel-task.recall-foreign added. E2E on :3900 verified (owner recall → member bell "Việc đã được thu hồi").
- Due-soon notice text no longer says "tomorrow".
- Open question to user: finding stays on Home in Monitoring after task done (closes only via Record result / Dismiss); proposed "việc xong, chờ ghi nhận kết quả" badge + notice to creator — awaiting answer.

- Evidence panel autoloads on mount (was click-to-load by design; each finding view now reads 25 rows from the source). Evidence table cells vertical-align middle.
- Orphaned findings: Home "carried" block (findings off the brief with an open task; carriedItems in derive.ts, openTasksOfProject/findingsByIds in read.ts) + new /home/findings All findings page (built by a parallel agent; findings-list.ts / findings-list-load.ts, in-memory filter — won't scale to thousands per project). Test PH-001 task data was deleted from local DB on user request.

## Notes / risks
- Test task ab4ff369… left in local DB (member.tlog, PH-001) — delete if unwanted.
- Pre-existing: assignee sees "Approve" on own non-approval task (not touched).
- Prod deploy needs migration 0061 (nullable add column, cheap).
