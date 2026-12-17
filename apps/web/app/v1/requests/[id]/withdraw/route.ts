import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { MIGRATION_ERROR, NAME_ERROR, readSmallJson, signedName } from "@/lib/governance-body";
import { jsonError } from "@/lib/http";
import { isMissingMigration, withdrawRequest } from "@/lib/repository";

/** POST /v1/requests/{id}/withdraw (F33): close an open request by hand. */
export async function POST(
  request: Request,
  ctx: RouteContext<"/v1/requests/[id]/withdraw">,
): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const read = await readSmallJson(request);
  if (!read.ok) return read.response;
  const by = signedName(read.body.withdrawn_by);
  if (!by) return jsonError(400, NAME_ERROR);
  try {
    const ok = await withdrawRequest((await ctx.params).id, by);
    if (!ok) return jsonError(404, "Request not found, or already withdrawn");
    return Response.json({ withdrawn: true });
  } catch (err) {
    if (isMissingMigration(err)) return jsonError(503, MIGRATION_ERROR);
    throw err;
  }
}
