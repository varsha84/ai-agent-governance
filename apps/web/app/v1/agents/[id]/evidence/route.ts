import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { jsonError } from "@/lib/http";
import { agentEvidence } from "@/lib/read-model";
import { getAgent } from "@/lib/repository";

/** GET /v1/agents/{id}/evidence: the append-only evidence history, newest first. */
export async function GET(
  request: Request,
  ctx: RouteContext<"/v1/agents/[id]/evidence">,
): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const agent = await getAgent((await ctx.params).id);
  if (!agent) return jsonError(404, "Agent not found");
  return Response.json({ evidence: await agentEvidence(agent.id) });
}
