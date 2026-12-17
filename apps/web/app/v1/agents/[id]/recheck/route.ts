import type { ReregisterResponse } from "@trappetarn/controls";
import { agentUrl } from "@/lib/config";
import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { jsonError } from "@/lib/http";
import { getAgent } from "@/lib/repository";
import { screenAgent, screeningResults } from "@/lib/screening";

/** POST /v1/agents/{id}/recheck: run the policies now and always write evidence. */
export async function POST(
  request: Request,
  ctx: RouteContext<"/v1/agents/[id]/recheck">,
): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const agent = await getAgent((await ctx.params).id);
  if (!agent) return jsonError(404, "Agent not found");
  if (agent.decommissioned_at)
    return jsonError(409, "This agent is retired: there is nothing to re-check.");
  const results = await screenAgent(agent, true);
  const body: ReregisterResponse = {
    agent_id: agent.id,
    url: agentUrl(agent.id),
    results: screeningResults(results),
  };
  return Response.json(body);
}
