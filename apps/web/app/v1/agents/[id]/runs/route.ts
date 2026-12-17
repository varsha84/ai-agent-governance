import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { jsonError } from "@/lib/http";
import { agentRuns } from "@/lib/read-model";
import { getAgent } from "@/lib/repository";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;

/** GET /v1/agents/{id}/runs?limit=50: tool runs with approval status, newest first (SC-P15). */
export async function GET(
  request: Request,
  ctx: RouteContext<"/v1/agents/[id]/runs">,
): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const agent = await getAgent((await ctx.params).id);
  if (!agent) return jsonError(404, "Agent not found");
  const requested = Number(new URL(request.url).searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit =
    Number.isInteger(requested) && requested > 0 ? Math.min(requested, MAX_LIMIT) : DEFAULT_LIMIT;
  return Response.json({ runs: await agentRuns(agent.id, limit) });
}
