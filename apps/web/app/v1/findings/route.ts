import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { findingsWithRequests } from "@/lib/requests";
import { includeFixturesParam } from "@/lib/http";

/** GET /v1/findings?include_fixtures=…: everything InfoSec should act on, most severe first. */
export async function GET(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  return Response.json(await findingsWithRequests(includeFixturesParam(request)));
}
