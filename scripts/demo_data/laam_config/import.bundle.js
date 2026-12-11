async (args) => {
  // Idempotent import of an exported prod LAAM config into the DEMO org, run as owner.poslog in a logged-in LOCAL page.
  // Use import.bundle.js (this file + remap.mjs inlined by build.mjs); this source alone has no `remap`.
  // args: { exported, idMap: { connector, user, demoEmails }, projectId }
  //   exported   the JSON export.js returned (secret scan + email scrub happen in remap, before any write)
  //   idMap      prod MCP server slug -> demo slug (graph mcp nodes only; catalog ids need no entry), prod user id -> demo user id, demoEmails (agent/skill/workflow/preset
  //              maps are filled in here as entities are created or found by name)
  //   projectId  the demo business project (created by hand first); schedule + finding-action switches go there
  // Upsert rule: match by name within the owner's own scope; create when missing, update only when content differs,
  // so a second run performs no write. Writes use these routes (shapes from LAAM/src/app/api, zod/service checks):
  //   GET  /api/org-items                              { items: [{id,kind,name,description,system?,skillIds?,instructions?}] }
  //   POST /api/org-items                              { kind: agent|skill|workflow, name, description?, system|instructions|graph } -> 201 { id }
  //   PATCH /api/org-items/[kind]/[id]                 { name?, description?, system?, instructions?, graph? }
  //   PUT  /api/org-items/agent/[id]/skills            { skillIds } (org skills of this org, max 20, prompt order)
  //   GET  /api/workflows/[id]                         graph compare for an existing org workflow
  //   GET  /api/workflows/[id]/finding-action          { config }
  //   PUT  /api/workflows/[id]/finding-action          findingActionSchema body (rules must be installed in an org project)
  //   GET  /api/presets                                { presets: [{id,name,status,...}] }
  //   POST /api/presets                                { name, description? } -> 201 { preset: {id} }
  //   GET  /api/presets/[id]                           { preset: { description, priority, status, items, assignments } }
  //   PATCH /api/presets/[id]                          { description?, priority? }
  //   PUT  /api/presets/[id]/items                     { items: [{itemType,itemId|connectorRef,core,locked}] }
  //   POST /api/presets/[id]/publish                   {} -> { version }
  //   PUT  /api/presets/[id]/assignments               { userIds }
  //   GET/POST /api/settings/workflow-recipients       { entries } / { format, value }
  //   GET/POST/PATCH /api/skills[/id]                  personal skills: { name, instructions, description? } -> { skill }
  //   GET/POST/PATCH /api/custom-agents[/id]           personal agents: { name, system, description? } -> { agent }
  //   GET  /api/workflows?limit&offset                 { items, total } (items carry source: personal|preset)
  //   POST /api/workflows                              { name, graph } -> 201 { id }; PATCH /api/workflows/[id] { graph }
  //   GET/POST /api/workflows/schedules                [rows] / { workflowId, cron, timezone, catchupPolicy } (409 needs_reactivation for org workflows)
  //   GET  /api/intel/admin/projects/[id]              { project: { schedule } }
  //   PUT  /api/intel/admin/projects/[id]/schedule     { hour, minute, enabled }
  //   GET/PUT /api/intel/admin/projects/[id]/finding-actions   { rules } / { disabled: ["RULE:key"] }
  // Not created: personal agent->skill links (no GET to export them), preset version history, chats, cases, findings.

  // Pure transform: exported prod LAAM config + idMap -> import payload for the demo org.
// No imports, no I/O, no ambient state: build.mjs inlines this file into import.bundle.js
// (a browser page cannot import modules), so everything here must stay a plain function declaration.
//
// idMap = { agent, skill, workflow, preset, connector, user: { <source id>: <demo id> }, demoEmails: [..] }
//   - agent/skill/workflow/preset map to the ids created in the demo org. Import creates entities in dependency
//     order and calls remap once per phase with `sections`, so only the kinds a phase needs must be known yet.
//   - connector maps prod MCP server slugs (graph `mcp` nodes) to the demo org's slugs (intel / laam_cases pass through).
//     Preset connector items and graph `connector` nodes use catalog ids (CATALOG_CONNECTORS), never mapped.
//   - user maps source user ids (preset assignees) to the demo users.
//   - demoEmails are the only emails allowed to survive; every other email is replaced by demoEmails[0].

const SECRET_RE = /(api[_-]?key|token|secret|password|authorization|bearer)/i;
const CRED_URL_RE = /[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@/i; // scheme://user[:pass]@host
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const BUILTIN_CONNECTORS = new Set(["intel", "laam_cases"]);
// Connector ids a preset may bundle (and the catalog ids a graph `connector` node names): the non-hidden registry
// ids plus "daab". Mirrors ALLOWED_CONNECTORS in LAAM/src/lib/presets/service.ts (~:66) built from
// LAAM/src/lib/connectors/registry.ts (laam_cases is hidden, so it is NOT allowed). Same on prod and local.
const CATALOG_CONNECTORS = new Set(["demo", "github", "trello", "jira", "google-drive", "google-calendar", "gmail", "slack", "whatsapp", "zalo", "apilayer", "public_apis", "daab"]);
const ALL_SECTIONS = ["skills", "agents", "workflows", "presets", "personal.skills", "personal.agents", "personal.workflows", "personal.schedules", "recipients", "project"];

/** Paths (never values) of every key or string value that looks like a secret. */
function findSecrets(value, path = "") {
  const hits = [];
  const walk = (v, p) => {
    if (typeof v === "string") {
      if (SECRET_RE.test(v) || CRED_URL_RE.test(v)) hits.push(p || "$");
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${p}[${i}]`));
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        const kp = p ? `${p}.${k}` : k;
        if (SECRET_RE.test(k)) hits.push(kp);
        walk(x, kp);
      }
    }
  };
  walk(value, path);
  return hits;
}

function mapId(idMap, kind, id) {
  const v = idMap && idMap[kind] ? idMap[kind][id] : undefined;
  if (v === undefined || v === null || v === "") throw new Error(`remap: unknown ${kind} id: ${id}`);
  return v;
}
const knownId = (idMap, kind, id) => (idMap && idMap[kind] && idMap[kind][id]) || null;

function mapConnector(idMap, slug) {
  if (BUILTIN_CONNECTORS.has(slug)) return slug;
  return mapId(idMap, "connector", slug);
}

function presetConnector(ref) {
  if (!CATALOG_CONNECTORS.has(ref)) throw new Error(`remap: preset connector "${ref}" is not allowed (400 connector_not_allowed): allowed ${[...CATALOG_CONNECTORS].join(", ")}`);
  return ref;
}

function dupNames(list, label) {
  const seen = new Set();
  for (const x of list || []) {
    if (seen.has(x.name)) throw new Error(`remap: duplicate ${label} name in export: "${x.name}" (upsert-by-name needs unique names; rename one in prod or drop it from the export)`);
    seen.add(x.name);
  }
}

function scrubEmails(value, allowed, replacement) {
  const walk = (v) => {
    if (typeof v === "string") return v.replace(EMAIL_RE, (m) => (allowed.has(m.toLowerCase()) ? m : replacement));
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value);
}

function remapGraph(graph, idMap) {
  const walkNodes = (g) => ({
    ...g,
    nodes: g.nodes.map((n) => {
      if (n.kind === "agent" && n.customAgentId) return { ...n, customAgentId: mapId(idMap, "agent", n.customAgentId) };
      if (n.kind === "mcp") return { ...n, server: mapConnector(idMap, n.server) };
      if (n.kind === "connector") return { ...n, connectorId: CATALOG_CONNECTORS.has(n.connectorId) ? n.connectorId : mapConnector(idMap, n.connectorId) };
      if (n.kind === "foreach") return { ...n, body: walkNodes(n.body) };
      return n;
    }),
  });
  return walkNodes(graph);
}

function remap(exported, idMap, opts) {
  if (!exported || exported.version !== 1) throw new Error("remap: unsupported export version");
  const sections = (opts && opts.sections) || ALL_SECTIONS;
  const want = (s) => sections.includes(s);

  const hits = findSecrets(exported);
  if (hits.length) throw new Error(`remap: refusing, secret-like content at ${hits.slice(0, 10).join(", ")}${hits.length > 10 ? ` (+${hits.length - 10} more)` : ""}`);

  const demoEmails = (idMap && idMap.demoEmails) || [];
  if (!demoEmails.length) throw new Error("remap: idMap.demoEmails is required (the demo users' emails)");
  const allowed = new Set(demoEmails.map((e) => e.toLowerCase()));
  // Source recipients are dropped (replaced below), so they are not scrubbed; everything else is.
  const { recipients: _drop, ...rest } = exported;
  const x = scrubEmails(rest, allowed, demoEmails[0]);

  dupNames(exported.org && exported.org.agents, "org agent");
  dupNames(exported.org && exported.org.skills, "org skill");
  dupNames(exported.org && exported.org.workflows, "org workflow");
  dupNames(exported.presets, "preset");
  dupNames(exported.personal && exported.personal.agents, "personal agent");
  dupNames(exported.personal && exported.personal.skills, "personal skill");
  dupNames(exported.personal && exported.personal.workflows, "personal workflow");

  const out = {};
  const org = x.org || { skills: [], agents: [], workflows: [] };
  const personal = x.personal || { skills: [], agents: [], workflows: [], schedules: [] };

  if (want("skills")) {
    out.skills = org.skills.map((s) => ({ srcId: s.id, localId: knownId(idMap, "skill", s.id), name: s.name, description: s.description ?? null, instructions: s.instructions }));
  }
  if (want("agents")) {
    out.agents = org.agents.map((a) => ({
      srcId: a.id, localId: knownId(idMap, "agent", a.id), name: a.name, description: a.description ?? null, system: a.system,
      skillIds: (a.skillIds || []).map((s) => mapId(idMap, "skill", s)),
    }));
  }
  if (want("workflows")) {
    out.workflows = org.workflows.map((w) => ({
      srcId: w.id, localId: knownId(idMap, "workflow", w.id), name: w.name, description: w.description ?? null,
      graph: remapGraph(w.graph, idMap), findingAction: w.findingAction ?? null,
    }));
  }
  if (want("presets")) {
    out.presets = (x.presets || []).map((p) => ({
      srcId: p.id, localId: knownId(idMap, "preset", p.id), name: p.name, description: p.description ?? null, priority: p.priority ?? 0, status: p.status,
      items: p.items.map((i) =>
        i.itemType === "connector"
          ? { itemType: "connector", connectorRef: presetConnector(i.connectorRef), core: !!i.core, locked: !!i.locked }
          : { itemType: i.itemType, itemId: mapId(idMap, i.itemType, i.itemId), core: !!i.core, locked: !!i.locked }),
      userIds: (p.assignedUserIds || []).map((u) => mapId(idMap, "user", u)),
    }));
  }
  if (sections.some((n) => n.startsWith("personal."))) out.personal = {};
  if (want("personal.skills")) {
    out.personal.skills = personal.skills.map((s) => ({ srcId: s.id, localId: knownId(idMap, "skill", s.id), name: s.name, description: s.description ?? null, instructions: s.instructions }));
  }
  if (want("personal.agents")) {
    out.personal.agents = personal.agents.map((a) => ({ srcId: a.id, localId: knownId(idMap, "agent", a.id), name: a.name, description: a.description ?? null, system: a.system }));
  }
  if (want("personal.workflows")) {
    out.personal.workflows = personal.workflows.map((w) => ({ srcId: w.id, localId: knownId(idMap, "workflow", w.id), name: w.name, description: w.description ?? null, graph: remapGraph(w.graph, idMap) }));
  }
  if (want("personal.schedules")) {
    out.personal.schedules = personal.schedules.map((s) => ({ ...s, workflowId: mapId(idMap, "workflow", s.workflowId) }));
  }
  if (want("recipients")) out.recipients = demoEmails.map((value) => ({ format: "email", value }));
  if (want("project")) out.project = { schedule: x.project ? x.project.schedule : null, disabled: x.project ? x.project.disabledFindingActions || [] : [] };
  return out;
}
  if (typeof remap !== "function") throw new Error("remap is missing: use import.bundle.js (node scripts/demo_data/laam_config/build.mjs)");

  const exported = args.exported;
  const idMap = { agent: {}, skill: {}, workflow: {}, preset: {}, connector: {}, user: {}, ...args.idMap };
  for (const k of ["agent", "skill", "workflow", "preset"]) idMap[k] = { ...idMap[k] };
  const created = {}, updated = {}, unchanged = {};
  const pending = [];
  const bump = (bag, k) => { bag[k] = (bag[k] || 0) + 1; };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const descOf = (d) => (d == null || d === "" ? null : d);

  // Fail before the first write: run the whole remap against placeholder ids for the entities created later, so an
  // unknown connector/user, a secret or a missing demoEmails is reported while the demo org is still untouched.
  const ph = (list) => Object.fromEntries(list.map((x) => [x.id, "pending"]));
  const o = exported.org || { skills: [], agents: [], workflows: [] };
  const pe = exported.personal || { skills: [], agents: [], workflows: [] };
  remap(exported, {
    ...idMap,
    agent: { ...ph([...o.agents, ...pe.agents]), ...idMap.agent },
    skill: { ...ph([...o.skills, ...pe.skills]), ...idMap.skill },
    workflow: { ...ph([...o.workflows, ...pe.workflows]), ...idMap.workflow },
    preset: { ...ph(exported.presets || []), ...idMap.preset },
  });

  const api = async (method, path, body, tolerate) => {
    const res = await fetch(path, {
      method, credentials: "same-origin",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok && !(tolerate && tolerate.includes(res.status))) {
      const detail = data && (data.error || data.code || data.message) ? ` ${data.error || data.code}${data.message ? `: ${data.message}` : ""}` : "";
      throw new Error(`${method} ${path} -> ${res.status}${detail}`);
    }
    return { status: res.status, body: data };
  };
  const get = async (path) => (await api("GET", path)).body;

  // Read every list the upserts match against, and refuse ambiguity BEFORE the first write: names are not unique in
  // LAAM, so two local rows with the wanted name would make "upsert by name" pick one arbitrarily.
  const orgItems = (await get("/api/org-items")).items;
  const existingPresets = (await get("/api/presets")).presets.filter((p) => p.status !== "archived");
  const myskills = (await get("/api/skills")).skills.filter((s) => s.source === "personal");
  const myagents = (await get("/api/custom-agents")).agents.filter((a) => a.source === "personal");
  const listed = [];
  for (let offset = 0; ; offset += 200) {
    const page = await get(`/api/workflows?limit=200&offset=${offset}`);
    listed.push(...page.items);
    if (listed.length >= page.total || page.items.length === 0) break;
  }
  const mywf = listed.filter((w) => w.source === "personal");
  const ambiguous = (label, rows, wanted) => {
    for (const w of wanted) if (rows.filter((r) => r.name === w.name).length > 1) throw new Error(`import: more than one existing ${label} named "${w.name}" in the demo org; remove or rename the extras first`);
  };
  ambiguous("org skill", orgItems.filter((i) => i.kind === "skill"), o.skills);
  ambiguous("org agent", orgItems.filter((i) => i.kind === "agent"), o.agents);
  ambiguous("org workflow", orgItems.filter((i) => i.kind === "workflow"), o.workflows);
  ambiguous("preset", existingPresets, exported.presets || []);
  ambiguous("personal skill", myskills, pe.skills);
  ambiguous("personal agent", myagents, pe.agents);
  ambiguous("personal workflow", mywf, pe.workflows);

  // Rule ids (finding-action config, disabled quick-actions) must exist in the local project's installed pack, or
  // PUT .../finding-action answers 400 unknown_rule only after earlier writes. Thresholds are not exported: see report.
  if (args.projectId) {
    const installed = (await get(`/api/intel/admin/projects/${args.projectId}/finding-actions`)).rules.map((r) => r.ruleId);
    const known = new Set(installed);
    const wanted = [
      ...o.workflows.flatMap((w) => (w.findingAction ? w.findingAction.ruleIds : [])),
      ...((exported.project && exported.project.disabledFindingActions) || []).map((e) => installed.find((r) => e.startsWith(`${r}:`)) || e.slice(0, e.lastIndexOf(":"))),
    ];
    const missing = [...new Set(wanted.filter((r) => !known.has(r)))];
    if (missing.length) throw new Error(`import: rule id(s) not installed in the local project: ${missing.join(", ")} (pack mismatch with prod?)`);
  }

  // ── org skills ──
  const orgNamed = (kind, name) => orgItems.find((i) => i.kind === kind && i.name === name);
  for (const s of remap(exported, idMap, { sections: ["skills"] }).skills) {
    const ex = orgNamed("skill", s.name);
    if (!ex) {
      idMap.skill[s.srcId] = (await api("POST", "/api/org-items", { kind: "skill", name: s.name, instructions: s.instructions, ...(s.description ? { description: s.description } : {}) })).body.id;
      bump(created, "skills");
    } else {
      idMap.skill[s.srcId] = ex.id;
      if (ex.instructions !== s.instructions || descOf(ex.description) !== s.description) {
        await api("PATCH", `/api/org-items/skill/${ex.id}`, { instructions: s.instructions, ...(s.description ? { description: s.description } : {}) });
        bump(updated, "skills");
      } else bump(unchanged, "skills");
    }
  }

  // ── org agents, then their skill links ──
  for (const a of remap(exported, idMap, { sections: ["agents"] }).agents) {
    const ex = orgNamed("agent", a.name);
    let id, existingSkills = [], changed = false;
    if (!ex) {
      id = (await api("POST", "/api/org-items", { kind: "agent", name: a.name, system: a.system, ...(a.description ? { description: a.description } : {}) })).body.id;
      bump(created, "agents");
    } else {
      id = ex.id; existingSkills = ex.skillIds || [];
      if (ex.system !== a.system || descOf(ex.description) !== a.description) {
        await api("PATCH", `/api/org-items/agent/${id}`, { system: a.system, ...(a.description ? { description: a.description } : {}) });
        bump(updated, "agents"); changed = true;
      }
    }
    idMap.agent[a.srcId] = id;
    if (!same([...existingSkills].sort(), [...a.skillIds].sort())) {
      await api("PUT", `/api/org-items/agent/${id}/skills`, { skillIds: a.skillIds });
      if (ex && !changed) bump(updated, "agents");
    } else if (ex && !changed) bump(unchanged, "agents");
  }

  // ── org workflows (+ finding-action config) ──
  for (const w of remap(exported, idMap, { sections: ["workflows"] }).workflows) {
    const ex = orgNamed("workflow", w.name);
    let id, changed = false;
    if (!ex) {
      id = (await api("POST", "/api/org-items", { kind: "workflow", name: w.name, graph: w.graph })).body.id;
      bump(created, "workflows");
    } else {
      id = ex.id;
      if (!same((await get(`/api/workflows/${id}`)).graph, w.graph)) {
        await api("PATCH", `/api/org-items/workflow/${id}`, { graph: w.graph });
        bump(updated, "workflows"); changed = true;
      }
    }
    idMap.workflow[w.srcId] = id;
    if (w.findingAction) {
      const cur = (await get(`/api/workflows/${id}/finding-action`)).config;
      if (!same(cur, w.findingAction)) {
        await api("PUT", `/api/workflows/${id}/finding-action`, w.findingAction);
        if (ex && !changed) bump(updated, "workflows");
        changed = true;
      }
    }
    if (ex && !changed) bump(unchanged, "workflows");
  }

  // ── presets: create/find by name, set items, publish, assign ──
  const itemKey = (i) => `${i.itemType}:${i.itemId ?? i.connectorRef}:${!!i.core}:${!!i.locked}`;
  for (const p of remap(exported, idMap, { sections: ["presets"] }).presets) {
    const ex = existingPresets.find((x) => x.name === p.name);
    let id, changed = false;
    if (!ex) {
      id = (await api("POST", "/api/presets", { name: p.name, ...(p.description ? { description: p.description } : {}) })).body.preset.id;
      bump(created, "presets"); changed = true;
    } else id = ex.id;
    idMap.preset[p.srcId] = id;
    const cur = (await get(`/api/presets/${id}`)).preset;
    if (descOf(cur.description) !== p.description || (cur.priority ?? 0) !== p.priority) {
      await api("PATCH", `/api/presets/${id}`, { ...(p.description ? { description: p.description } : {}), priority: p.priority });
      changed = true;
    }
    if (!same(cur.items.map(itemKey).sort(), p.items.map(itemKey).sort())) {
      await api("PUT", `/api/presets/${id}/items`, { items: p.items });
      changed = true;
    }
    if (p.status === "published" && cur.status !== "published") {
      await api("POST", `/api/presets/${id}/publish`, {});
      changed = true;
    }
    const assigned = cur.assignments.filter((a) => a.status === "active").map((a) => a.userId).sort();
    if (!same(assigned, [...p.userIds].sort())) {
      await api("PUT", `/api/presets/${id}/assignments`, { userIds: p.userIds });
      changed = true;
    }
    if (ex) bump(changed ? updated : unchanged, "presets");
  }

  // ── workflow recipients: only the demo users ──
  const haveRecipients = new Set((await get("/api/settings/workflow-recipients")).entries.map((e) => `${e.format}:${e.value}`));
  for (const r of remap(exported, idMap, { sections: ["recipients"] }).recipients) {
    if (haveRecipients.has(`${r.format}:${r.value}`)) { bump(unchanged, "recipients"); continue; }
    await api("POST", "/api/settings/workflow-recipients", r);
    bump(created, "recipients");
  }

  // ── owner's personal skills / agents / workflows / schedules ──
  const mine = remap(exported, idMap, { sections: ["personal.skills"] }).personal;
  for (const s of mine.skills) {
    const ex = myskills.find((x) => x.name === s.name);
    if (!ex) { idMap.skill[s.srcId] = (await api("POST", "/api/skills", { name: s.name, instructions: s.instructions, ...(s.description ? { description: s.description } : {}) })).body.skill.id; bump(created, "personalSkills"); continue; }
    idMap.skill[s.srcId] = ex.id;
    if (ex.instructions !== s.instructions || descOf(ex.description) !== s.description) { await api("PATCH", `/api/skills/${ex.id}`, { instructions: s.instructions, ...(s.description ? { description: s.description } : {}) }); bump(updated, "personalSkills"); } else bump(unchanged, "personalSkills");
  }
  for (const a of remap(exported, idMap, { sections: ["personal.agents"] }).personal.agents) {
    const ex = myagents.find((x) => x.name === a.name);
    if (!ex) { idMap.agent[a.srcId] = (await api("POST", "/api/custom-agents", { name: a.name, system: a.system, ...(a.description ? { description: a.description } : {}) })).body.agent.id; bump(created, "personalAgents"); continue; }
    idMap.agent[a.srcId] = ex.id;
    if (ex.system !== a.system || descOf(ex.description) !== a.description) { await api("PATCH", `/api/custom-agents/${ex.id}`, { system: a.system, ...(a.description ? { description: a.description } : {}) }); bump(updated, "personalAgents"); } else bump(unchanged, "personalAgents");
  }
  for (const w of remap(exported, idMap, { sections: ["personal.workflows"] }).personal.workflows) {
    const ex = mywf.find((x) => x.name === w.name);
    if (!ex) { idMap.workflow[w.srcId] = (await api("POST", "/api/workflows", { name: w.name, graph: w.graph })).body.id; bump(created, "personalWorkflows"); continue; }
    idMap.workflow[w.srcId] = ex.id;
    if (!same((await get(`/api/workflows/${ex.id}`)).graph, w.graph)) { await api("PATCH", `/api/workflows/${ex.id}`, { graph: w.graph }); bump(updated, "personalWorkflows"); } else bump(unchanged, "personalWorkflows");
  }
  const haveSchedules = await get("/api/workflows/schedules");
  const wfName = (id) => { const e = Object.entries(idMap.workflow).find(([, v]) => v === id); const src = e && [...o.workflows, ...pe.workflows].find((w) => w.id === e[0]); return src ? src.name : id; };
  for (const s of remap(exported, idMap, { sections: ["personal.schedules"] }).personal.schedules) {
    if (haveSchedules.some((h) => h.workflowId === s.workflowId && h.cron === s.cron)) { bump(unchanged, "schedules"); continue; }
    const r = await api("POST", "/api/workflows/schedules", { workflowId: s.workflowId, cron: s.cron, timezone: s.timezone, catchupPolicy: s.catchupPolicy }, [404, 409]);
    if (r.status === 201) bump(created, "schedules");
    else if (r.status === 409) pending.push(`schedule "${s.cron}" on "${wfName(s.workflowId)}": ${r.body.code} (confirm the workflow's writes in the UI as the owner, then add the schedule)`);
    else pending.push(`schedule "${s.cron}" on "${wfName(s.workflowId)}": workflow not usable by this user yet (assign its preset first)`);
  }

  // ── project: daily schedule + finding quick-actions switched off ──
  const proj = remap(exported, idMap, { sections: ["project"] }).project;
  if (!args.projectId) pending.push("projectId not given: project schedule and finding-action switches were not applied");
  else {
    const cur = (await get(`/api/intel/admin/projects/${args.projectId}`)).project;
    const sch = proj.schedule;
    if (sch && !(cur.schedule && cur.schedule.hour === sch.hour && cur.schedule.minute === sch.minute && cur.schedule.enabled === sch.enabled)) {
      await api("PUT", `/api/intel/admin/projects/${args.projectId}/schedule`, { hour: sch.hour, minute: sch.minute, enabled: sch.enabled });
      bump(updated, "projectSchedule");
    }
    const fa = await get(`/api/intel/admin/projects/${args.projectId}/finding-actions`);
    const nowOff = fa.rules.flatMap((r) => r.actions.filter((a) => !a.enabled).map((a) => `${r.ruleId}:${a.key}`)).sort();
    if (!same(nowOff, [...proj.disabled].sort())) {
      await api("PUT", `/api/intel/admin/projects/${args.projectId}/finding-actions`, { disabled: proj.disabled });
      bump(updated, "projectFindingActions");
    }
  }

  return { created, updated, unchanged, pending, idMap: { agent: idMap.agent, skill: idMap.skill, workflow: idMap.workflow, preset: idMap.preset } };
}
