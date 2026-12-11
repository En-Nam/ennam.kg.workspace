import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeLaam, asFunction } from "./fake-laam.mjs";
import { buildBundle } from "./build.mjs";
import { sampleExport } from "./fixture.mjs";

const bundle = buildBundle();
const demoEmails = ["owner.poslog@yopmail.com", "admin.poslog@yopmail.com", "member.poslog@yopmail.com"];
const idMap = () => ({ connector: { "daab-prod": "daab-local" }, user: { "u-1": "U-OWNER" }, demoEmails });
const demoSeed = () => ({
  projects: [{ id: "p-demo", schedule: null, disabled: [], rules: [{ ruleId: "RET-VOID-002", actions: [{ key: "assign" }] }, { ruleId: "RET-X", actions: [{ key: "snooze" }, { key: "assign" }] }] }],
});
const writes = (fake) => fake.calls.filter((c) => c.method !== "GET");
const run = (fake, extra = {}) => {
  globalThis.fetch = fake.fetch;
  return asFunction(bundle)({ exported: sampleExport(), idMap: idMap(), projectId: "p-demo", ...extra });
};

test("import creates everything in dependency order and links by the new ids", async () => {
  const fake = fakeLaam(demoSeed());
  const res = await run(fake);
  const { orgItems, presets, schedules, personal } = fake.state;
  const skill = orgItems.find((i) => i.kind === "skill");
  const agent = orgItems.find((i) => i.kind === "agent");
  const wf = orgItems.find((i) => i.kind === "workflow");
  assert.deepEqual(agent.skillIds, [skill.id]);
  assert.equal(wf.graph.nodes[0].customAgentId, agent.id);
  assert.equal(wf.graph.nodes[1].server, "daab-local");
  assert.equal(wf.graph.nodes[3].body.nodes[0].customAgentId, agent.id);
  assert.equal(wf.findingAction.ruleIds[0], "RET-VOID-002");
  assert.equal(presets.length, 1);
  assert.equal(presets[0].status, "published");
  assert.deepEqual(presets[0].items.map((i) => i.itemId ?? i.connectorRef), [agent.id, skill.id, wf.id, "daab"]);
  assert.deepEqual(presets[0].assignments, [{ userId: "U-OWNER", status: "active" }]);
  assert.deepEqual(fake.state.recipients, demoEmails.map((value) => ({ format: "email", value })));
  assert.equal(personal.skills.length, 1);
  assert.equal(personal.agents.length, 1);
  assert.equal(personal.workflows[0].graph.nodes[0].customAgentId, personal.agents[0].id);
  assert.deepEqual(schedules.map((s) => [s.workflowId, s.cron]), [[personal.workflows[0].id, "0 6 * * *"]]);
  assert.deepEqual(fake.state.projects[0].schedule.hour, 6);
  assert.deepEqual(fake.state.projects[0].disabled, ["RET-X:snooze"]);
  assert.equal(res.created.agents, 1);
  assert.deepEqual(res.pending, [], "no org-workflow schedule in this export");
});

test("no foreign email ever leaves the machine", async () => {
  const fake = fakeLaam(demoSeed());
  await run(fake);
  const sent = JSON.stringify(fake.calls.map((c) => c.body ?? null));
  assert.ok(!/acme\.com/.test(sent), "foreign emails stripped from every request body");
  assert.ok(/owner\.poslog@yopmail\.com/.test(sent));
});

test("idempotent: a second run performs no write at all", async () => {
  const fake = fakeLaam(demoSeed());
  await run(fake);
  const before = JSON.stringify(fake.state);
  fake.calls.length = 0;
  const res = await run(fake);
  assert.deepEqual(writes(fake), [], "upsert by name: nothing to change the second time");
  assert.equal(JSON.stringify(fake.state), before);
  assert.equal(res.created.agents ?? 0, 0);
});

test("a changed source row updates in place instead of duplicating", async () => {
  const fake = fakeLaam(demoSeed());
  await run(fake);
  const x = sampleExport();
  x.org.agents[0].system = "You are a sharper analyst.";
  x.org.workflows[0].graph.nodes[1].args.q = "y";
  fake.calls.length = 0;
  globalThis.fetch = fake.fetch;
  const res = await asFunction(bundle)({ exported: x, idMap: idMap(), projectId: "p-demo" });
  assert.equal(fake.state.orgItems.filter((i) => i.kind === "agent").length, 1);
  assert.equal(fake.state.orgItems.find((i) => i.kind === "agent").system, "You are a sharper analyst.");
  assert.equal(fake.state.orgItems.find((i) => i.kind === "workflow").graph.nodes[1].args.q, "y");
  assert.deepEqual(writes(fake).map((c) => c.method).filter((m) => m === "POST"), [], "no creates");
  assert.ok(res.updated.agents === 1 && res.updated.workflows === 1);
});

test("an org-workflow schedule needs the user's own consent: reported, never auto-confirmed", async () => {
  const x = sampleExport();
  x.personal.schedules.push({ workflowId: "wf-1", cron: "0 7 * * *", timezone: "America/New_York", catchupPolicy: "skip", enabled: true });
  const fake = fakeLaam(demoSeed());
  globalThis.fetch = fake.fetch;
  const res = await asFunction(bundle)({ exported: x, idMap: idMap(), projectId: "p-demo" });
  assert.equal(res.pending.length, 1);
  assert.match(res.pending[0], /Daily check.*needs_reactivation/);
  assert.ok(!fake.calls.some((c) => c.method === "POST" && c.url === "/api/workflows/schedules" && c.body?.writesHash), "never echoes writesHash on the user's behalf");
});

test("unmapped ids fail before the first write", async () => {
  const fake = fakeLaam(demoSeed());
  globalThis.fetch = fake.fetch;
  await assert.rejects(asFunction(bundle)({ exported: sampleExport(), idMap: { ...idMap(), connector: {} }, projectId: "p-demo" }), /unknown connector id/);
  assert.deepEqual(writes(fake), []);
  const x = sampleExport();
  x.org.agents[0].system = "api_key=1";
  await assert.rejects(asFunction(bundle)({ exported: x, idMap: idMap(), projectId: "p-demo" }), /secret/);
  assert.deepEqual(writes(fake), []);
});

test("HTTP failure surfaces the route and status", async () => {
  const fake = fakeLaam({ ...demoSeed(), projects: [] });
  globalThis.fetch = fake.fetch;
  await assert.rejects(asFunction(bundle)({ exported: sampleExport(), idMap: idMap(), projectId: "p-demo" }), /\/api\/intel\/admin\/projects\/p-demo.*404/);
});

test("import.bundle.js on disk is the current build of import.js + remap.mjs", () => {
  const onDisk = readFileSync(new URL("./import.bundle.js", import.meta.url), "utf8");
  assert.equal(onDisk, bundle, "run: node scripts/demo_data/laam_config/build.mjs");
  assert.ok(onDisk.trimStart().startsWith("async ("), "a single function expression");
  assert.ok(!/^\s*(import|export)\s/m.test(onDisk), "no module syntax in a page script");
});

test("duplicate names fail before the first write: in the export and among existing local rows", async () => {
  const x = sampleExport();
  x.org.workflows.push({ ...x.org.workflows[0], id: "wf-2" });
  let fake = fakeLaam(demoSeed());
  globalThis.fetch = fake.fetch;
  await assert.rejects(asFunction(bundle)({ exported: x, idMap: idMap(), projectId: "p-demo" }), /duplicate org workflow name/);
  assert.deepEqual(writes(fake), []);
  // two local rows already carry the name the export wants to upsert: refuse to pick one
  for (const [seed, re] of [
    [{ orgItems: [{ id: "a1", kind: "agent", name: "Analyst", system: "x", skillIds: [] }, { id: "a2", kind: "agent", name: "Analyst", system: "y", skillIds: [] }] }, /more than one existing org agent named "Analyst"/],
    [{ presets: [{ id: "p1", name: "Owner kit", status: "draft", items: [], assignments: [] }, { id: "p2", name: "Owner kit", status: "draft", items: [], assignments: [] }] }, /more than one existing preset/],
    [{ personal: { agents: [], workflows: [], skills: [{ id: "s1", name: "Mine", instructions: "a" }, { id: "s2", name: "Mine", instructions: "b" }] } }, /more than one existing personal skill/],
  ]) {
    fake = fakeLaam({ ...demoSeed(), ...seed });
    globalThis.fetch = fake.fetch;
    await assert.rejects(asFunction(bundle)({ exported: sampleExport(), idMap: idMap(), projectId: "p-demo" }), re);
    assert.deepEqual(writes(fake), [], "nothing written before the refusal");
  }
});

test("a preset connector the real route would reject fails before the first write", async () => {
  const x = sampleExport();
  x.presets[0].items[3].connectorRef = "laam_cases";
  const fake = fakeLaam(demoSeed());
  globalThis.fetch = fake.fetch;
  await assert.rejects(asFunction(bundle)({ exported: x, idMap: idMap(), projectId: "p-demo" }), /not allowed/);
  assert.deepEqual(writes(fake), []);
});

test("rule ids the local project does not have fail before the first write", async () => {
  const fake = fakeLaam({ ...demoSeed(), projects: [{ id: "p-demo", schedule: null, disabled: [], rules: [{ ruleId: "RET-X", actions: [{ key: "snooze" }] }] }] });
  globalThis.fetch = fake.fetch;
  await assert.rejects(asFunction(bundle)({ exported: sampleExport(), idMap: idMap(), projectId: "p-demo" }), /not installed.*RET-VOID-002/);
  assert.deepEqual(writes(fake), []);
});
