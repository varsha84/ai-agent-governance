import type { DecisionRequest } from "@trappetarn/controls";
import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { MIGRATION_ERROR, NAME_ERROR, readSmallJson, signedName } from "@/lib/governance-body";
import { jsonError } from "@/lib/http";
import { agentDetail } from "@/lib/read-model";
import { applyDecision, getAgent, isMissingMigration } from "@/lib/repository";

const DECISIONS = {
  approve: "approved",
  revoke_approval: "approval_revoked",
  flag: "flagged",
  unflag: "unflagged",
  retire: "retired",
} as const;

/**
 * POST /v1/agents/{id}/decision (F26): approve for production, revoke an approval, flag, unflag, or
 * retire. Approve needs status Ready. Retire revokes the agent's token and keeps its evidence.
 */
export async function POST(
  request: Request,
  ctx: RouteContext<"/v1/agents/[id]/decision">,
): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const agent = await getAgent((await ctx.params).id);
  if (!agent) return jsonError(404, "Agent not found");
  if (agent.decommissioned_at) return jsonError(409, "This agent is retired.");

  const read = await readSmallJson(request);
  if (!read.ok) return read.response;
  const { decision, decided_by } = read.body as Partial<DecisionRequest>;
  if (typeof decision !== "string" || !(decision in DECISIONS))
    return jsonError(400, `decision must be one of: ${Object.keys(DECISIONS).join(", ")}`);
  const by = signedName(decided_by);
  if (!by) return jsonError(400, NAME_ERROR);

  const detail = await agentDetail(agent);
  if (decision === "approve" && detail.status !== "ready") {
    return jsonError(
      409,
      detail.status === "needs_fixes"
        ? "Fix the failing policies first. Only an agent that passes every policy can be approved."
        : "This agent can't be approved yet: wait until it has run once and every policy passes.",
    );
  }
  try {
    await applyDecision(agent.id, DECISIONS[decision as keyof typeof DECISIONS], by);
  } catch (err) {
    if (isMissingMigration(err)) return jsonError(503, MIGRATION_ERROR);
    throw err;
  }
  return Response.json(await agentDetail((await getAgent(agent.id))!));
}
