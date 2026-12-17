import type { PolicyListResponse } from "@trappetarn/controls";
import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { includeFixturesParam } from "@/lib/http";
import { policyList } from "@/lib/policies";

/** GET /v1/policies?include_fixtures=…: every policy, its setting in force and pass/fail counts (F28). */
export async function GET(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const body: PolicyListResponse = { policies: await policyList(includeFixturesParam(request)) };
  return Response.json(body);
}
