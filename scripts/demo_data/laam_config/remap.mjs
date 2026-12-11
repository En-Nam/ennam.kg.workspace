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

export { remap, findSecrets };
