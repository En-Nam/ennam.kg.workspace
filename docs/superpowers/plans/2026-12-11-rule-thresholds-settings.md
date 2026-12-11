# Rule thresholds settings Implementation Plan (v2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owners/admins set the numbers of a rule's threshold per analysis project or per store, through named pack params, with history, and every finding/case records the threshold it used.

**Architecture:** Packs declare `params` per rule and use them by name in `condition`, severity tiers, `impact`, `driver.expr` and `min_sample`. LAAM resolves every override field and every param separately along store → category → project → pack (`rule_override` rows), injects params as expression variables, stores effective params (+ source, + labels on the case) on findings and freezes them on cases. An admin API and a "Ngưỡng cảnh báo" section on the project settings page edit them.

**Tech Stack:** LAAM (Next.js 16, TypeScript, Drizzle/Postgres, zod, Vitest), ennam.kg.packs (YAML).

**Spec:** `docs/superpowers/specs/2026-12-11-rule-thresholds-settings-design.md` (its "Bổ sung …" sections override earlier ones). Decisions: `.serena/memories/decisions/nrf-poslog-demo-and-rule-thresholds.md`. Plan review v1: `.superpowers/sdd/2026-12-11-thresholds-plan-review.md` (C1–C2, I1–I10, M1–M13 are folded in below).

## Execution order

Tasks 1 → 2 → 6 → 3 → 4 → 5. Task 6 needs the schema (1) and evaluator (2); Task 4 tests use converted packs (6) and the history table (3); Task 5 needs Task 4's view types.

## Global Constraints

- Repos: `LAAM/` and `ennam.kg.packs/` (nested git repos), branch `task/improve_by_feedback_19112026`. No push, merge, tag or pack version bump (the 0.7.8 bump/tag belongs to the NRF plan).
- Agents never run `git stash`, `checkout`, `reset`; commit only their own paths. One integration-test runner at a time.
- LAAM tests: always `npx vitest run --project unit <path>` or `--project integration <path>`, never bare. Every task ends with `npx tsc --noEmit` clean.
- Code comments and commit messages in English. Every user-facing string in vi, en and zh.
- Migrations: `npm run db:generate` → commit `drizzle/` → `npm run db:migrate`; never hand-edit a snapshot; next is 0066; afterwards `npm run db:generate` must report no changes.
- Every new HTTP handler: `src/test/route-inventory.ts` entry + isolation cases in `src/test/isolation/cases.ts` + the route-loader entry used by the isolation harness.
- UI tasks: `npm run build` passes before the last commit.
- Precedence: per field and per param, the first level in `OVERRIDE_LEVELS = ["location", "category", "customer"]` that sets it, else the pack. ("customer" = whole project.) A row with both location and category counts as location (as today). `resolvePriorityWeights` / preset sets keep their single-row lookup.
- Only owner/admin edit (`adminSession(true)`); store managers never.
- A pack WITHOUT `params` (0.7.7) loads and evaluates exactly as today; `params` has NO zod default (a parsed 0.7.7 rule must not gain `params: {}`).

## Review Focus

1. Project value saved, then a store value → the store value is used for that store, the project value elsewhere; a param not set at store level keeps following later project changes (Task 2, Task 4).
2. A pack update renames a param or narrows its range → that param falls back to the pack default, the rule still runs, a per-group note explains it, the UI marks it stale (Tasks 2, 4, 5).
3. API receives an out-of-range value, an unknown param, a store not offered by the store picker, or tiers whose trigger regions are not nested → 400, nothing written (Task 4).
4. Real pack 0.7.7 loads and every rule result is unchanged — the reviewer of Task 2 must see `packs-content.test.ts` EXECUTED (not skipped) against the 0.7.7 packs; Task 6 proves equivalence after conversion.
5. Threshold changed after a case was opened → case page and PDF still show the frozen threshold with human labels (Task 3).

---

### Task 1: Pack schema and loader accept `params`; `min_sample` may name a param

**Files:**
- Modify: `LAAM/src/lib/intel/pack/schema.ts` (`ruleVariables` ~26, `ruleSchema` ~63-98)
- Modify: `LAAM/src/lib/intel/pack/loader.ts` (`validate` ~113-125)
- Modify: `LAAM/src/lib/intel/engine/rules.ts:~425` and `LAAM/src/lib/intel/pipeline.ts:~252` (the two `min_sample` readers) — switch to `minSampleOf(rule, packDefaults(rule))` so types compile; Task 2 replaces this with effective params.
- Test: `LAAM/src/lib/intel/pack/schema.test.ts`, `LAAM/src/lib/intel/pack/loader.test.ts`

**Interfaces:**
- Produces:
  - `paramSchema = z.strictObject({ default: z.number(), min: z.number(), max: z.number(), unit: z.enum(["count","currency","percent","days","ratio"]), label: z.strictObject({ en: z.string().min(1), vi: z.string().min(1), zh: z.string().min(1).optional() }) })`; `export type RuleParam = z.output<typeof paramSchema>`
  - `ruleSchema.params: z.record(ident, paramSchema).optional()` (no default); `min_sample: z.union([z.number().int().min(0), ident]).optional()`
  - `export const RESERVED_PARAM_NAMES` = `value, numerator, denominator, sample_size, compare_value, days_hit, and, or, not, true, false, abs, min, max`
  - `ruleVariables(r)` = system vars (as today) + `Object.keys(r.params ?? {})`
  - `export function packDefaults(r: Rule): Record<string, number>`
  - `export function minSampleOf(r: Rule, params: Readonly<Record<string, number>>): number | undefined`
- [ ] **Step 1: Write failing tests** — `schema.test.ts`: `"params: default must be within [min, max]"`, `"params: min must not exceed max"`, `"params: reserved name refused"` (each of `value`, `compare_value`, `days_hit`, `and`, `min`), `"min_sample accepts a number or a declared param name"`, `"min_sample naming an undeclared param fails"`. `loader.test.ts`: `"condition may use a declared param"` (`sample_size >= min_count`), `"condition using an undeclared name fails"`, `"count_days may not use params"`, `"a rule without params parses to exactly the expected object"` (literal expected object, no `params` key).
- [ ] **Step 2: Run** `npx vitest run --project unit src/lib/intel/pack` → new tests FAIL.
- [ ] **Step 3: Implement** schema (superRefine for range, reserved names, min_sample reference), loader validation, the two readers via `minSampleOf`.
- [ ] **Step 4: Run** same + `npx vitest run --project unit src/lib/intel` + `npx tsc --noEmit` → PASS / clean.
- [ ] **Step 5: Commit** `feat(intel): rule params in the pack schema and loader`.

### Task 2: Engine — per-field/per-param precedence, injection, stale fallback

**Files:**
- Modify: `LAAM/src/lib/intel/overrides.ts` (header comment, `pickOverride`, `ruleOverrideValue`, `resolveRule`)
- Modify: `LAAM/src/lib/intel/engine/rules.ts` (~300-470, `RuleCandidate`), `LAAM/src/lib/intel/pipeline.ts` (~122-129 driver eval, ~252 confidence, ~370 `ruleSource`)
- Test: `LAAM/src/lib/intel/overrides.test.ts`, `LAAM/src/lib/intel/engine/rules.test.ts`, `LAAM/src/lib/intel/pipeline.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `export const OVERRIDE_LEVELS = ["location", "category", "customer"] as const`; `export type OverrideLevel = typeof OVERRIDE_LEVELS[number]`; `export type ParamSource = "pack" | OverrideLevel`
  - `ruleOverrideValue` adds `params: z.record(z.string(), z.number()).optional()` and `min_sample: z.union([int>=0, ident]).optional()`
  - `export interface EffectiveParams { values: Record<string, number>; sources: Record<string, ParamSource>; notes: string[] }`
  - `resolveRule(rule, rows, dims): { rule: Rule; source: ParamSource; params: EffectiveParams }` — each field (`condition`, `severity`, `impact`, `min_sample`, `cooldown_days`, `disabled_reason` where `null` = explicitly re-enabled and absent = not set, `threshold_status/note`) and each param comes from the first level that sets it. A level that sets `condition` makes that level's condition win over params (rule reported "custom expression"). E11 status/note checks run on the MERGED result. `source` = the most specific level that contributed any field, else `"pack"` (stored as `comparison.ruleSource`).
  - Stored param unknown to the pack or outside its [min,max] → pack default for that param + note `unknown_param:<name>` / `param_out_of_range:<name>`; never throws.
  - `RuleCandidate.thresholdParams: EffectiveParams`, `RuleCandidate.minSample: number | undefined`; `candidate.vars` includes param values.
- [ ] **Step 1: Write failing tests** (`overrides.test.ts`): `"store value wins over project value"` (project `min_count:3`, store 00440 `min_count:1` → 00440 gets 1 source `location`, another store 3 source `customer`); `"param missing at store falls back to project then pack"`; `"stale param falls back"` (unknown name; value above new max) → default + note, no throw; `"params override marks the threshold confirmed"`; `"condition at a level wins over params at that level"`; `"store disabled_reason null re-enables a rule disabled project-wide"`; `"store cooldown_days and project condition both apply"`; `"category level still sits between location and customer"`; replace the old customer-first precedence tests, updating their why-comments to the owner decision of 2026-12-11.
- [ ] **Step 2: Write failing tests** (`rules.test.ts`): `"params are variables of condition, severity, impact and min_sample"` (RET-VOID-002 shape: 1 post-void 106.50 → no hit with defaults, hit with store `min_count:1`); `"severityReason substitutes param numbers, never system variables"`; `"candidate carries thresholdParams with sources and minSample"`; `"param notes are reported by the per-group pass with unit group"`. (`pipeline.test.ts`): `"driver.expr using a param evaluates"` (no silent null); `"confidence uses the resolved minSample"` (RET-VOID-001 shape: value with `min_sample: 50` literal and with param default 50 → same confidence).
- [ ] **Step 3: Run** `npx vitest run --project unit src/lib/intel/overrides.test.ts src/lib/intel/engine/rules.test.ts src/lib/intel/pipeline.test.ts` → FAIL.
- [ ] **Step 4: Implement.** Per-group notes via the existing `note(reason)` with unit `"group"` (a `null` unit would read as a whole-rule skip to `missingComponents`); the customer-level pre-check (~300-313) keeps deciding only whether the rule runs and ignores param notes.
- [ ] **Step 5: Run** same + `npx vitest run --project unit src/lib/intel` + `npx tsc --noEmit` → PASS. Reviewer gate: the run log must show `src/lib/intel/pack/packs-content.test.ts` EXECUTED (not skipped) against the 0.7.7 packs (set `PACKS_DIR` to `../ennam.kg.packs` if needed).
- [ ] **Step 6: Commit** `feat(intel): per-param threshold precedence store > category > project > pack`.

### Task 6: Packs — convert rules to params; prove defaults unchanged

**Files:**
- Create first (before ANY YAML edit): `LAAM/src/lib/intel/pack/fixtures/rules-0.7.7.json` — extracted with `git -C ../ennam.kg.packs show v0.7.7:retail/laam/rules.yaml` and `…:pharmacy/laam/rules.yaml` (a small script in the step, output = per rule_id: `condition`, `severity`, `impact`, `driver.expr`, `min_sample`).
- Modify: `ennam.kg.packs/retail/laam/rules.yaml`, `ennam.kg.packs/pharmacy/laam/rules.yaml`, `ennam.kg.packs/CHANGELOG.md` (Unreleased, no version bump), `ennam.kg.packs/PACK-PUBLISHING-GUIDE.md`
- Create: `LAAM/src/lib/intel/pack/params-equivalence.test.ts`
- Modify: `LAAM/src/lib/intel/pack/packs-content.test.ts` (PROVISIONAL map ~37-46, "thresholds are copied from the request" ~136-160 → expression + param defaults; new guards)

**Interfaces:**
- Consumes: Tasks 1–2 (`packDefaults`, `minSampleOf`, `compileExpr`).
- Produces (pack data): every numeric rule (17 retail + 2 pharmacy) gets `params` whose defaults equal the replaced literals in the SAME unit; tiers repeating the trigger literal (RET-SALES-001 warning, RET-MARGIN-001 warning, RET-VENDOR-001 warning, RET-INV-003 medium, PH-MARGIN-001 high) reuse the trigger param; other tiers own params; RET-REF-004 and RET-X-REPRINT-001 `min_count` default 1; RET-VOID-001 `min_sample: min_transactions` (default 50); negative literals become positive params (`value <= -min_loss`, default 100, unit currency); RET-VOID-002 exactly `params: { min_count: {default: 2, min: 1, max: 50, unit: count}, min_amount: {default: 200, min: 0, max: 100000, unit: currency} }`, `condition: "sample_size >= min_count or value >= min_amount"`. Labels vi + en (+ zh where the pack has zh). Rule `version` not bumped.
- [ ] **Step 1: Extract** the 0.7.7 fixture (command above) and commit it alone in LAAM (`test(intel): 0.7.7 rule expressions fixture`).
- [ ] **Step 2: Write failing tests** `params-equivalence.test.ts`: `"fixture covers every rule of the current packs"`; `"default params substituted back give the 0.7.7 expression"` (substitute each param name by its default in every new expression; compile both; compare ASTs with numbers compared numerically); `"boundary grid agrees"` (for each expression evaluate old vs new on points derived from every threshold: exact boundary, ±1e-9, 0, 2×; for products like `k * compare_value` include `value = k * compare_value` exactly); `"min_sample resolves to the 0.7.7 value"` (`minSampleOf(rule, packDefaults(rule))`). Guards in `packs-content.test.ts`: `"no severity tier repeats the trigger literal"`, `"every param default is within bounds and labelled in vi and en"`, `"no param has a negative minimum"`.
- [ ] **Step 3: Run** `npx vitest run --project unit src/lib/intel/pack` → FAIL.
- [ ] **Step 4: Convert** the YAML; CHANGELOG ("params cho ngưỡng; kết quả mặc định không đổi"); PACK-PUBLISHING-GUIDE: how to declare params (unit = replaced literal's unit, bounds, labels, negative → positive param) and that renaming a rule or param orphans stored customer thresholds — keep names stable.
- [ ] **Step 5: Run** `npx vitest run --project unit src/lib/intel` (packs-content executed), full `npx vitest run --project unit`, `npx tsc --noEmit` → PASS.
- [ ] **Step 6: Commit** packs `feat(packs): named threshold params for every numeric rule (defaults unchanged)`; LAAM `test(intel): params equivalence and pack guards`.

### Task 3: Persist thresholds on finding and case; history table; show on case

**Files:**
- Modify: `LAAM/src/db/schema.ts` (`findings` ~1385, `incidentCase`, new `ruleOverrideHistory`); create `LAAM/drizzle/0066_*.sql` (generated)
- Modify: `LAAM/src/lib/intel/pipeline.ts` (~356-397 values), `LAAM/src/lib/intel/cases/service.ts` (~152 insert), `LAAM/src/lib/intel/cases/export.ts`, `pdf.ts`, `LAAM/src/components/intel/cases/CaseView.tsx` (~111 masthead sub line), `LAAM/src/i18n/dictionaries/cases.ts`, typed fixtures (`brief-fixtures.ts` `sampleFinding`, any other typed finding fixture `tsc` flags)
- Test: `LAAM/src/lib/intel/pipeline.test.ts` + `LAAM/src/lib/intel/store/repo.contract.ts`, `LAAM/src/lib/intel/cases/service.int.test.ts`, `LAAM/src/lib/intel/cases/export.int.test.ts`, `LAAM/src/components/intel/cases/CaseView.test.tsx`

**Interfaces:**
- Consumes: Task 2 `EffectiveParams`.
- Produces:
  - `findings.thresholdParams jsonb null` — `{ values: Record<string,number>; sources: Record<string,ParamSource>; labels: Record<string, { en: string; vi: string; zh?: string }>; units: Record<string, string> }` (the pipeline fills labels/units from the resolved rule's `params`)
  - `incidentCase.thresholdParams jsonb null` — same shape, copied VERBATIM from the finding row at case creation (`createIncidentCase` only has the finding)
  - table `rule_override_history(id text pk, projectId text fk→business_project cascade, targetKey text, scopeKey text, old jsonb null, new jsonb null /* params map only */, userId text fk→user set null, at timestamp default now)` + index `(projectId, at)`
  - `CasePdfInput.thresholds?: { label: string; value: string }[]` (already localised and unit-formatted by `export.ts` from the CASE row)
  - i18n `cases.pdf.thresholds` (vi `Ngưỡng: {list}`, en `Threshold: {list}`, zh `阈值：{list}`) and `cases.thresholds` for the case page (same three languages)
- [ ] **Step 1: Write failing tests:** pipeline/repo contract `"finding stores thresholdParams and refreshes them each run"` — run it against the real DB too (set `LAAM_TEST_DATABASE_URL`, or add the same assertion to an existing `store/*.int.test.ts`), the in-memory repo alone does not prove the column; case int `"case freezes thresholdParams with labels at creation"` (change the finding afterwards → case unchanged); export int `"PDF threshold line comes from the case row"` (vi packet shows `Số lần huỷ trong ngày: 1`, not `min_count`); `CaseView.test.tsx` `"case page shows the frozen threshold"`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** schema + generate migration, pipeline write, case copy next to `ruleVersion` (verbatim from `finding.thresholdParams`), export builds the localised list, PDF/case page render it; fix typed fixtures.
- [ ] **Step 4: Run** `npx vitest run --project unit src/lib/intel src/components/intel/cases`, `npx vitest run --project integration src/lib/intel/cases src/lib/intel/store`, `npx tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `feat(intel): findings and cases record the threshold used; override history table`.

### Task 4: Admin API for thresholds

**Files:**
- Create: `LAAM/src/app/api/intel/admin/projects/[id]/thresholds/route.ts` (GET, PUT, DELETE)
- Create: `LAAM/src/lib/intel/admin/thresholds.ts`
- Modify: `LAAM/src/lib/intel/admin/schemas.ts`, admin error-code map (where `adminErrorResponse` maps codes), `LAAM/src/test/route-inventory.ts`, `LAAM/src/test/isolation/cases.ts` (+ route loader)
- Test: `LAAM/src/lib/intel/admin/thresholds.int.test.ts` (route-level, using the existing admin route test pattern / isolation `t.callRoute`)

**Interfaces:**
- Consumes: Tasks 1–3; `adminSession`, `parseBody`, `adminErrorResponse`, the `orgOfUser` pattern used by `admin/repo.ts` (`inActorOrg` is not exported), `installedRules` for the project, `sourceStoreCodes`.
- Produces:
  - `export async function listThresholds(db, projectId, actorId, location?: string, deps?: { loadRules?: (projectId: string) => Promise<Rule[]> }): Promise<ThresholdsView>` (no installed rules → `{ rules: [], history: [] }`)
  - `ThresholdsView = { rules: ThresholdRuleView[]; history: ThresholdHistoryView[] }`
  - `ThresholdRuleView = { ruleId: string; name: { en: string; vi: string }; status: "default" | "edited" | "provisional"; editable: boolean /* false when a custom condition is active at this scope */; params: { name: string; label: { en; vi; zh? }; unit: "count"|"currency"|"percent"|"days"|"ratio"; min: number; max: number; pack: number; value: number; source: ParamSource; stale?: "unknown_param" | "param_out_of_range" }[] }`
  - `ThresholdHistoryView = { at: string; userName: string | null; ruleId: string; scope: { location?: string }; old: Record<string, number> | null; new: Record<string, number> | null }` (newest first, max 50)
  - `PUT` body `thresholdBody = z.strictObject({ ruleId: z.string(), location: z.string().optional(), params: z.record(z.string(), z.number()) })` — merges PER KEY into the row's `value.params`, keeps other keys (`condition`, `cooldown_days`, ...), inside one transaction: `INSERT … ON CONFLICT DO NOTHING` of an empty row for (project, rule, scopeKey) first, then `SELECT … FOR UPDATE`, then merge (two first saves must not 500 on the unique key); writes history (params map only) and `audit_log` `intel.threshold.update`.
  - `DELETE ?ruleId=&location=&param=` — removes one param (or all params when `param` absent); deletes the row when its `value` becomes empty; history + audit `intel.threshold.reset`; no store validation.
  - Valid stores = stores seen in findings ∪ `sourceStoreCodes` (the store picker's set, `api/intel/admin/options/route.ts:18`).
  - Tier check: after merging, for `compare_value` ∈ {1, 100, 1000} find each tier's and the condition's flip point in `value` by bisection, and evaluate every expression at each flip point and ±1e-9 of it (plus 0 and 2× the largest flip point); require `truthset(critical) ⊆ truthset(high) ⊆ … ⊆ truthset(condition)` on those points for the tiers present.
  - Error codes (400): `threshold_unknown_rule`, `threshold_not_editable`, `threshold_unknown_param`, `threshold_out_of_range`, `threshold_unknown_store`, `threshold_tier_order`.
  - Isolation case ids: `intel-admin.thresholds-get-foreign`, `intel-admin.thresholds-put-foreign`, `intel-admin.thresholds-delete-foreign`.
- [ ] **Step 1: Write failing tests:** `"owner reads pack defaults with sources"`; `"PUT store value then GET shows source location; unset params still follow the project"`; `"PUT merges one key and keeps condition/cooldown"`; `"out-of-range, unknown param, unknown store, non-nested tiers → 400 and nothing written"` (tier case uses RET-MARGIN-001 and RET-SALES-001 shapes, which must ACCEPT their pack defaults; and `"inverted SALES-001 tiers (critical 0.95, high 0.90) are rejected"`); `"DELETE one param restores its default and logs history"`; `"stale stored param is reported"`; `"member gets 403"`; isolation cases for another org's project.
- [ ] **Step 2: Run** `npx vitest run --project integration src/lib/intel/admin/thresholds.int.test.ts` → FAIL.
- [ ] **Step 3: Implement** route + module + inventory/isolation/loader entries + error codes (with vi/en/zh messages where the admin UI maps codes).
- [ ] **Step 4: Run** the int test + `npx vitest run --project integration src/test/isolation` + `npx tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `feat(intel): admin API for rule thresholds with history`.

### Task 5: UI — "Ngưỡng cảnh báo" section and finding shortcut

**Files:**
- Create: `LAAM/src/components/intel/admin/ThresholdsSection.tsx` (+ `.test.tsx`)
- Modify: `LAAM/src/components/intel/admin/ProjectDetail.tsx` (after `ScheduleSection`), `adminApi.ts` (`getThresholds`, `putThreshold`, `resetThreshold`), `LAAM/src/i18n/dictionaries/intelAdmin.ts`
- Modify: `LAAM/src/lib/intel/home/load.ts` (finding model: `thresholds: { label; value; unit }[] | null`, `canEditThresholds: boolean` = viewer is org owner/admin, `projectId`, `ruleId`), `LAAM/src/app/(app)/home/findings/[id]/FindingView.tsx`
- Test: `ThresholdsSection.test.tsx`, `LAAM/src/app/(app)/home/findings/[id]/page.test.tsx`

**Interfaces:**
- Consumes: Task 4 views and endpoints.
- Produces: section `id="thresholds"`, each rule `id="threshold-<ruleId>"`; store picker ("Tất cả cửa hàng" + `adminApi.options` stores); per param a number input with unit text (count / currency / percent / days / ratio "lần (×)"), bounds, source text ("· từ toàn dự án" / "· riêng cửa hàng này" / "· mặc định"), stale warning; Save sends ONLY changed params; per-param "Khôi phục mặc định"; non-editable rule shows "Biểu thức riêng (chỉ đọc)"; collapsed history; note "Áp dụng từ lần phân tích kế tiếp". After data loads, if `location.hash` targets a rule, scroll it into view. Finding page: owner/admin see `Ngưỡng: … · Chỉnh` → `/settings/business-projects/<projectId>#threshold-<ruleId>`; others see only the numbers.
- [ ] **Step 1: Write failing tests:** `"shows pack defaults and the source of each value"`, `"saving sends only the changed param with location"`, `"input outside bounds blocks Save"`, `"per-param reset calls resetThreshold with param"`, `"custom-expression rule is read-only"`, `"stale param shows a warning"`, `"hash anchor scrolls to the rule after load"`; `page.test.tsx`: `"owner sees Chỉnh link with the rule anchor; store manager sees numbers only"`; i18n: every new key has vi/en/zh.
- [ ] **Step 2: Run** `npx vitest run --project unit src/components/intel/admin "src/app/(app)/home/findings"` → FAIL.
- [ ] **Step 3: Implement** reusing `adminUi.tsx` / `adminStyles.ts` patterns of `ScheduleSection`.
- [ ] **Step 4: Run** tests → PASS; `npx tsc --noEmit`; `npm run build` → success.
- [ ] **Step 5: Commit** `feat(intel): alert thresholds section on project settings`.
