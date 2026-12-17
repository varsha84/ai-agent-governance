/**
 * The Security issues tab: everything that needs action from the InfoSec team, ranked by severity
 * (ADR 0008). Built only from results the policies already produce, plus two agent states
 * (flagged, idle), so every row points at something real.
 */
import type { AgentListItem, FindingKind, FindingSeverity, FindingView } from "./read-api";
import type { ControlId } from "./types";

/** An agent with no session for this long, but with access still granted, is a clean-up candidate. */
export const IDLE_AFTER_DAYS = 30;

export const SEVERITY_ORDER: FindingSeverity[] = ["critical", "high", "medium", "low"];

const META: Record<FindingKind, { title: string; action: string }> = {
  "OVS-1": {
    title: "High-risk actions ran without human approval",
    action: "Make the agent ask before every high-risk action, or grant a documented exception.",
  },
  "OVS-2": {
    title: "High-risk action can run without asking",
    action: "Remove the tool from the agent's pre-allowed list.",
  },
  "INV-1": {
    title: "No accountable owner",
    action: "Name an owner, or retire the agent.",
  },
  "ACC-3": {
    title: "Access it never uses",
    action: "Remove the access it never uses.",
  },
  "CFG-1": {
    title: "Setup changed since it was screened",
    action: "Find out who changed it, then re-register the agent so its new setup is screened.",
  },
  "INS-1": {
    title: "Instructions missing guardrails",
    action: "Add the missing guardrails to the agent's instructions.",
  },
  flagged: {
    title: "Flagged by the governance team",
    action: "Review the agent and decide: fix, keep flagged or retire.",
  },
  idle: {
    title: `Idle for ${IDLE_AFTER_DAYS}+ days, access still granted`,
    action: "Confirm with the owner, then retire the agent or remove its access.",
  },
};

/**
 * Severity rules. OVS-1 is the only finding about something that already happened, so it is
 * critical when the agent has high-risk access. Exposure, missing accountability and an unscreened
 * change to the setup (CFG-1) are high;
 * excess permissions medium; dormant access low.
 */
export function findingSeverity(
  kind: FindingKind,
  riskTier: AgentListItem["risk_tier"],
): FindingSeverity {
  switch (kind) {
    case "OVS-1":
      return riskTier === "high" ? "critical" : "high";
    case "OVS-2":
    case "INV-1":
    case "CFG-1":
    case "flagged":
      return "high";
    case "ACC-3":
    case "INS-1":
      return "medium";
    case "idle":
      return "low";
  }
}

/**
 * How critical an owner request is (Open employee tasks): the severity its finding has on Compliance
 * Check. A retire request is about an idle agent; a fix request with no policy named is medium.
 */
export function requestSeverity(
  kind: "fix" | "retire",
  controlId: ControlId | null,
  riskTier: AgentListItem["risk_tier"],
): FindingSeverity {
  if (kind === "retire") return findingSeverity("idle", riskTier);
  return controlId ? findingSeverity(controlId, riskTier) : "medium";
}

/** The current failing result of a policy that is on, as stored in the evidence log. */
export interface FailingResult {
  agent_id: string;
  control_id: ControlId;
  reason: string;
  fix_prompt: string | null;
  evaluated_at: string;
}

/**
 * Builds the ranked list. `agents` are inventory rows (their `failing_controls` already leave out
 * policies that are off); `failing` supplies each failure's reason and fix prompt.
 */
export function buildFindings(
  agents: AgentListItem[],
  failing: FailingResult[],
  now: number,
): FindingView[] {
  const byKey = new Map(failing.map((f) => [`${f.agent_id}:${f.control_id}`, f]));
  const out: FindingView[] = [];
  for (const a of agents) {
    const agent = {
      id: a.id,
      name: a.name,
      owner_name: a.owner_name,
      team_label: a.team_label,
      platform: a.platform,
      source: a.source,
      risk_tier: a.risk_tier,
      ai_act_level: a.ai_act_level,
      ai_act_confirmed: a.ai_act_confirmed,
    };
    const add = (
      kind: FindingKind,
      reason: string,
      fix_prompt: string | null,
      detected_at: string | null,
    ) =>
      out.push({
        id: `${a.id}:${kind}`,
        kind,
        severity: findingSeverity(kind, a.risk_tier),
        title: META[kind].title,
        reason,
        action: META[kind].action,
        fix_prompt,
        detected_at,
        agent,
        request: null,
      });

    for (const control of a.failing_controls) {
      const result = byKey.get(`${a.id}:${control}`);
      add(
        control,
        result?.reason ?? "This policy fails.",
        result?.fix_prompt ?? null,
        result?.evaluated_at ?? null,
      );
    }
    if (a.status === "flagged") {
      add("flagged", "The governance team pulled this agent back for review.", null, null);
    }
    const idleDays = a.last_seen_at
      ? (now - new Date(a.last_seen_at).getTime()) / 86_400_000
      : null;
    if (idleDays !== null && idleDays >= IDLE_AFTER_DAYS && a.connectors_configured > 0) {
      add(
        "idle",
        `No session for ${Math.floor(idleDays)} days, and ${a.connectors_configured} connector${
          a.connectors_configured === 1 ? " is" : "s are"
        } still configured.`,
        null,
        a.last_seen_at,
      );
    }
  }
  const riskRank = (f: FindingView) => (f.agent.risk_tier === "high" ? 0 : 1);
  return out.sort(
    (x, y) =>
      SEVERITY_ORDER.indexOf(x.severity) - SEVERITY_ORDER.indexOf(y.severity) ||
      riskRank(x) - riskRank(y) ||
      x.agent.name.localeCompare(y.agent.name) ||
      x.kind.localeCompare(y.kind),
  );
}

export function summarizeFindings(findings: FindingView[]): Record<FindingSeverity, number> {
  const counts: Record<FindingSeverity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) counts[f.severity]++;
  return counts;
}
