import type { ActionLevelListResponse, ActionLevelUpdateResponse } from "@trappetarn/controls";
import { actionLevelList, updateActionLevel, validateActionLevelUpdate } from "@/lib/action-levels";
import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { BodyTooLarge, includeFixturesParam, jsonError, parseJson, readBody } from "@/lib/http";

const MAX_BODY_BYTES = 4 * 1024;

/** GET /v1/action-levels?include_fixtures=…: every known action with its level (ADR 0011). */
export async function GET(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const body: ActionLevelListResponse = {
    actions: await actionLevelList(includeFixturesParam(request)),
  };
  return Response.json(body);
}

/**
 * PUT /v1/action-levels: set an action's level, or "default" to remove the override. Appends an
 * action_levels row, writes `grc` evidence for OVS-1 and OVS-2 and re-screens every agent.
 */
export async function PUT(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  let text: string;
  try {
    text = await readBody(request, MAX_BODY_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLarge) return jsonError(413, "Body is too large");
    throw err;
  }
  const parsed = parseJson(text);
  if (parsed === undefined) return jsonError(400, "Body must be valid JSON");
  const validation = validateActionLevelUpdate(parsed);
  if (!validation.ok) return jsonError(400, validation.error);

  const { agents_rescreened } = await updateActionLevel(validation.value);
  const action = (await actionLevelList(true)).find((a) => a.pattern === validation.value.pattern);
  if (!action) return jsonError(500, "The level was saved but couldn't be read back");
  const body: ActionLevelUpdateResponse = { action, agents_rescreened };
  return Response.json(body);
}
