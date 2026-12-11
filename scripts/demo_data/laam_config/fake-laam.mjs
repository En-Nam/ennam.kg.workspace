// In-memory stand-in for the LAAM routes export.js / import.js call. Shapes mirror the real route handlers
// (LAAM/src/app/api/...); a request to a route that does not exist there is a 404, like the real app.
// LAAM/src/lib/presets/service.ts ALLOWED_CONNECTORS: non-hidden registry ids + "daab".
const ALLOWED = new Set(["demo", "github", "trello", "jira", "google-drive", "google-calendar", "gmail", "slack", "whatsapp", "zalo", "apilayer", "public_apis", "daab"]);
let seq = 0;
const nid = (p) => `${p}-${++seq}`;
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

export function fakeLaam(seed = {}) {
  const s = {
    orgItems: [], // {id, kind, name, description, system, skillIds, instructions, graph, findingAction}
    personal: { agents: [], skills: [], workflows: [] },
    schedules: [],
    presets: [], // {id, name, description, priority, status, items, assignments}
    recipients: [],
    projects: [],
    ...seed,
  };
  const calls = [];
  const wfRow = (w, source) => ({ id: w.id, name: w.name, description: w.description ?? null, graph: w.graph, findingAction: w.findingAction ?? null, source });
  const orgWf = (id) => s.orgItems.find((i) => i.kind === "workflow" && i.id === id);
  const persWf = (id) => s.personal.workflows.find((w) => w.id === id);
  const proj = (id) => s.projects.find((p) => p.id === id);
  const disabledOf = (p) => p.rules.flatMap((r) => r.actions.filter((a) => (p.disabled || []).includes(`${r.ruleId}:${a.key}`) === true).map((a) => `${r.ruleId}:${a.key}`));

  async function handle(method, url, body) {
    const [path, qs] = url.split("?");
    const q = new URLSearchParams(qs || "");
    let m;
    if (path === "/api/org-items") {
      if (method === "GET") return json(200, { items: s.orgItems.map(({ graph, findingAction, ...rest }) => ({ ...rest, description: rest.description ?? null })) });
      if (method === "POST") { const id = nid(body.kind); s.orgItems.push({ id, kind: body.kind, name: body.name, description: body.description ?? null, system: body.system, instructions: body.instructions, graph: body.graph, skillIds: body.kind === "agent" ? [] : undefined }); return json(201, { id }); }
    }
    if ((m = path.match(/^\/api\/org-items\/(agent|skill|workflow)\/([^/]+)$/)) && method === "PATCH") {
      const it = s.orgItems.find((i) => i.id === m[2] && i.kind === m[1]); if (!it) return json(404, { error: "Not found" });
      Object.assign(it, body); return json(200, { ok: true });
    }
    if ((m = path.match(/^\/api\/org-items\/agent\/([^/]+)\/skills$/)) && method === "PUT") {
      const it = s.orgItems.find((i) => i.id === m[1] && i.kind === "agent"); if (!it) return json(404, { error: "not_found" });
      it.skillIds = [...new Set(body.skillIds)]; return json(200, { ok: true, skillIds: it.skillIds });
    }
    if (path === "/api/workflows") {
      if (method === "GET") {
        const all = [...s.personal.workflows.map((w) => wfRow(w, "personal")), ...s.orgItems.filter((i) => i.kind === "workflow").map((w) => wfRow(w, "preset"))];
        const limit = Number(q.get("limit")) || 200, offset = Number(q.get("offset")) || 0;
        return json(200, { items: all.slice(offset, offset + limit), total: all.length });
      }
      if (method === "POST") { const id = nid("pwf"); s.personal.workflows.push({ id, name: body.name, graph: body.graph, description: null }); return json(201, { id }); }
    }
    if (path === "/api/workflows/schedules") {
      if (method === "GET") return json(200, s.schedules);
      if (method === "POST") {
        if (orgWf(body.workflowId)) return json(409, { code: "needs_reactivation", writesHash: "h" });
        if (!persWf(body.workflowId)) return json(404, { error: "workflow not found" });
        const row = { id: nid("sch"), workflowId: body.workflowId, cron: body.cron, timezone: body.timezone ?? "Asia/Ho_Chi_Minh", catchupPolicy: body.catchupPolicy ?? "skip", enabled: true };
        s.schedules.push(row); return json(201, { id: row.id });
      }
    }
    if ((m = path.match(/^\/api\/workflows\/([^/]+)\/finding-action$/))) {
      const w = orgWf(m[1]); if (!w) return json(404, { error: "workflow does not exist" });
      if (method === "GET") return json(200, { config: w.findingAction ?? null, rules: [] });
      if (method === "PUT") {
        const known = new Set(s.projects.flatMap((p) => p.rules.map((r) => r.ruleId)));
        const unknown = body.ruleIds.filter((r) => !known.has(r));
        if (unknown.length) return json(400, { error: "unknown_rule", ruleIds: unknown });
        w.findingAction = body; return json(200, { config: body }); }
    }
    if ((m = path.match(/^\/api\/workflows\/([^/]+)$/))) {
      const w = orgWf(m[1]) ? wfRow(orgWf(m[1]), "preset") : persWf(m[1]) ? wfRow(persWf(m[1]), "personal") : null;
      if (!w) return json(404, { error: "workflow does not exist" });
      if (method === "GET") return json(200, w);
      if (method === "PATCH") { const t = orgWf(m[1]) || persWf(m[1]); if (body.graph) t.graph = body.graph; if (body.name) t.name = body.name; return json(200, wfRow(t, w.source)); }
    }
    if (path === "/api/custom-agents") {
      if (method === "GET") return json(200, { agents: [...s.personal.agents.map((a) => ({ ...a, source: "personal" })), ...s.orgItems.filter((i) => i.kind === "agent").map((a) => ({ id: a.id, name: a.name, system: a.system, source: "preset" }))] });
      if (method === "POST") { const agent = { id: nid("pag"), name: body.name, system: body.system, description: body.description ?? null }; s.personal.agents.push(agent); return json(200, { ok: true, agent }); }
    }
    if ((m = path.match(/^\/api\/custom-agents\/([^/]+)$/)) && method === "PATCH") { const a = s.personal.agents.find((x) => x.id === m[1]); if (!a) return json(404, { error: "Not found" }); Object.assign(a, body); return json(200, { ok: true }); }
    if (path === "/api/skills") {
      if (method === "GET") return json(200, { skills: [...s.personal.skills.map((k) => ({ ...k, source: "personal" })), ...s.orgItems.filter((i) => i.kind === "skill").map((k) => ({ id: k.id, name: k.name, instructions: k.instructions, source: "preset" }))] });
      if (method === "POST") { const skill = { id: nid("psk"), name: body.name, instructions: body.instructions, description: body.description ?? null }; s.personal.skills.push(skill); return json(200, { ok: true, skill }); }
    }
    if ((m = path.match(/^\/api\/skills\/([^/]+)$/)) && method === "PATCH") { const k = s.personal.skills.find((x) => x.id === m[1]); if (!k) return json(404, { error: "Not found" }); Object.assign(k, body); return json(200, { ok: true }); }
    if (path === "/api/presets") {
      if (method === "GET") return json(200, { presets: s.presets.map(({ items, assignments, ...p }) => p) });
      if (method === "POST") { const p = { id: nid("pr"), name: body.name, description: body.description ?? null, priority: 0, status: "draft", items: [], assignments: [] }; s.presets.push(p); return json(201, { preset: { id: p.id } }); }
    }
    if ((m = path.match(/^\/api\/presets\/([^/]+)(?:\/(items|publish|assignments))?$/))) {
      const p = s.presets.find((x) => x.id === m[1]); if (!p) return json(404, { error: "not_found" });
      if (!m[2] && method === "GET") return json(200, { preset: { ...p } });
      if (!m[2] && method === "PATCH") { Object.assign(p, body); return json(200, { preset: p }); }
      if (m[2] === "items" && method === "PUT") {
        const bad = body.items.find((i) => i.itemType === "connector" && !ALLOWED.has(i.connectorRef));
        if (bad) return json(400, { error: "connector_not_allowed", message: `connector "${bad.connectorRef}" cannot be bundled` }); p.items = body.items.map((i) => ({ itemType: i.itemType, itemId: i.itemId ?? null, connectorRef: i.connectorRef ?? null, core: !!i.core, locked: !!i.locked })); return json(200, { ok: true }); }
      if (m[2] === "publish" && method === "POST") { p.status = "published"; return json(200, { version: 1 }); }
      if (m[2] === "assignments" && method === "PUT") { p.assignments = body.userIds.map((userId) => ({ userId, status: "active" })); return json(200, { added: body.userIds, removed: [] }); }
    }
    if (path === "/api/settings/workflow-recipients") {
      if (method === "GET") return json(200, { entries: s.recipients.map((r, i) => ({ id: `r${i}`, ...r })) });
      if (method === "POST") { const created = !s.recipients.some((r) => r.value === body.value); if (created) s.recipients.push({ format: body.format, value: body.value }); return json(created ? 201 : 200, { value: body.value, created }); }
    }
    if (path === "/api/intel/admin/projects" && method === "GET") return json(200, { projects: s.projects.map((p) => ({ id: p.id })) });
    if ((m = path.match(/^\/api\/intel\/admin\/projects\/([^/]+)(?:\/(schedule|finding-actions))?$/))) {
      const p = proj(m[1]); if (!p) return json(404, { error: "not found" });
      if (!m[2] && method === "GET") return json(200, { project: { id: p.id, schedule: p.schedule ?? null } });
      if (m[2] === "schedule" && method === "PUT") { p.schedule = { ...body, timeZone: "America/New_York" }; return json(200, { ok: true }); }
      if (m[2] === "finding-actions" && method === "GET") return json(200, { rules: p.rules.map((r) => ({ ruleId: r.ruleId, name: r.ruleId, actions: r.actions.map((a) => ({ key: a.key, label: a.key, enabled: !(p.disabled || []).includes(`${r.ruleId}:${a.key}`) })) })), olderEntries: p.olderEntries || [] });
      if (m[2] === "finding-actions" && method === "PUT") { p.disabled = body.disabled; return json(200, { ok: true }); }
    }
    return json(404, { error: `fake: no route ${method} ${path}` });
  }

  const fetchFn = async (url, init = {}) => {
    const method = (init.method || "GET").toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    return handle(method, url, body);
  };
  return { fetch: fetchFn, calls, state: s, disabledOf };
}

/** Evaluate a script file the way evaluate_script does: the text is one function expression. */
export function asFunction(src) {
  return (0, eval)(`(${src})`);
}
