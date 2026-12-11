import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeLaam, asFunction } from "./fake-laam.mjs";
import { sampleExport } from "./fixture.mjs";
import { remap, findSecrets } from "./remap.mjs";

const src = readFileSync(new URL("./export.js", import.meta.url), "utf8");

const graph = sampleExport().org.workflows[0].graph;
function prodSeed() {
  return {
    orgItems: [
      { id: "ag-1", kind: "agent", name: "Analyst", description: null, system: "You are an analyst.", skillIds: ["sk-1"] },
      { id: "sk-1", kind: "skill", name: "Tone", description: "Be brief", instructions: "Two lines." },
      { id: "wf-1", kind: "workflow", name: "Daily check", description: null, graph, findingAction: { enabled: true, label: { en: "a", vi: "b" }, ruleIds: ["RET-VOID-002"], scope: "single", personas: null, fields: [], reminderDays: null } },
    ],
    personal: {
      agents: [{ id: "pag-1", name: "Mine agent", system: "sys", description: null }],
      skills: [{ id: "psk-1", name: "Mine", instructions: "do it", description: null }],
      workflows: [{ id: "pwf-1", name: "Mine wf", graph: { nodes: [], edges: [] }, description: null }],
    },
    schedules: [
      { id: "s1", workflowId: "pwf-1", cron: "0 6 * * *", timezone: "America/New_York", catchupPolicy: "skip", enabled: true },
      { id: "s2", workflowId: "gone", cron: "0 7 * * *", timezone: "UTC", catchupPolicy: "skip", enabled: true },
    ],
    presets: [
      { id: "pr-1", name: "Owner kit", description: "d", priority: 0, status: "published", items: [{ itemType: "agent", itemId: "ag-1", connectorRef: null, core: true, locked: false }, { itemType: "connector", itemId: null, connectorRef: "daab-prod", core: true, locked: false }], assignments: [{ userId: "u-1", status: "active" }, { userId: "u-2", status: "paused" }] },
      { id: "pr-2", name: "Old draft", description: null, priority: 0, status: "draft", items: [], assignments: [] },
    ],
    recipients: [{ format: "email", value: "ops@acme.com" }],
    projects: [{ id: "p-src", schedule: { hour: 6, minute: 0, enabled: true }, disabled: ["RET-X:snooze"], rules: [{ ruleId: "RET-X", actions: [{ key: "snooze" }, { key: "assign" }] }], olderEntries: ["OLD:x"] }],
  };
}

test("export is GET-only and captures every copy-set route", async () => {
  const fake = fakeLaam(prodSeed());
  globalThis.fetch = fake.fetch;
  const out = await asFunction(src)({});
  assert.ok(fake.calls.length > 10);
  assert.deepEqual([...new Set(fake.calls.map((c) => c.method))], ["GET"], "read-only against prod");
  for (const route of ["/api/org-items", "/api/custom-agents", "/api/skills", "/api/presets", "/api/workflows/schedules", "/api/settings/workflow-recipients", "/api/intel/admin/projects/p-src", "/api/intel/admin/projects/p-src/finding-actions", "/api/workflows/wf-1", "/api/workflows/wf-1/finding-action", "/api/presets/pr-1"]) {
    assert.ok(fake.calls.some((c) => c.url === route), `missing ${route}`);
  }
  assert.deepEqual(out.org.agents[0], { id: "ag-1", name: "Analyst", description: null, system: "You are an analyst.", skillIds: ["sk-1"] });
  assert.equal(out.org.workflows[0].findingAction.ruleIds[0], "RET-VOID-002");
  assert.equal(out.org.workflows[0].graph.nodes.length, graph.nodes.length);
  assert.deepEqual(out.presets.map((p) => p.id), ["pr-1"], "draft presets are not copied");
  assert.deepEqual(out.presets[0].assignedUserIds, ["u-1"], "paused assignments are not copied");
  assert.deepEqual(out.presets[0].items[1], { itemType: "connector", connectorRef: "daab-prod", core: true, locked: false });
  assert.deepEqual(out.personal.schedules.map((x) => x.workflowId), ["pwf-1"], "schedules of unexported workflows are skipped");
  assert.deepEqual(out.project, { schedule: { hour: 6, minute: 0, enabled: true }, disabledFindingActions: ["RET-X:snooze"] });
  assert.ok(out.notes.some((n) => /agent->skill links/.test(n)));
  assert.deepEqual(findSecrets(out), []);
  JSON.parse(JSON.stringify(out)); // serialisable for evaluate_script
});

test("export output feeds remap", async () => {
  globalThis.fetch = fakeLaam(prodSeed()).fetch;
  const out = await asFunction(src)({ projectId: "p-src" });
  const idMap = { agent: { "ag-1": "A", "pag-1": "PA" }, skill: { "sk-1": "S", "psk-1": "PS" }, workflow: { "wf-1": "W", "pwf-1": "PW" }, preset: {}, connector: { "daab-prod": "daab-local" }, user: { "u-1": "U" }, demoEmails: ["owner.poslog@yopmail.com"] };
  const p = remap(out, idMap);
  assert.equal(p.presets[0].items[0].itemId, "A");
});

test("export refuses to guess among several projects and fails loudly on an HTTP error", async () => {
  const seed = prodSeed();
  seed.projects.push({ id: "p-2", rules: [] });
  globalThis.fetch = fakeLaam(seed).fetch;
  await assert.rejects(asFunction(src)({}), /projectId/);
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  await assert.rejects(asFunction(src)({}), /401/);
});

test("export source can only ever issue GET", () => {
  assert.match(src, /method !== "GET"/);
  assert.ok(!/method:\s*"(POST|PUT|PATCH|DELETE)"/i.test(src));
  assert.ok(src.trimStart().startsWith("async ("), "a single function expression");
});
