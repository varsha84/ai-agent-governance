/**
 * Builds the dashboard read API shapes (packages/controls/src/read-api.ts) from stored rows.
 * The current policy result is the latest evidence row per control.
 */
import {
  POLICIES,
  TESTING_TYPE_OF,
  bashPattern,
  classifyTool,
  deriveStatus,
  enabledByDefault,
  policyCounts,
  policyTitle,
  resolveActionLevel,
  permissionTypes,
  riskTier,
  suggestAiActLevel,
  aiActFields,
  unusedConnectorsFromSessions,
  type ActionLevel,
  type ActionView,
  type Agent,
  type AgentDetail,
  type AiActConfirmation,
  type AgentListItem,
  type AgentListResponse,
  type ControlId,
  type DirectoryImportView,
  type EvidenceRecord,
  type EvidenceView,
  type InventorySummary,
  type PolicySetting,
  type PolicyResultView,
  type TestingType,
  type ToolClass,
  type ToolRunView,
} from "@trappetarn/controls";
import { substituteHost } from "./config";
import { SharedResult } from "./shared-result";
import { indexDirectory, matchOwner } from "./directory";
import {
  actionLevelSettings,
  connectorsFor,
  currentDirectories,
  currentPolicySettings,
  usageSummaries,
  eventsFor,
  evidenceHistory,
  exceptionsFor,
  lastConfigCheck,
  latestEvidence,
  listAgents,
  overridesFrom,
  scheduledTasksFor,
  testingFrom,
  testingSettings,
  toolRuns,
  usedTools,
  decisionsFor,
  retiredAgents,
  decommissionedBy,
  aiActHistory,
  latestAiActClassifications,
  type AiActClassificationRow,
} from "./repository";

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

function controlOrder(id: ControlId): number {
  const i = POLICIES.findIndex((p) => p.id === id);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
}

type Settings = Partial<Record<ControlId, PolicySetting>>;
type Testing = Partial<Record<TestingType, boolean>>;

/**
 * F28, ADR 0010: whether a policy is switched on under the settings in force. A policy whose testing
 * type is switched off on the Testing tab is off too.
 */
export function isPolicyOn(settings: Settings, id: ControlId, testing: Testing = {}): boolean {
  if (testing[TESTING_TYPE_OF[id]] === false) return false;
  return settings[id]?.enabled ?? enabledByDefault(id);
}

/**
 * Every open dashboard tab polls the inventory every 2 s. For company-wide lists the usage summaries
 * (read from the summary tables, ADR 0030) are reused for 10 s, keyed by the exact set of agents, so a
 * newly connected agent still shows at once. One agent's page is never cached: it stays live.
 *
 * Requests that arrive while the summaries are being worked out share that one run (SharedResult).
 */
const usageCache = new SharedResult<Awaited<ReturnType<typeof usageSummaries>>>(10_000);

export function cachedUsageSummaries(ids: string[]) {
  if (ids.length <= 50) return usageSummaries(ids);
  return usageCache.get(ids, () => usageSummaries(ids));
}

/**
 * `current` holds the latest result of every policy that is switched on: the ones that count
 * towards status. `all` also holds switched-off policies' last rows, which the agent page shows as Off.
 */
async function listItems(agents: Agent[]): Promise<{
  items: Map<string, { item: AgentListItem; current: EvidenceRecord[]; all: EvidenceRecord[] }>;
  directories: DirectoryImportView[];
}> {
  const ids = agents.map((a) => a.id);
  const owners = agents.flatMap((a) => (a.owner_name ? [a.owner_name] : []));
  const sources = [...new Set(agents.map((a) => directorySourceOf(a)))];
  const [connectors, usage, evidence, settings, testingRows, directories, classifications] =
    await Promise.all([
      connectorsFor(ids),
      cachedUsageSummaries(ids),
      latestEvidence(ids),
      currentPolicySettings(),
      testingSettings(),
      currentDirectories(sources, owners),
      latestAiActClassifications(ids),
    ]);
  const indexes = {
    upload: directories.upload ? indexDirectory(directories.upload.people) : null,
    fixture: directories.fixture ? indexDirectory(directories.fixture.people) : null,
  };
  const testing = testingFrom(testingRows);
  const connectorsBy = groupBy(connectors, (c) => c.agent_id);
  const evidenceBy = groupBy(evidence, (e) => e.agent_id);
  const now = new Date().toISOString();
  const monthAgo = Date.now() - 30 * 86_400_000;

  const out = new Map<
    string,
    { item: AgentListItem; current: EvidenceRecord[]; all: EvidenceRecord[] }
  >();
  for (const agent of agents) {
    const agentConnectors = connectorsBy.get(agent.id) ?? [];
    const agentUsage = usage.get(agent.id) ?? { tools: [], connectors: [], sessions: [] };
    const usedConnectors = new Set(agentUsage.connectors);
    const all = (evidenceBy.get(agent.id) ?? []).sort(
      (a, b) => controlOrder(a.control_id) - controlOrder(b.control_id),
    );
    const current = all.filter((e) => isPolicyOn(settings, e.control_id, testing));
    const aiAct = suggestAiActLevel({
      purpose: agent.purpose,
      business_process: agent.business_process,
      connectors: agentConnectors,
    });
    out.set(agent.id, {
      current,
      all,
      item: {
        id: agent.id,
        name: agent.name,
        owner_name: agent.owner_name,
        team_label: agent.team_label,
        purpose: agent.purpose,
        platform: agent.platform,
        source: agent.source,
        status: deriveStatus(agent, current),
        risk_tier: riskTier(agentConnectors, agentUsage.tools),
        ...aiActFields(aiAct, confirmedOf(classifications.get(agent.id))),
        connectors_configured: agentConnectors.length,
        connector_names: agentConnectors.map((c) => c.server),
        permission_types: permissionTypes(agentConnectors),
        connectors_used: agentConnectors.filter((c) => usedConnectors.has(c.server)).length,
        connectors_unused: unusedConnectorsFromSessions({
          agent,
          connectors: agentConnectors,
          sessions: agentUsage.sessions,
          settings,
          testing,
          now,
        }),
        ...policyCounts(current),
        last_seen_at: agent.last_seen_at,
        sessions_30d: sessionsSince(agentUsage.sessions, monthAgo),
        discovered: agent.discovered,
        owner_directory: matchOwner(agent.owner_name, indexes[directorySourceOf(agent)]),
      },
    });
  }
  return { items: out, directories: Object.values(directories).map((d) => d.import) };
}

/** A stored classification as the read API shows it. */
function confirmedOf(row: AiActClassificationRow | undefined): AiActConfirmation | null {
  if (!row) return null;
  const { agent_id: _agent, ...rest } = row;
  void _agent;
  return rest;
}

/** Sessions that started at or after `since` (ms). */
function sessionsSince(sessions: { start: string | null }[], since: number): number {
  return sessions.filter((s) => s.start !== null && Date.parse(s.start) >= since).length;
}

/**
 * ADR 0020: sample agents are matched only against the sample directory, and every other agent only
 * against your uploaded one, so made-up people never appear next to real agents.
 */
export function directorySourceOf(agent: Pick<Agent, "source">): "upload" | "fixture" {
  return agent.source === "fixture" ? "fixture" : "upload";
}

/** GET /v1/agents. Sorted by risk tier, then by number of failing controls (F3). */
export async function agentList(includeFixtures: boolean): Promise<AgentListResponse> {
  const agents = await listAgents(includeFixtures);
  const listed = await listItems(agents);
  const items = [...listed.items.values()].map((v) => v.item);
  items.sort(
    (a, b) =>
      (a.risk_tier === b.risk_tier ? 0 : a.risk_tier === "high" ? -1 : 1) ||
      b.failing_controls.length - a.failing_controls.length ||
      a.name.localeCompare(b.name),
  );

  const failCounts = new Map<ControlId, number>();
  for (const item of items) {
    for (const c of item.failing_controls) failCounts.set(c, (failCounts.get(c) ?? 0) + 1);
  }
  let mostCommon: ControlId | null = null;
  for (const [control, count] of failCounts) {
    if (mostCommon === null || count > (failCounts.get(mostCommon) ?? 0)) mostCommon = control;
  }
  const byPlatform: InventorySummary["agents_by_platform"] = {};
  for (const item of items) byPlatform[item.platform] = (byPlatform[item.platform] ?? 0) + 1;

  return {
    summary: {
      agents_total: items.length,
      agents_with_failing_policies: items.filter((i) => i.failing_controls.length > 0).length,
      most_common_failing_control: mostCommon,
      agents_by_platform: byPlatform,
    },
    agents: items,
    retired: (await retiredAgents(includeFixtures)).map((a) => ({
      id: a.id,
      name: a.name,
      owner_name: a.owner_name,
      team_label: a.team_label,
      platform: a.platform,
      source: a.source,
      decommissioned_at: a.decommissioned_at!,
    })),
    directories: listed.directories,
  };
}

function policyView(e: EvidenceRecord, enabled: boolean): PolicyResultView {
  const definition = POLICIES.find((p) => p.id === e.control_id);
  return {
    control_id: e.control_id,
    title: policyTitle(e.control_id),
    status: e.status,
    reason: substituteHost(e.reason),
    fix_prompt: e.fix_prompt === null ? null : substituteHost(e.fix_prompt),
    supports: (definition?.supports ?? []).map((s) => ({ framework: s.framework, ref: s.ref })),
    evaluated_at: e.evaluated_at,
    enabled,
  };
}

/**
 * ADR 0011: what the agent can do and did, by action, with its level and how often it ran without a
 * human. Registered connector tools come first (in registration order), then other tools it used,
 * then programs it ran through Bash.
 */
function actionViews(
  connectors: { server: string; tools: string[] }[],
  runs: {
    tool_name: string | null;
    programs: string[];
    approval: string | null;
    type: string;
    tool_class: ToolClass | null;
  }[],
  overrides: Record<string, ActionLevel>,
): ActionView[] {
  const byName = new Map<string, ActionView>();
  const add = (name: string, configured: boolean, level: ActionLevel, setBy: boolean) => {
    let v = byName.get(name);
    if (!v) {
      v = {
        name,
        connector: classifyTool(name.startsWith("Bash:") ? "Bash" : name).connector,
        level,
        level_set_by: setBy ? "governance" : "default",
        configured,
        runs: 0,
        autonomous_runs: 0,
        human_runs: 0,
      };
      byName.set(name, v);
    }
    return v;
  };
  for (const c of connectors) {
    for (const t of c.tools) {
      const name = `mcp__${c.server}__${t}`;
      const r = resolveActionLevel(name, [], overrides);
      add(name, true, r.level, r.pattern !== null);
    }
  }
  for (const e of runs) {
    if (e.type !== "tool_run" || !e.tool_name) continue;
    const names =
      e.tool_name === "Bash" && e.programs.length > 0
        ? e.programs.map((p) => bashPattern(p))
        : [e.tool_name];
    for (const name of names) {
      const r = name.startsWith("Bash:")
        ? resolveActionLevel("Bash", [name.slice(5)], overrides)
        : resolveActionLevel(name, [], overrides, e.tool_class);
      const v = add(name, false, r.level, r.pattern !== null);
      v.runs += 1;
      if (e.approval === "human") v.human_runs += 1;
      else v.autonomous_runs += 1;
    }
  }
  return [...byName.values()];
}

/** GET /v1/agents/{id} */
export async function agentDetail(agent: Agent): Promise<AgentDetail> {
  const [items, connectors, used, tasks, events, levels, configChecks] = await Promise.all([
    listItems([agent]),
    connectorsFor([agent.id]),
    usedTools([agent.id]),
    scheduledTasksFor(agent.id),
    eventsFor(agent.id),
    actionLevelSettings(),
    lastConfigCheck([agent.id]),
  ]);
  const [decisions, retiredBy, classifications] = await Promise.all([
    decisionsFor(agent.id),
    agent.decommissioned_at ? decommissionedBy(agent.id) : null,
    aiActHistory(agent.id),
  ]);
  const { item, current, all } = items.items.get(agent.id)!;
  const on = new Set(current.map((e) => e.control_id));
  const usedConnectors = new Set(used.map((u) => u.connector));
  return {
    ...item,
    directory_loaded: items.directories.length > 0,
    purpose: agent.purpose,
    business_process: agent.business_process,
    actions: actionViews(connectors, events, overridesFrom(levels)),
    config_checked_at: configChecks.get(agent.id) ?? null,
    folder_name: agent.folder_name,
    registered_at: agent.registered_at,
    approved_at: agent.approved_at,
    approved_by: agent.approved_by,
    flagged: agent.flagged,
    connectors: connectors.map((c) => ({
      server: c.server,
      tools: c.tools,
      used: usedConnectors.has(c.server),
    })),
    allowed_tools: agent.allowed_tools,
    scheduled_tasks: tasks.map((t) => ({ name: t.name, schedule: t.schedule_text })),
    policies: all.map((e) => policyView(e, on.has(e.control_id))),
    decommissioned_at: agent.decommissioned_at,
    decommissioned_by: retiredBy,
    decisions: decisions as AgentDetail["decisions"],
    ai_act_history: classifications.flatMap((c) => confirmedOf(c) ?? []),
  };
}

/** GET /v1/agents/{id}/runs, newest first. */
export async function agentRuns(agentId: string, limit: number): Promise<ToolRunView[]> {
  const [runs, exceptions, levels] = await Promise.all([
    toolRuns(agentId, limit),
    exceptionsFor([agentId]),
    actionLevelSettings(),
  ]);
  const overrides = overridesFrom(levels);
  return runs.map((r) => ({
    id: r.id,
    session_id: r.session_id,
    tool_name: r.tool_name ?? "",
    connector: r.connector,
    tool_class: r.tool_class ?? "internal",
    approval: r.approval ?? "autonomous",
    programs: r.programs,
    level: resolveActionLevel(r.tool_name ?? "", r.programs, overrides, r.tool_class).level,
    // An exception covers runs from the moment it was granted.
    covered_by_exception: exceptions.some(
      (x) => x.tool_name === r.tool_name && x.granted_at <= r.occurred_at,
    ),
    reported_by: r.reported_by,
    occurred_at: r.occurred_at,
  }));
}

/** GET /v1/agents/{id}/evidence, newest first. */
export async function agentEvidence(agentId: string): Promise<EvidenceView[]> {
  return (await evidenceHistory(agentId)).map((e) => ({
    id: e.id,
    control_id: e.control_id,
    status: e.status,
    reason: substituteHost(e.reason),
    sources: e.sources,
    evaluated_at: e.evaluated_at,
  }));
}
