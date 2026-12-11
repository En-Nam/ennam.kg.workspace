// Shared test fixture: a small prod-shaped export with one of every id kind. Synthetic values only.
export const sampleExport = () => ({
  version: 1,
  exportedAt: "2026-12-11T00:00:00.000Z",
  sourceProjectId: "p-src",
  notes: [],
  org: {
    skills: [
      { id: "sk-1", name: "Tone", description: "Be brief", instructions: "Answer in two lines. Ask jane.doe@acme.com when unsure." },
    ],
    agents: [
      { id: "ag-1", name: "Analyst", description: null, system: "You are an analyst. Escalate to boss@acme.com.", skillIds: ["sk-1"] },
    ],
    workflows: [
      {
        id: "wf-1",
        name: "Daily check",
        description: null,
        graph: {
          nodes: [
            { id: "a", kind: "agent", prompt: "Mail ops@acme.com", customAgentId: "ag-1" },
            { id: "m", kind: "mcp", server: "daab-prod", tool: "kg_query", args: { q: "x" } },
            { id: "c", kind: "connector", connectorId: "intel", action: "intel_list", args: {} },
            { id: "f", kind: "foreach", items: "{{steps.m.output}}", body: { nodes: [{ id: "b", kind: "agent", prompt: "p", customAgentId: "ag-1" }], edges: [] } },
          ],
          edges: [{ from: "a", to: "m" }],
        },
        findingAction: { enabled: true, label: { en: "Act", vi: "Lam" }, ruleIds: ["RET-VOID-002"], scope: "single", personas: null, fields: [], reminderDays: null },
      },
    ],
  },
  personal: {
    skills: [{ id: "psk-1", name: "Mine", description: null, instructions: "do it" }],
    agents: [{ id: "pag-1", name: "Mine agent", description: null, system: "sys" }],
    workflows: [{ id: "pwf-1", name: "Mine wf", description: null, graph: { nodes: [{ id: "a", kind: "agent", prompt: "p", customAgentId: "pag-1" }], edges: [] } }],
    schedules: [{ workflowId: "pwf-1", cron: "0 6 * * *", timezone: "America/New_York", catchupPolicy: "skip", enabled: true }],
  },
  presets: [
    {
      id: "pr-1",
      name: "Owner kit",
      description: "d",
      priority: 0,
      status: "published",
      items: [
        { itemType: "agent", itemId: "ag-1", core: true, locked: false },
        { itemType: "skill", itemId: "sk-1", core: false, locked: false },
        { itemType: "workflow", itemId: "wf-1", core: false, locked: true },
        { itemType: "connector", connectorRef: "daab-prod", core: true, locked: false },
      ],
      assignedUserIds: ["u-1"],
    },
  ],
  recipients: [
    { format: "email", value: "ops@acme.com" },
    { format: "slack_channel", value: "C0123456" },
  ],
  project: { schedule: { hour: 6, minute: 0, enabled: true }, disabledFindingActions: ["RET-X:snooze"] },
});

export const sampleIdMap = () => ({
  agent: { "ag-1": "AG-L", "pag-1": "PAG-L" },
  skill: { "sk-1": "SK-L", "psk-1": "PSK-L" },
  workflow: { "wf-1": "WF-L", "pwf-1": "PWF-L" },
  preset: { "pr-1": "PR-L" },
  connector: { "daab-prod": "daab-local" },
  user: { "u-1": "U-L" },
  demoEmails: ["owner.poslog@yopmail.com", "admin.poslog@yopmail.com", "member.poslog@yopmail.com"],
});
