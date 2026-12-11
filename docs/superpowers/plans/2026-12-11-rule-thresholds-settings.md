# Rule thresholds settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owners/admins set the numbers of a rule's threshold per analysis project or per store, through named pack params, with history, and every finding/case records the threshold it used.

**Architecture:** Packs declare `params` per rule and reference them by name in `condition`, severity tiers, `impact`, `driver.expr` and `min_sample`. LAAM resolves each param separately along store → project → pack (`rule_override` rows), injects them as expression variables, stores the effective params + source on the finding and freezes them on the case. A new admin API + a "Ngưỡng cảnh báo" section on the project settings page edit them.

**Tech Stack:** LAAM (Next.js 16, TypeScript, Drizzle/Postgres, zod, Vitest), ennam.kg.packs (YAML).

**Spec:** `docs/superpowers/specs/2026-12-11-rule-thresholds-settings-design.md` — the sections "Bổ sung sau review 2" and "Bổ sung sau re-review 3" override the earlier sections. Decisions: `.serena/memories/decisions/nrf-poslog-demo-and-rule-thresholds.md`.

## Execution order

Tasks 1 → 2 → 6 → 3 → 4 → 5 (Task 6 needs the schema and engine; Tasks 3–5 test against converted packs).

## Global Constraints

- Repos: `LAAM/` and `ennam.kg.packs/` (nested git repos), branch `task/improve_by_feedback_19112026`. No push, merge, tag or pack version bump in this plan (pack 0.7.8 bump/tag belongs to the NRF plan).
- Agents never run `git stash`, `checkout`, `reset`; commit only their own paths. One integration-test runner at a time.
- LAAM tests: always `npx vitest run --project unit <path>` or `--project integration <path>`, never bare.
- Code comments and commit messages in English. Every user-facing string in vi, en and zh.
- Migrations: `npm run db:generate` → commit `drizzle/` → `npm run db:migrate`; never hand-edit a snapshot; latest is 0065.
- Every new HTTP handler: entry in `src/test/route-inventory.ts` + isolation case in `src/test/isolation/cases.ts`.
- Before the last commit of a UI task: `npm run build` must pass.
- Precedence: store → project → pack, resolved PER FIELD/PARAM; the level order is one exported list.
- Only owner/admin edit (`adminSession(true)`); store managers never.
- A pack WITHOUT `params` (0.7.7) must load and evaluate exactly as today.

## Review Focus

1. Owner saves a project-wide value, then a store value → the store value is used for that store, the project value elsewhere (Task 2 test `store value wins over project value`).
2. A pack update renames a param or narrows its range → that param falls back to the pack default, the rule still runs, a run note says why (Task 2 test `stale param falls back`).
3. API receives a value outside the pack's min/max, an unknown param, or a store not in the project → 400, nothing written (Task 4 tests).
4. Pack 0.7.7 (no params) loads and every rule result is unchanged (Task 1 + Task 6 equivalence test).
5. A threshold changed after a case was opened → the case/PDF still shows the threshold that produced it (Task 3 test).

---

### Task 1: Pack schema and loader accept `params`

**Files:**
- Modify: `LAAM/src/lib/intel/pack/schema.ts` (ruleSchema ~63-98, `ruleVariables` ~26)
- Modify: `LAAM/src/lib/intel/pack/loader.ts` (`validate` ~113-125)
- Test: `LAAM/src/lib/intel/pack/schema.test.ts`, `LAAM/src/lib/intel/pack/loader.test.ts`

**Interfaces:**
- Produces:
  - `paramSchema = z.strictObject({ default: z.number(), min: z.number(), max: z.number(), unit: z.enum(["count","currency","percent","days","ratio"]), label: z.strictObject({ en: z.string().min(1), vi: z.string().min(1), zh: z.string().min(1).optional() }) })`
  - `ruleSchema.params?: Record<ident, RuleParam>`; `min_sample?: number | string` (string = a param name)
  - `export type RuleParam = z.output<typeof paramSchema>`
  - `export const RESERVED_PARAM_NAMES: readonly string[]` = system variables (`value, numerator, denominator, sample_size, compare_value, days_hit`) + `and, or, not, true, false, abs, min, max`
  - `ruleVariables(r)` returns system vars + `Object.keys(r.params ?? {})`
  - `export function minSampleOf(r: Rule, params: Readonly<Record<string, number>>): number | undefined`

- [ ] **Step 1: Write failing tests** — `schema.test.ts`: `"params: default must be within [min, max]"` (default 300, max 200 → error), `"params: reserved name refused"` for each of `value`, `compare_value`, `and`, `min`; `"min_sample accepts a number or a declared param name"`. `loader.test.ts`: `"condition may use a declared param"` (`sample_size >= min_count` with `params.min_count`), `"condition using an undeclared name fails"`, `"min_sample naming an undeclared param fails"`, `"a rule without params loads unchanged"` (deep-equal of a 0.7.7-style rule before/after).
- [ ] **Step 2: Run** `npx vitest run --project unit src/lib/intel/pack` → new tests FAIL.
- [ ] **Step 3: Implement** the schema additions (superRefine: default in range, min ≤ max, names not reserved, `min_sample` string must be a declared param) and loader validation using `ruleVariables`. `count_days` keeps `DAY_VARIABLES` only (params not allowed there — comment it).
- [ ] **Step 4: Run** the same command → PASS; also `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(intel): rule params in the pack schema and loader`.

### Task 2: Engine — per-param precedence, injection, stale fallback

**Files:**
- Modify: `LAAM/src/lib/intel/overrides.ts` (whole precedence + `resolveRule`)
- Modify: `LAAM/src/lib/intel/engine/rules.ts` (evaluation ~300-470, `RuleCandidate`)
- Test: `LAAM/src/lib/intel/overrides.test.ts`, `LAAM/src/lib/intel/engine/rules.test.ts`

**Interfaces:**
- Consumes: Task 1 `RuleParam`, `ruleVariables`, `minSampleOf`.
- Produces:
  - `export const OVERRIDE_LEVELS = ["location", "customer"] as const` (most specific first; "category" stays supported by the engine but is out of this UI round) and `export type OverrideLevel`
  - `export type ParamSource = "pack" | OverrideLevel`
  - `export interface EffectiveParams { values: Record<string, number>; sources: Record<string, ParamSource>; notes: string[] }`
  - `resolveRule(rule, rows, dims): { rule: Rule; source: ParamSource; params: EffectiveParams }` — every override field (`condition`, `severity`, `impact`, `min_sample`, `cooldown_days`, `disabled_reason`, `threshold_status/note`) and every param is taken from the first level in `OVERRIDE_LEVELS` that sets it, else the pack. A level's `condition` wins over params at that level (rule then reported as custom expression).
  - `ruleOverrideValue` gains `params: z.record(z.string(), z.number()).optional()`; `params` counts as `setsThreshold`.
  - `RuleCandidate.thresholdParams: EffectiveParams`
- [ ] **Step 1: Write failing tests** (`overrides.test.ts`): `"store value wins over project value"` (project `min_count:3`, store 00440 `min_count:1` → 00440 gets 1, source `location`; other store gets 3, source `customer`); `"param missing at store falls back to project then pack"` (store sets `min_count` only → `min_amount` from project if set, else pack 200); `"stale param falls back"` (stored `min_amonut` unknown, or `min_count: 99` above new max 50 → pack default, `notes` contains `param_out_of_range` / `unknown_param`, no throw); `"params override marks the threshold confirmed"`; `"condition override at a level wins over params at that level"`. Replace the old test that asserted customer-before-location precedence, keeping its "why" comment updated to the owner decision (2026-12-11).
- [ ] **Step 2: Write failing tests** (`rules.test.ts`): `"params are variables of condition, severity, impact and min_sample"` (RET-VOID-002 shape: 1 post-void $106.50 → no hit with defaults, hit with store `min_count:1`); `"severityReason shows numbers, not param names"` (reason `warning: value <= 0.95 * compare_value` style with the number substituted); `"candidate carries thresholdParams with sources"`.
- [ ] **Step 3: Run** `npx vitest run --project unit src/lib/intel/overrides.test.ts src/lib/intel/engine/rules.test.ts` → FAIL.
- [ ] **Step 4: Implement** in `overrides.ts` and `rules.ts`: vars = system vars + `params.values`; `min_sample` via `minSampleOf`; out-of-range/unknown stored params → default + note (pushed through the existing `note()` path); substitute numbers into `severityReason`. Update the file header comment of `overrides.ts` to the new order and why.
- [ ] **Step 5: Run** same + `npx vitest run --project unit src/lib/intel` → PASS (all existing intel tests green).
- [ ] **Step 6: Commit** `feat(intel): per-param threshold precedence store > project > pack`.

### Task 3: Persist thresholds on finding and case; history table

**Files:**
- Modify: `LAAM/src/db/schema.ts` (`findings` ~1380, `incidentCase`, new `ruleOverrideHistory`)
- Create: `LAAM/drizzle/0066_*.sql` (generated)
- Modify: `LAAM/src/lib/intel/pipeline.ts` (~356-397 `values`), `LAAM/src/lib/intel/cases/service.ts` (~152 insert), `LAAM/src/lib/intel/cases/export.ts` + `pdf.ts` ("Detected by"), `LAAM/src/i18n/dictionaries/cases.ts`
- Test: `LAAM/src/lib/intel/pipeline.int.test.ts` (or the existing finding-write int test), `LAAM/src/lib/intel/cases/service.int.test.ts`, `LAAM/src/lib/intel/cases/pdf.test.ts`

**Interfaces:**
- Consumes: Task 2 `EffectiveParams`.
- Produces:
  - `findings.thresholdParams jsonb null` and `incidentCase.thresholdParams jsonb null` — shape `{ values: Record<string,number>; sources: Record<string,ParamSource> }` (no notes)
  - table `rule_override_history(id text pk, projectId fk cascade, targetKey text, scopeKey text, old jsonb null, new jsonb null, userId fk set null, at timestamp default now)` + index `(projectId, at desc)`
  - `CasePdfInput.finding.thresholdParams?: { values: Record<string,number> } | null`
  - i18n `cases.pdf.thresholds`: vi `Ngưỡng: {list}`, en `Threshold: {list}`, zh `阈值：{list}`
- [ ] **Step 1: Write failing tests:** pipeline int `"finding stores thresholdParams and refreshes them each run"`; case int `"case freezes thresholdParams at creation"` (create case, then change the finding's thresholdParams, re-read the case → old values); pdf unit `"Detected by lists the threshold numbers"` (vi packet contains `Ngưỡng:` and `min_count = 1`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** schema + `npm run db:generate` (check `npm run db:generate` reports no changes afterwards), pipeline write, case copy next to `ruleVersion`, PDF line from the CASE row (never the finding).
- [ ] **Step 4: Run** `npx vitest run --project unit src/lib/intel/cases` then `npx vitest run --project integration src/lib/intel/cases src/lib/intel/pipeline.int.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(intel): findings and cases record the threshold used; override history table`.

### Task 4: Admin API for thresholds

**Files:**
- Create: `LAAM/src/app/api/intel/admin/projects/[id]/thresholds/route.ts` (GET, PUT, DELETE)
- Create: `LAAM/src/lib/intel/admin/thresholds.ts` (repo + view)
- Modify: `LAAM/src/lib/intel/admin/schemas.ts`, `LAAM/src/test/route-inventory.ts`, `LAAM/src/test/isolation/cases.ts`
- Test: `LAAM/src/lib/intel/admin/thresholds.int.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3; `adminSession`, `parseBody`, `adminErrorResponse`, `inActorOrg`, `sourceStoreCodes`.
- Produces:
  - `GET ?location=<code>` → `{ rules: ThresholdRuleView[]; history: ThresholdHistoryView[] }` where `ThresholdRuleView = { ruleId, name: {en,vi}, editable: boolean /* false when a custom condition is active */, params: { name, label, unit, min, max, pack: number, value: number, source: ParamSource }[], status: "default"|"edited" }`; history newest first, max 50.
  - `PUT` body `thresholdBody = z.strictObject({ ruleId: z.string(), location: z.string().optional(), params: z.record(z.string(), z.number()) })` → merges into the row's `value` (keeps foreign keys like `condition`, `cooldown_days`), writes `rule_override_history` and `audit_log` action `intel.threshold.update` in one transaction.
  - `DELETE ?ruleId=&location=` → removes only `params` from the row (deletes the row when nothing else is left), history + audit `intel.threshold.reset`.
  - Errors 400: unknown rule, rule without params, unknown param, value outside min/max, location not in `sourceStoreCodes` (on source timeout: allow stores seen in findings and scopes only), severity tiers out of order for the comparison direction (direction inferred from each tier's operator; if it cannot be inferred the tier param is not editable).
- [ ] **Step 1: Write failing int tests:** `"owner reads pack defaults with sources"`, `"PUT store value then GET shows source location"`, `"PUT keeps an existing condition/cooldown key"`, `"out-of-range, unknown param, unknown store → 400 and nothing written"`, `"DELETE restores the default and logs history"`, `"member (store manager) gets 403"`, isolation case `"other org's project is 404"`.
- [ ] **Step 2: Run** `npx vitest run --project integration src/lib/intel/admin/thresholds.int.test.ts` → FAIL.
- [ ] **Step 3: Implement** route + repo + inventory/isolation entries.
- [ ] **Step 4: Run** the int test + `npx vitest run --project integration src/test/isolation` → PASS.
- [ ] **Step 5: Commit** `feat(intel): admin API for rule thresholds with history`.

### Task 5: UI — "Ngưỡng cảnh báo" section and finding shortcut

**Files:**
- Create: `LAAM/src/components/intel/admin/ThresholdsSection.tsx` (+ `.test.tsx`)
- Modify: `LAAM/src/components/intel/admin/ProjectDetail.tsx` (after `ScheduleSection`, ~66-74), `adminApi.ts` (`getThresholds`, `putThreshold`, `resetThreshold`), `LAAM/src/i18n/dictionaries/intelAdmin.ts`, the finding detail action panel (shortcut link)
- Test: `ThresholdsSection.test.tsx`, finding detail test

**Interfaces:**
- Consumes: Task 4 API and view types.
- Produces: section with id `thresholds`, each rule block anchor `threshold-<ruleId>`; store picker ("Tất cả cửa hàng" + project stores from `adminApi.options`); per param a number input with unit and bounds, the source text ("· từ toàn dự án" / "· riêng cửa hàng này" / "· mặc định"), Lưu, Khôi phục mặc định; a non-editable rule shows "Biểu thức riêng (chỉ đọc)"; collapsed history; note "Áp dụng từ lần phân tích kế tiếp". Finding page: owner/admin see `Ngưỡng: … · Chỉnh` linking to `/settings/business-projects/<id>#threshold-<ruleId>`; others see only the numbers.
- [ ] **Step 1: Write failing tests:** `"shows pack defaults and the source of each value"`, `"saving a store value calls putThreshold with location"`, `"input outside bounds blocks Save"`, `"reset calls resetThreshold"`, `"custom-expression rule is read-only"`, finding page `"owner sees Chỉnh link with the rule anchor; member does not"`. i18n test: every new key has vi/en/zh.
- [ ] **Step 2: Run** `npx vitest run --project unit src/components/intel/admin src/components/intel/detail` → FAIL.
- [ ] **Step 3: Implement**, reusing `adminUi.tsx`/`adminStyles.ts` patterns of `ScheduleSection`.
- [ ] **Step 4: Run** tests → PASS; `npx tsc --noEmit`; `npm run build` → success.
- [ ] **Step 5: Commit** `feat(intel): alert thresholds section on project settings`.

### Task 6: Packs — convert rules to params; prove defaults unchanged

**Files:**
- Modify: `ennam.kg.packs/retail/laam/rules.yaml`, `ennam.kg.packs/pharmacy/laam/rules.yaml`, `ennam.kg.packs/CHANGELOG.md` (Unreleased entry, no version bump)
- Create: `LAAM/src/lib/intel/pack/fixtures/rules-0.7.7-expressions.json` (old condition / severity / impact / driver strings per rule, extracted once from the packs at commit 794de06)
- Create: `LAAM/src/lib/intel/pack/params-equivalence.test.ts`
- Modify: `LAAM/src/lib/intel/pack/packs-content.test.ts` (PROVISIONAL map ~37-46, "thresholds are copied from the request" ~136-160 → expression + param defaults; new guards)

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces (pack data): every one of the 17 retail + 2 pharmacy rules with a numeric condition gets `params` whose defaults equal the replaced literals **in the same unit**; the 5 rules whose lowest tier repeats the trigger (RET-SALES-001 warning, RET-MARGIN-001 warning, RET-VENDOR-001 warning, RET-INV-003 medium, PH-MARGIN-001 high) use the trigger param in that tier, other tiers own params; RET-REF-004 and RET-X-REPRINT-001 get `min_count` default 1; RET-VOID-001 `min_sample` 50 becomes a param; RET-VOID-002 exactly `params: { min_count: {default 2, min 1, max 50, unit count}, min_amount: {default 200, min 0, max 100000, unit currency} }`, `condition: "sample_size >= min_count or value >= min_amount"`. Labels vi + en (+ zh where the pack has zh). Rule `version` NOT bumped.
- [ ] **Step 1: Write failing test** `params-equivalence.test.ts`: `"every rule expression gives the same result with default params"` — for each rule and each of condition, every severity tier, impact, driver.expr: evaluate the fixture's old string and the new expression with default params on a grid built from the rule's literals (each literal, literal ± 1e-9, 0, 2× literal) for every variable; boolean equality for conditions/tiers, numeric equality for impact/driver. Guard tests in `packs-content.test.ts`: `"no severity tier repeats the trigger literal"`, `"every params default is within bounds and labelled in vi and en"`.
- [ ] **Step 2: Run** `npx vitest run --project unit src/lib/intel/pack` → FAIL (packs not converted).
- [ ] **Step 3: Convert** the packs' YAML; update CHANGELOG ("params cho ngưỡng; kết quả mặc định không đổi").
  Add to `ennam.kg.packs/PACK-PUBLISHING-GUIDE.md`: how to declare `params` (unit = the replaced literal's unit, bounds, labels), and that renaming a rule or a param orphans stored customer thresholds (`unknownOverrideTargets` / param fallback) — keep names stable.
- [ ] **Step 4: Run** `npx vitest run --project unit src/lib/intel` → PASS; then the full LAAM unit suite `npx vitest run --project unit` → no new failure.
- [ ] **Step 5: Commit** (two repos, own paths only): packs `feat(packs): named threshold params for every numeric rule (defaults unchanged)`; LAAM `test(intel): params equivalence and pack guards`.
