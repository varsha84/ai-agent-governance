import type { CreateRequestsRequest } from "@trappetarn/controls";
import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { MIGRATION_ERROR, NAME_ERROR, readSmallJson, signedName } from "@/lib/governance-body";
import { includeFixturesParam, jsonError } from "@/lib/http";
import { isMissingMigration } from "@/lib/repository";
import { askOwners, requestList } from "@/lib/requests";

/** GET /v1/requests?include_fixtures=…: every request to an owner, and the findings not asked about. */
export async function GET(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  return Response.json(await requestList(includeFixturesParam(request)));
}

/** POST /v1/requests (F33): ask owners about one finding, or about every finding not asked about yet. */
export async function POST(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const read = await readSmallJson(request);
  if (!read.ok) return read.response;
  const body = read.body as Partial<CreateRequestsRequest>;
  const by = signedName(body.requested_by);
  if (!by) return jsonError(400, NAME_ERROR);
  if (!body.all_not_asked && typeof body.finding_id !== "string")
    return jsonError(400, "Send finding_id, or all_not_asked: true");
  try {
    const sent = await askOwners(body.all_not_asked ? "all_not_asked" : [body.finding_id!], by);
    if (sent === 0 && !body.all_not_asked)
      return jsonError(
        409,
        "Nothing to send: the owner was already asked, the issue is resolved, or the agent has no owner.",
      );
    return Response.json({ sent }, { status: 201 });
  } catch (err) {
    if (isMissingMigration(err)) return jsonError(503, MIGRATION_ERROR);
    throw err;
  }
}
