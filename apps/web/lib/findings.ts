/**
 * The Security issues tab (ADR 0008): every finding the InfoSec team should act on. The ranking
 * rules live in packages/controls (buildFindings); this module loads the rows they need.
 */
import {
  buildFindings,
  summarizeFindings,
  type AgentListResponse,
  type FailingResult,
  type FindingListResponse,
} from "@trappetarn/controls";
import { substituteHost } from "./config";
import { agentList } from "./read-model";
import { latestEvidence } from "./repository";

export async function findingList(
  includeFixtures: boolean,
  /** The inventory, when the caller has already loaded it (it is the expensive part). */
  list?: AgentListResponse,
): Promise<FindingListResponse> {
  const { agents } = list ?? (await agentList(includeFixtures));
  // Only failures of policies that are on: those are the ones in each agent's failing_controls.
  const failingIds = agents.filter((a) => a.failing_controls.length > 0).map((a) => a.id);
  const failing: FailingResult[] = (await latestEvidence(failingIds))
    .filter((e) => e.status === "fail")
    .map((e) => ({
      agent_id: e.agent_id,
      control_id: e.control_id,
      reason: substituteHost(e.reason),
      fix_prompt: e.fix_prompt === null ? null : substituteHost(e.fix_prompt),
      evaluated_at: e.evaluated_at,
    }));
  const findings = buildFindings(agents, failing, Date.now());
  return { summary: summarizeFindings(findings), findings };
}
