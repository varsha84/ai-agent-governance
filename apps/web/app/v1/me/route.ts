import { dashboardUsername, isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";

export interface MeResponse {
  /** The username typed at the browser's login prompt, or null if it was left blank. */
  name: string | null;
}

/**
 * GET /v1/me: who is signed in to the dashboard, so governance changes are signed with that name
 * instead of one typed into each form (ADR 0023).
 */
export async function GET(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const body: MeResponse = { name: dashboardUsername(request) };
  return Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
}
