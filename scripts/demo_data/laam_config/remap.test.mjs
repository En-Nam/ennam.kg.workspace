// Tests encode WHY: a wrong id silently links the demo to nothing, a leaked secret/email ends up in a customer demo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { remap, findSecrets } from "./remap.mjs";
import { sampleExport, sampleIdMap } from "./fixture.mjs";

const deepFreeze = (o) => { if (o && typeof o === "object") { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };

test("rewrites every id kind", () => {
  const p = remap(sampleExport(), sampleIdMap());
  // agent -> skill link (skill id), workflow graph (agent id in node + foreach body, connector slug on mcp node)
  assert.deepEqual(p.agents[0].skillIds, ["SK-L"]);
  const g = p.workflows[0].graph;
  assert.equal(g.nodes[0].customAgentId, "AG-L");
  assert.equal(g.nodes[1].server, "daab-local");
  assert.equal(g.nodes[2].connectorId, "intel", "built-in intel connector is not a registry slug and passes through");
  assert.equal(g.nodes[3].body.nodes[0].customAgentId, "AG-L", "foreach bodies are rewritten too");
  // preset items: agent / skill / workflow ids and the connector slug
  assert.deepEqual(p.presets[0].items.map((i) => i.itemId ?? i.connectorRef), ["AG-L", "SK-L", "WF-L", "daab"]);
  assert.deepEqual(p.presets[0].userIds, ["U-L"]);
  // preset kind: the entity's own known local id (used for update-in-place on a re-run)
  assert.equal(p.presets[0].localId, "PR-L");
  assert.equal(p.agents[0].localId, "AG-L");
  // personal schedule points at the remapped personal workflow
  assert.equal(p.personal.schedules[0].workflowId, "PWF-L");
  assert.equal(p.personal.workflows[0].graph.nodes[0].customAgentId, "PAG-L");
  // untouched fields stay
  assert.equal(p.workflows[0].findingAction.ruleIds[0], "RET-VOID-002");
});

test("replaces recipients with demo users", () => {
  const p = remap(sampleExport(), sampleIdMap());
  assert.deepEqual(p.recipients, [
    { format: "email", value: "owner.poslog@yopmail.com" },
    { format: "email", value: "admin.poslog@yopmail.com" },
    { format: "email", value: "member.poslog@yopmail.com" },
  ]);
  const text = JSON.stringify(p.recipients);
  assert.ok(!text.includes("acme") && !text.includes("C0123456"), "no source recipient survives, slack/e164 included");
});

test("strips foreign emails from graphs, agent system prompts and skill instructions", () => {
  const idMap = sampleIdMap();
  const x = sampleExport();
  x.org.skills[0].instructions += " and keep member.poslog@yopmail.com";
  const p = remap(x, idMap);
  const flat = JSON.stringify(p);
  for (const foreign of ["jane.doe@acme.com", "boss@acme.com", "ops@acme.com"]) assert.ok(!flat.includes(foreign), `${foreign} leaked`);
  assert.ok(p.agents[0].system.includes("owner.poslog@yopmail.com"), "replaced by the demo owner");
  assert.ok(p.org === undefined);
  assert.ok(p.skills[0].instructions.includes("member.poslog@yopmail.com"), "demo emails are kept as-is");
  assert.ok(p.workflows[0].graph.nodes[0].prompt.includes("owner.poslog@yopmail.com"));
});

test("refuses secrets", () => {
  const cases = [
    (x) => { x.org.workflows[0].graph.nodes[1].args.api_key = "abc"; },
    (x) => { x.org.workflows[0].graph.nodes[1].args.q = "Bearer abc.def"; },
    (x) => { x.org.agents[0].system = "use the SECRET handshake"; },
    (x) => { x.org.workflows[0].graph.nodes[1].args.url = "https://user:pw@example.com/hook"; },
    (x) => { x.personal.skills[0].instructions = "send the password to ops"; },
    (x) => { x.org.workflows[0].graph.nodes[1].args.headers = { Authorization: "x" }; },
    (x) => { x.org.workflows[0].graph.nodes[1].args.apiKey = "x"; },
  ];
  for (const mutate of cases) {
    const x = sampleExport();
    mutate(x);
    assert.throws(() => remap(x, sampleIdMap()), /secret/i);
    assert.ok(findSecrets(x).length > 0);
  }
  assert.deepEqual(findSecrets(sampleExport()), []);
});

test("secret errors name the location, never the value", () => {
  const x = sampleExport();
  x.org.agents[0].system = "token=SUPERSECRETVALUE123";
  assert.throws(() => remap(x, sampleIdMap()), (e) => /org\.agents\[0\]\.system/.test(e.message) && !e.message.includes("SUPERSECRETVALUE123"));
});

test("unknown id fails loudly", () => {
  const kinds = [
    ["agent", (m) => delete m.agent["ag-1"]],
    ["skill", (m) => delete m.skill["sk-1"]],
    ["workflow", (m) => delete m.workflow["wf-1"]],
    ["connector", (m) => delete m.connector["daab-prod"]],
    ["user", (m) => delete m.user["u-1"]],
  ];
  for (const [kind, drop] of kinds) {
    const m = sampleIdMap();
    drop(m);
    assert.throws(() => remap(sampleExport(), m), (e) => e.message.includes(`unknown ${kind} id`), kind);
  }
  assert.throws(() => remap(sampleExport(), { ...sampleIdMap(), demoEmails: [] }), /demoEmails/);
  assert.throws(() => remap({ ...sampleExport(), version: 2 }, sampleIdMap()), /version/);
});

test("sections limit what must be known (import creates entities in dependency order)", () => {
  // Phase 1 of an import: only skills exist; agent/workflow ids are not known yet and must not be required.
  const m = { connector: {}, user: {}, demoEmails: sampleIdMap().demoEmails };
  const p = remap(sampleExport(), m, { sections: ["skills"] });
  assert.deepEqual(Object.keys(p), ["skills"]);
  assert.equal(p.skills[0].localId, null, "not created yet");
  assert.throws(() => remap(sampleExport(), m, { sections: ["agents"] }), /unknown skill id/);
  // personal parts are phased too: schedules need the personal workflow ids that only exist after those are created
  assert.throws(() => remap(sampleExport(), m, { sections: ["personal.schedules"] }), /unknown workflow id/);
  assert.deepEqual(Object.keys(remap(sampleExport(), m, { sections: ["personal.skills"] }).personal), ["skills"]);
});

test("idempotent", () => {
  const x = deepFreeze(sampleExport());
  const m = deepFreeze(sampleIdMap());
  const a = remap(x, m);
  const b = remap(x, m);
  assert.deepEqual(a, b);
  assert.deepEqual(x, sampleExport(), "input untouched");
  // remapping the payload's own output shape again changes nothing about the demo emails
  assert.ok(!JSON.stringify(a).includes("acme.com"));
});

test("preset connectors are catalog ids: kept as is, anything else refused", () => {
  const p = remap(sampleExport(), sampleIdMap());
  assert.equal(p.presets[0].items[3].connectorRef, "daab", "not routed through the slug map");
  const x = sampleExport();
  x.presets[0].items[3].connectorRef = "laam_cases"; // hidden connector: the real route answers 400 connector_not_allowed
  assert.throws(() => remap(x, sampleIdMap()), /not allowed/);
  x.presets[0].items[3].connectorRef = "daab-prod"; // a prod MCP slug is not a catalog id
  assert.throws(() => remap(x, sampleIdMap()), /not allowed/);
  const y = sampleExport();
  y.org.workflows[0].graph.nodes[2] = { id: "c", kind: "connector", connectorId: "gmail", action: "send", args: {} };
  assert.equal(remap(y, sampleIdMap()).workflows[0].graph.nodes[2].connectorId, "gmail", "catalog ids need no idMap entry");
});

test("duplicate names within a kind in the export are refused", () => {
  for (const mutate of [
    (x) => x.org.agents.push({ ...x.org.agents[0], id: "ag-2" }),
    (x) => x.org.skills.push({ ...x.org.skills[0], id: "sk-2" }),
    (x) => x.org.workflows.push({ ...x.org.workflows[0], id: "wf-2" }),
    (x) => x.presets.push({ ...x.presets[0], id: "pr-2" }),
    (x) => x.personal.workflows.push({ ...x.personal.workflows[0], id: "pwf-2" }),
  ]) {
    const x = sampleExport();
    mutate(x);
    assert.throws(() => remap(x, sampleIdMap()), /duplicate .* name/);
  }
});
