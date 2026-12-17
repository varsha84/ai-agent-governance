/**
 * Engine API: the functions the API (workstream B) and dashboard (C) call.
 * Rules: context/domain/controls.md, context/engineering/ingestion.md, context/engineering/architecture.md.
 * Implementation lives in classify.ts, approval.ts, policies.ts, frameworks.ts and summary.ts.
 */
import { policyTitle } from "./policies";
import type {
  Agent,
  AgentStatus,
  ControlId,
  EvidenceRecord,
  PolicyResult,
  ScreeningResult,
} from "./types";

/** Tool classification (ingestion.md, "Tool classification") and risk tier. */
export {
  bashPattern,
  classifyTool,
  defaultActionLevel,
  isValidActionPattern,
  parseActionName,
  permissionOf,
  permissionTypes,
  PERMISSION_TYPES,
  resolveActionLevel,
  riskTier,
  type PermissionType,
} from "./classify";

/** Claude Code approval matching (ingestion.md, "Inferring human approval"). */
export { deriveApproval } from "./approval";

/** POLICIES (display order), evaluate() (runs every policy that is switched on; pure), policyTitle(). */
export {
  POLICIES,
  TESTING_TYPE_OF,
  enabledByDefault,
  evaluate,
  policyTitle,
  sessionUsageFromEvents,
  unusedConnectors,
  unusedConnectorsFromSessions,
  type ConnectorUsageInput,
  type SessionUsage,
  type SessionUsageInput,
} from "./policies";

/** Framework requirements for the compliance view (F29), including uncovered ones. */
export { FRAMEWORK_IDS, FRAMEWORK_REQUIREMENTS, findingRefs, refApplies } from "./frameworks";

/** The organisation profile Runa sets, and which frameworks it makes required. */
export * from "./organisation";

/** The AI Act level Runa suggests for an agent from its purpose and tools. */
export * from "./ai-act-level";

/** The SessionStart feedback text (F23): fixed templates, at most 1,500 characters, "" when nothing is open. */
export { sessionStartSummary } from "./summary";

/** Adds titles for the connect response (F22). */
export function toScreeningResults(results: PolicyResult[]): ScreeningResult[] {
  return results.map((r) => ({
    control_id: r.control_id,
    title: policyTitle(r.control_id),
    status: r.status,
    reason: r.reason,
    fix_prompt: r.fix_prompt,
  }));
}

/** Evidence write rule (architecture.md): append when status or reason changed, or on re-check. */
export function shouldWriteEvidence(
  previous: Pick<EvidenceRecord, "status" | "reason"> | undefined,
  next: PolicyResult,
  isRecheck: boolean,
): boolean {
  return (
    isRecheck || !previous || previous.status !== next.status || previous.reason !== next.reason
  );
}

/**
 * F26 status. `results` are the results of the policies that are switched on.
 * Before approval: any fail → needs_fixes; else any no_data, or no results at all → waiting_for_data;
 * else ready. After approval, anything short of all pass / not applicable shows issues open (ADR 0006).
 */
export function deriveStatus(
  agent: Pick<Agent, "approved_at" | "flagged"> & {
    decommissioned_at?: string | null;
    discovered?: boolean;
  },
  results: Pick<PolicyResult, "status">[],
): AgentStatus {
  if (agent.decommissioned_at) return "retired";
  if (agent.flagged) return "flagged";
  // ADR 0016: a folder nobody registered can't be Ready or waiting: registering it is the fix.
  if (agent.discovered) return "needs_fixes";
  const ok = results.every((r) => r.status === "pass" || r.status === "not_applicable");
  // ADR 0021: "issues open" means a policy fails. A policy still waiting for data is not an issue.
  if (agent.approved_at)
    return results.some((r) => r.status === "fail") ? "approved_with_issues" : "approved";
  if (results.some((r) => r.status === "fail")) return "needs_fixes";
  if (results.length === 0 || !ok) return "waiting_for_data";
  return "ready";
}

/**
 * The inventory's policy counts, from the results of the policies that are switched on.
 * Not-applicable policies are left out of the total: "2/2" means both policies that apply pass.
 * `waiting` counts policies with no data yet (e.g. no session has run).
 */
export function policyCounts(results: Pick<PolicyResult, "control_id" | "status">[]): {
  policies_passing: number;
  policies_total: number;
  policies_waiting: number;
  failing_controls: ControlId[];
} {
  return {
    policies_passing: results.filter((r) => r.status === "pass").length,
    policies_total: results.filter((r) => r.status !== "not_applicable").length,
    policies_waiting: results.filter((r) => r.status === "no_data").length,
    failing_controls: results.filter((r) => r.status === "fail").map((r) => r.control_id),
  };
}
