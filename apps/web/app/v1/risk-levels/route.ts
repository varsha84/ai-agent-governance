import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { BodyTooLarge, jsonError, parseJson, readBody } from "@/lib/http";
import { riskLevelList, updateRiskLevel, validateRiskLevelUpdate } from "@/lib/risk-level-settings";
import type { RiskLevelListResponse, RiskLevelUpdateResponse } from "@/lib/risk-levels";

const MAX_BODY_BYTES = 4 * 1024;

/** GET /v1/risk-levels: every Risk levels row with the level in force (ADR 0027). */
export async function GET(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const body: RiskLevelListResponse = { items: await riskLevelList() };
  return Response.json(body);
}

/** PUT /v1/risk-levels: move a row to another level, or "default" to put it back. Append-only. */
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
  const validation = validateRiskLevelUpdate(parsed);
  if (!validation.ok) return jsonError(400, validation.error);
  const body: RiskLevelUpdateResponse = { item: await updateRiskLevel(validation.value) };
  return Response.json(body);
}
