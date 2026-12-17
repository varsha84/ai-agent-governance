/**
 * The management report: one printable page for leadership. It answers "how exposed are we, who is
 * accountable, are we compliant, and is it getting fixed?" from the same read model as the dashboard
 * and the evidence report, so the three always agree. Every number is a count of real rows.
 */
import {
  AI_ACT_LEVELS,
  FRAMEWORK_IDS,
  POLICIES,
  type AgentListItem,
  type AiActLevel,
  type ControlId,
  type FindingKind,
  type FindingSeverity,
  type FindingView,
  type FrameworkId,
  type OwnerRequestView,
} from "@trappetarn/controls";
import { findingList } from "./findings";
import { VERDICT, countBy, verdictOf, type Verdict } from "./lifecycle";
import { agentList } from "./read-model";
import { buildReport, type RequirementCoverage } from "./report";
import { requestsFor } from "./requests";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The window for "fixed recently". */
export const RECENT_DAYS = 30;

const SEVERITY_ORDER: FindingSeverity[] = ["critical", "high", "medium", "low"];

export interface FrameworkReadiness {
  framework: FrameworkId;
  /** Agents with no failing policy that gives evidence for this framework. */
  agents_clean: number;
  agents_total: number;
  requirements_total: number;
  /** Every in-scope agent passes (or the policy does not apply), and at least one passes. */
  requirements_met: number;
  /** At least one agent fails a linked policy. */
  requirements_failing: number;
  /** No policy covers the requirement, its policies are off, or there is no data yet. */
  requirements_open: number;
}

export interface TopIssue {
  kind: FindingKind;
  title: string;
  /** The worst severity this issue has on any agent. */
  severity: FindingSeverity;
  agents: number;
}

export interface ManagementReport {
  generated_at: string;
  includes_sample_data: boolean;
  agents_total: number;
  platforms: number;
  /** Found by the Runa plugin, not registered yet (shadow agents). */
  discovered: number;
  can_write: number;
  read_only: number;
  ai_act: { level: AiActLevel; agents: number; confirmed: number }[];
  /** Runa's suggestion changed since a person confirmed the level. */
  ai_act_review: number;
  no_owner: number;
  owner_left: number;
  findings: Record<FindingSeverity, number>;
  agents_with_critical_or_high: number;
  top_issues: TopIssue[];
  /** The agents with the most critical and high findings. */
  top_agents: {
    id: string;
    name: string;
    owner_name: string | null;
    critical: number;
    high: number;
  }[];
  /** Null until requests can be stored (migration not run). */
  requests: {
    open: number;
    /** Open for longer than RECENT_DAYS / 4 (a week). */
    open_over_week: number;
    resolved_recent: number;
    /** Findings nobody has asked the owner about yet. */
    not_asked: number;
  } | null;
  lifecycle: { key: Verdict; label: string; n: number }[];
  frameworks: FrameworkReadiness[];
}

/** Pure: the report from loaded rows. `now` is a timestamp in ms. */
export function summarize(input: {
  agents: AgentListItem[];
  findings: FindingView[];
  findingSummary: Record<FindingSeverity, number>;
  requests: { requests: OwnerRequestView[]; not_asked: number } | null;
  coverage: RequirementCoverage[];
  now: number;
}): ManagementReport {
  const { agents, findings, coverage, now } = input;
  const requests = input.requests?.requests ?? null;

  const byKind = new Map<FindingKind, TopIssue>();
  for (const f of findings) {
    const cur = byKind.get(f.kind);
    if (!cur) {
      byKind.set(f.kind, { kind: f.kind, title: f.title, severity: f.severity, agents: 1 });
      continue;
    }
    cur.agents++;
    if (SEVERITY_ORDER.indexOf(f.severity) < SEVERITY_ORDER.indexOf(cur.severity))
      cur.severity = f.severity;
  }
  const top_issues = [...byKind.values()]
    .sort(
      (a, b) =>
        SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
        b.agents - a.agents ||
        a.title.localeCompare(b.title),
    )
    .slice(0, 5);

  const perAgent = new Map<string, { critical: number; high: number }>();
  for (const f of findings) {
    if (f.severity !== "critical" && f.severity !== "high") continue;
    const c = perAgent.get(f.agent.id) ?? { critical: 0, high: 0 };
    c[f.severity]++;
    perAgent.set(f.agent.id, c);
  }
  const names = new Map(agents.map((a) => [a.id, a]));
  const top_agents = [...perAgent.entries()]
    .map(([id, c]) => ({
      id,
      name: names.get(id)?.name ?? "Unknown agent",
      owner_name: names.get(id)?.owner_name ?? null,
      ...c,
    }))
    .sort((a, b) => b.critical - a.critical || b.high - a.high || a.name.localeCompare(b.name))
    .slice(0, 5);

  const recentFrom = now - RECENT_DAYS * DAY_MS;
  const weekAgo = now - 7 * DAY_MS;

  const frameworks = FRAMEWORK_IDS.filter((f) => f !== "owasp_llm").map(
    (framework): FrameworkReadiness => {
      const controls = new Set<ControlId>(
        POLICIES.filter((p) => p.supports.some((s) => s.framework === framework)).map((p) => p.id),
      );
      const reqs = coverage.filter((r) => r.framework === framework);
      const met = reqs.filter(
        (r) => r.linked_controls.length > 0 && r.failing === 0 && r.other === 0 && r.passing > 0,
      ).length;
      const failing = reqs.filter((r) => r.failing > 0).length;
      return {
        framework,
        agents_total: agents.length,
        agents_clean: agents.filter((a) => !a.failing_controls.some((c) => controls.has(c))).length,
        requirements_total: reqs.length,
        requirements_met: met,
        requirements_failing: failing,
        requirements_open: reqs.length - met - failing,
      };
    },
  );

  return {
    generated_at: new Date(now).toISOString(),
    includes_sample_data: agents.some((a) => a.source === "fixture"),
    agents_total: agents.length,
    platforms: new Set(agents.map((a) => a.platform)).size,
    discovered: agents.filter((a) => a.discovered).length,
    can_write: agents.filter((a) => a.risk_tier === "high").length,
    read_only: agents.filter((a) => a.risk_tier !== "high").length,
    ai_act: AI_ACT_LEVELS.map((level) => ({
      level,
      agents: agents.filter((a) => a.ai_act_level === level).length,
      confirmed: agents.filter((a) => a.ai_act_level === level && a.ai_act_confirmed).length,
    })),
    ai_act_review: agents.filter((a) => a.ai_act_review).length,
    no_owner: agents.filter((a) => !a.owner_name).length,
    owner_left: agents.filter(
      (a) => a.owner_name && a.owner_directory?.employment_status === "left",
    ).length,
    findings: input.findingSummary,
    agents_with_critical_or_high: perAgent.size,
    top_issues,
    top_agents,
    requests:
      requests === null
        ? null
        : {
            open: requests.filter((r) => r.status === "open").length,
            open_over_week: requests.filter(
              (r) => r.status === "open" && Date.parse(r.requested_at) < weekAgo,
            ).length,
            resolved_recent: requests.filter(
              (r) =>
                r.status === "resolved" &&
                r.closed_at !== null &&
                Date.parse(r.closed_at) >= recentFrom,
            ).length,
            not_asked: input.requests!.not_asked,
          },
    lifecycle: countBy(VERDICT, agents, (a) => verdictOf(a, now).verdict).map((b) => ({
      key: b.key,
      label: b.label,
      n: b.n,
    })),
    frameworks,
  };
}

/** Loads the inventory once and shares it with findings, requests and coverage. */
export async function buildManagementReport(includeFixtures: boolean): Promise<ManagementReport> {
  const list = await agentList(includeFixtures);
  const [findings, evidence] = await Promise.all([
    findingList(includeFixtures, list),
    buildReport({ includeFixtures, list, details: false }),
  ]);
  const requests = await requestsFor(list, findings);
  return summarize({
    agents: list.agents,
    findings: findings.findings,
    findingSummary: findings.summary,
    requests,
    coverage: evidence?.coverage ?? [],
    now: Date.now(),
  });
}
