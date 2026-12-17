import {
  AI_ACT_LEVELS,
  type AiActClassificationRequest,
  type AiActLevel,
} from "@trappetarn/controls";
import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { MIGRATION_ERROR, NAME_ERROR, readSmallJson, signedName } from "@/lib/governance-body";
import { jsonError } from "@/lib/http";
import { agentDetail } from "@/lib/read-model";
import { getAgent, insertAiActClassification, isMissingMigration } from "@/lib/repository";

const MAX_REASON = 500;

/**
 * POST /v1/agents/{id}/ai-act-level (ADR 0029): a person confirms Runa's suggested EU AI Act level, or
 * sets another one with a reason. Signed and append-only, so the history is evidence.
 */
export async function POST(
  request: Request,
  ctx: RouteContext<"/v1/agents/[id]/ai-act-level">,
): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const agent = await getAgent((await ctx.params).id);
  if (!agent) return jsonError(404, "Agent not found");
  if (agent.decommissioned_at) return jsonError(409, "This agent is retired.");

  const read = await readSmallJson(request);
  if (!read.ok) return read.response;
  const { level, reason, decided_by } = read.body as Partial<AiActClassificationRequest>;
  if (typeof level !== "string" || !AI_ACT_LEVELS.includes(level as AiActLevel))
    return jsonError(400, `level must be one of: ${AI_ACT_LEVELS.join(", ")}`);
  const by = signedName(decided_by);
  if (!by) return jsonError(400, NAME_ERROR);
  if (reason !== undefined && typeof reason !== "string")
    return jsonError(400, "reason must be text");
  const why = (reason ?? "").trim();
  if (why.length > MAX_REASON)
    return jsonError(400, `Keep the reason under ${MAX_REASON} characters.`);

  const before = await agentDetail(agent);
  const suggested = before.ai_act_suggested;
  if (level !== suggested && why === "")
    return jsonError(
      400,
      "Say why you're changing Runa's suggestion: the reason is kept as evidence for the auditor.",
    );
  try {
    await insertAiActClassification({
      agent_id: agent.id,
      level: level as AiActLevel,
      suggested_level: suggested,
      reason: why || "Confirmed Runa's suggestion.",
      decided_by: by,
    });
  } catch (err) {
    if (isMissingMigration(err)) return jsonError(503, MIGRATION_ERROR);
    throw err;
  }
  return Response.json(await agentDetail((await getAgent(agent.id))!));
}
