import type { PolicyUpdateResponse } from "@trappetarn/controls";
import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { BodyTooLarge, jsonError, parseJson, readBody } from "@/lib/http";
import { findPolicy, policyList, updatePolicy, validatePolicyUpdate } from "@/lib/policies";
import { currentPolicySettings } from "@/lib/repository";

const MAX_BODY_BYTES = 4 * 1024;

/**
 * PUT /v1/policies/{control_id}: switch a policy on or off and change its one setting (F28).
 * Appends a policy_settings row, writes `grc` evidence and re-screens every agent.
 */
export async function PUT(
  request: Request,
  ctx: RouteContext<"/v1/policies/[id]">,
): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const policy = findPolicy((await ctx.params).id);
  if (!policy) return jsonError(404, "Policy not found");

  let text: string;
  try {
    text = await readBody(request, MAX_BODY_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLarge) return jsonError(413, "Body is too large");
    throw err;
  }
  const parsed = parseJson(text);
  if (parsed === undefined) return jsonError(400, "Body must be valid JSON");
  const validation = validatePolicyUpdate(policy, parsed, await currentPolicySettings());
  if (!validation.ok) return jsonError(400, validation.error);

  const { agents_rescreened } = await updatePolicy(validation.value);
  const view = (await policyList(true)).find((p) => p.control_id === policy.id)!;
  const body: PolicyUpdateResponse = { policy: view, agents_rescreened };
  return Response.json(body);
}
