/**
 * The evidence report (F10): everything an auditor needs on one printable page. Built on the server
 * from the same read model as the dashboard, so the report and the screens always agree.
 */
import {
  FRAMEWORK_REQUIREMENTS,
  POLICIES,
  type AgentDetail,
  type AgentListItem,
  type AgentListResponse,
  type ControlId,
  type EvidenceView,
  type FrameworkId,
  type FrameworkRequirement,
} from "@trappetarn/controls";
import { agentDetail, agentEvidence, agentList, isPolicyOn } from "./read-model";
import {
  currentPolicySettings,
  exceptionsFor,
  getAgent,
  latestEvidence,
  testingFrom,
  testingSettings,
} from "./repository";

export interface ReportPolicy {
  id: ControlId;
  title: string;
  description: string;
  supports: { framework: string; ref: string }[];
  /** False when the policy is switched off (F28): no agent has a result for it. */
  enabled: boolean;
}

export interface RequirementCoverage extends FrameworkRequirement {
  /** Agents in scope: any linked control fails / all pass or n/a (one pass at least) / otherwise no data. */
  passing: number;
  failing: number;
  other: number;
}

export interface ReportAgent {
  detail: AgentDetail;
  /** Oldest first: the order an auditor reads a history in. */
  evidence: EvidenceView[];
  exceptions: { tool_name: string; reason: string; granted_by: string; granted_at: string }[];
}

export interface Report {
  generated_at: string;
  /** Set when the report is one framework's evidence pack (ADR 0029): only its policies, requirements and evidence. */
  framework: FrameworkId | null;
  /** Set when the report covers one agent. */
  scope_agent_id: string | null;
  includes_sample_data: boolean;
  policies: ReportPolicy[];
  coverage: RequirementCoverage[];
  /** Every agent in scope, one row each (section 1 and the coverage counts). */
  inventory: AgentListItem[];
  /** Agents with their full evidence history (section 3). */
  agents: ReportAgent[];
  /** Agents in the inventory without a section 3 entry (large companies; see DETAIL_LIMIT). */
  omitted_details: number;
}

/**
 * Above this many agents, the company-wide report keeps one inventory row per agent but writes the
 * full evidence history only for real (non-sample) agents, up to this many. Each agent's own report
 * still has its complete history. A 1,300-agent report was 98 MB and took 16 s otherwise.
 */
export const DETAIL_LIMIT = 50;

/** Builds the report for one agent, or for every agent (optionally without sample data). */
export async function buildReport(options: {
  agentId?: string | null;
  includeFixtures?: boolean;
  framework?: FrameworkId | null;
  /** The inventory, when the caller has already loaded it (it is the expensive part). */
  list?: AgentListResponse;
  /** False: inventory and coverage only, no per-agent evidence histories (management report). */
  details?: boolean;
}): Promise<Report | null> {
  const framework = options.framework ?? null;
  // A framework pack keeps only the policies that give evidence for it, and only its references.
  const counts = (supports: { framework: string }[]) =>
    framework === null || supports.some((s) => s.framework === framework);
  const linked = new Set<ControlId>(POLICIES.filter((p) => counts(p.supports)).map((p) => p.id));
  const onlyFramework = <T extends { framework: string }>(refs: T[]) =>
    framework === null ? refs : refs.filter((r) => r.framework === framework);
  let inventory: AgentListItem[];
  let detailIds: string[];
  if (options.agentId) {
    const agent = await getAgent(options.agentId);
    if (!agent) return null;
    detailIds = [agent.id];
    inventory = [];
  } else {
    // Retired agents stay in the report: their evidence is kept for the auditor (ADR 0021).
    const list = options.list ?? (await agentList(options.includeFixtures ?? true));
    inventory = list.agents;
    const all = [...list.agents.map((a) => a.id), ...list.retired.map((a) => a.id)];
    const realIds = new Set([
      ...list.agents.filter((a) => a.source !== "fixture").map((a) => a.id),
      ...list.retired.filter((a) => a.source !== "fixture").map((a) => a.id),
    ]);
    detailIds =
      options.details === false
        ? []
        : all.length <= DETAIL_LIMIT
          ? all
          : [
              ...new Set([
                ...all.filter((id) => realIds.has(id)).slice(0, DETAIL_LIMIT),
                // Retired agents have no list row: their section is their only record in the report.
                ...list.retired.map((a) => a.id),
              ]),
            ];
  }

  const agents = await Promise.all(
    detailIds.map(async (id): Promise<ReportAgent> => {
      const agent = (await getAgent(id))!;
      const [detail, evidence, exceptions] = await Promise.all([
        agentDetail(agent),
        agentEvidence(id),
        exceptionsFor([id]),
      ]);
      return {
        detail: {
          ...detail,
          policies: detail.policies
            .filter((p) => linked.has(p.control_id))
            .map((p) => ({ ...p, supports: onlyFramework(p.supports) })),
        },
        evidence: [...evidence].reverse().filter((e) => linked.has(e.control_id)),
        exceptions: exceptions.map((x) => ({
          tool_name: x.tool_name,
          reason: x.reason,
          granted_by: x.granted_by,
          granted_at: x.granted_at,
        })),
      };
    }),
  );
  // One agent: its own row. Retired agents have no list row, so their detail row stands in.
  const listed = new Set(inventory.map((a) => a.id));
  inventory = [...inventory, ...agents.map((a) => a.detail).filter((d) => !listed.has(d.id))];

  const [settings, testing, latest] = await Promise.all([
    currentPolicySettings(),
    testingSettings(),
    latestEvidence(inventory.map((a) => a.id)),
  ]);
  const testingOn = testingFrom(testing);
  // Each agent's current result per policy that is on: the same rows the dashboard counts.
  const resultsBy = new Map<string, { control_id: ControlId; status: string }[]>();
  for (const e of latest) {
    if (!isPolicyOn(settings, e.control_id, testingOn)) continue;
    const list = resultsBy.get(e.agent_id) ?? [];
    list.push(e);
    resultsBy.set(e.agent_id, list);
  }
  const coverage = onlyFramework(FRAMEWORK_REQUIREMENTS).map((req): RequirementCoverage => {
    let passing = 0;
    let failing = 0;
    let other = 0;
    if (req.linked_controls.length > 0) {
      for (const item of inventory) {
        const results = (resultsBy.get(item.id) ?? []).filter((p) =>
          req.linked_controls.includes(p.control_id),
        );
        if (results.some((p) => p.status === "fail")) failing++;
        // Not applicable never blocks a pass (e.g. no external write ever ran), but one pass is needed.
        else if (
          results.some((p) => p.status === "pass") &&
          results.every((p) => p.status === "pass" || p.status === "not_applicable")
        )
          passing++;
        else other++;
      }
    }
    return { ...req, passing, failing, other };
  });

  return {
    generated_at: new Date().toISOString(),
    framework,
    scope_agent_id: options.agentId ?? null,
    includes_sample_data: inventory.some((a) => a.source === "fixture"),
    policies: POLICIES.filter((p) => linked.has(p.id)).map((p) => ({
      id: p.id,
      title: p.title,
      description: p.description,
      supports: onlyFramework(p.supports).map((s) => ({ framework: s.framework, ref: s.ref })),
      enabled: isPolicyOn(settings, p.id, testingOn),
    })),
    coverage,
    inventory,
    agents,
    omitted_details: inventory.length - agents.length,
  };
}
