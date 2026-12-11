async (args) => {
  // READ-ONLY export of the prod LAAM config, run as owner.tlog in a logged-in page (Chrome DevTools evaluate_script).
  // Every request goes through guardedFetch, which throws on any method other than GET.
  // args: { projectId?: string }  source business project; optional when the org has exactly one.
  //
  // Routes read (all GET, same-origin):
  //   /api/org-items                          { items: [{id,kind,name,description,system?,skillIds?,instructions?}] } org agents/skills/workflows
  //   /api/custom-agents                      { agents: [{id,name,description,system,source: personal|preset}] }
  //   /api/skills                             { skills: [{id,name,description,instructions,source}] }
  //   /api/presets                            { presets: [{id,name,description,priority,status}] }
  //   /api/presets/[id]                       { preset: {..., items: [{itemType,itemId,connectorRef,core,locked}], assignments: [{userId,status}]} }
  //   /api/workflows?limit&offset             { items: [{id,name,source,...}], total }
  //   /api/workflows/[id]                     workflow row: { id, name, description, graph, findingAction, source }
  //   /api/workflows/[id]/finding-action      { config } (org workflows; owner/admin)
  //   /api/workflows/schedules                [ { workflowId, cron, timezone, catchupPolicy, enabled } ] (caller's own)
  //   /api/settings/workflow-recipients       { entries: [{id,format,value}] }
  //   /api/intel/admin/projects               { projects: [{id,...}] } (only to pick the project when args.projectId is absent)
  //   /api/intel/admin/projects/[id]          { project: { schedule: {enabled,hour,minute,timeZone}|null } }
  //   /api/intel/admin/projects/[id]/finding-actions   { rules: [{ruleId, actions:[{key,enabled}]}], olderEntries }
  // Not copied: chats, cases, findings, preset version history, rule overrides, draft/archived presets.
  const guardedFetch = (url, init) => {
    const method = String((init && init.method) || "GET").toUpperCase();
    if (method !== "GET") throw new Error(`export.js is read-only: refused ${method} ${url}`);
    return fetch(url, { method: "GET", credentials: "same-origin", headers: { accept: "application/json" } });
  };
  const get = async (path) => {
    const res = await guardedFetch(path);
    if (!res.ok) throw new Error(`GET ${path} -> ${res.status}`);
    return res.json();
  };
  const CAP = 200; // /api/org-items caps each kind at 200 rows: a full page may be a truncated one
  const notes = [];

  // Org items: agents (with skill links), skills, workflows.
  const items = (await get("/api/org-items")).items;
  const ofKind = (k) => items.filter((i) => i.kind === k);
  for (const k of ["agent", "skill", "workflow"]) if (ofKind(k).length >= CAP) throw new Error(`org ${k} list hit the ${CAP} cap: export would be partial`);
  const orgSkills = ofKind("skill").map((s) => ({ id: s.id, name: s.name, description: s.description ?? null, instructions: s.instructions }));
  const orgAgents = ofKind("agent").map((a) => ({ id: a.id, name: a.name, description: a.description ?? null, system: a.system, skillIds: a.skillIds || [] }));
  const orgWorkflows = [];
  for (const w of ofKind("workflow")) {
    const full = await get(`/api/workflows/${w.id}`);
    const fa = await get(`/api/workflows/${w.id}/finding-action`);
    orgWorkflows.push({ id: w.id, name: w.name, description: full.description ?? null, graph: full.graph, findingAction: fa.config ?? null });
  }

  // Personal rows of the exporting user.
  const personalAgents = (await get("/api/custom-agents")).agents
    .filter((a) => a.source === "personal")
    .map((a) => ({ id: a.id, name: a.name, description: a.description ?? null, system: a.system }));
  const personalSkills = (await get("/api/skills")).skills
    .filter((s) => s.source === "personal")
    .map((s) => ({ id: s.id, name: s.name, description: s.description ?? null, instructions: s.instructions }));
  if (personalAgents.length) notes.push("Personal agent->skill links have no GET route: they are NOT exported. Re-attach by hand if any matter.");
  const listed = [];
  for (let offset = 0; ; offset += CAP) {
    const page = await get(`/api/workflows?limit=${CAP}&offset=${offset}`);
    listed.push(...page.items);
    if (listed.length >= page.total || page.items.length === 0) break;
  }
  const personalWorkflows = [];
  for (const w of listed.filter((x) => x.source === "personal")) {
    const full = await get(`/api/workflows/${w.id}`);
    personalWorkflows.push({ id: w.id, name: w.name, description: full.description ?? null, graph: full.graph });
  }
  const exportedWf = new Set([...personalWorkflows, ...orgWorkflows].map((w) => w.id));
  const allSchedules = await get("/api/workflows/schedules");
  const schedules = allSchedules
    .filter((s) => exportedWf.has(s.workflowId))
    .map((s) => ({ workflowId: s.workflowId, cron: s.cron, timezone: s.timezone, catchupPolicy: s.catchupPolicy, enabled: s.enabled }));
  if (schedules.length < allSchedules.length) notes.push(`${allSchedules.length - schedules.length} schedule(s) point at workflows that are not exported and were skipped.`);

  // Presets: only the current published state (items are the live set), with direct assignees.
  const presets = [];
  for (const p of (await get("/api/presets")).presets.filter((x) => x.status === "published")) {
    const full = (await get(`/api/presets/${p.id}`)).preset;
    presets.push({
      id: p.id, name: p.name, description: p.description ?? null, priority: p.priority ?? 0, status: p.status,
      items: full.items.map((i) =>
        i.itemType === "connector"
          ? { itemType: "connector", connectorRef: i.connectorRef, core: !!i.core, locked: !!i.locked }
          : { itemType: i.itemType, itemId: i.itemId, core: !!i.core, locked: !!i.locked }),
      assignedUserIds: full.assignments.filter((a) => a.status === "active").map((a) => a.userId),
    });
  }

  const recipients = (await get("/api/settings/workflow-recipients")).entries.map((e) => ({ format: e.format, value: e.value }));

  // Project settings: daily schedule + disabled finding quick-actions.
  let projectId = args && args.projectId;
  if (!projectId) {
    const projects = (await get("/api/intel/admin/projects")).projects;
    if (projects.length !== 1) throw new Error(`pass args.projectId: the org has ${projects.length} business projects`);
    projectId = projects[0].id;
  }
  const project = (await get(`/api/intel/admin/projects/${projectId}`)).project;
  const fa = await get(`/api/intel/admin/projects/${projectId}/finding-actions`);
  const disabledFindingActions = fa.rules.flatMap((r) => r.actions.filter((a) => !a.enabled).map((a) => `${r.ruleId}:${a.key}`));
  if (fa.olderEntries.length) notes.push(`${fa.olderEntries.length} older disabled finding-action entr(ies) belong to a pack version that is not installed and were skipped.`);

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    sourceProjectId: projectId,
    notes,
    org: { skills: orgSkills, agents: orgAgents, workflows: orgWorkflows },
    personal: { skills: personalSkills, agents: personalAgents, workflows: personalWorkflows, schedules },
    presets,
    recipients,
    project: { schedule: project.schedule ? { hour: project.schedule.hour, minute: project.schedule.minute, enabled: project.schedule.enabled } : null, disabledFindingActions },
  };
}
