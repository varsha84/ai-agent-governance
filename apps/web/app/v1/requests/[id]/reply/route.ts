import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { NAME_ERROR, readSmallJson, signedName } from "@/lib/governance-body";
import { jsonError } from "@/lib/http";
import { isMissingMigration, recordReply } from "@/lib/repository";

const MAX_NOTE_LENGTH = 280;

/** POST /v1/requests/{id}/reply (ADR 0052): record that the agent's owner replied. */
export async function POST(
  request: Request,
  ctx: RouteContext<"/v1/requests/[id]/reply">,
): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const read = await readSmallJson(request);
  if (!read.ok) return read.response;
  const by = signedName(read.body.recorded_by);
  if (!by) return jsonError(400, NAME_ERROR);
  const rawNote = read.body.note;
  if (rawNote !== undefined && rawNote !== null && typeof rawNote !== "string")
    return jsonError(400, "note must be a string");
  const note = typeof rawNote === "string" ? rawNote.replace(/\s+/g, " ").trim() || null : null;
  if (note && note.length > MAX_NOTE_LENGTH)
    return jsonError(400, `Keep the note under ${MAX_NOTE_LENGTH} characters`);
  try {
    const ok = await recordReply((await ctx.params).id, by, note);
    if (!ok) return jsonError(404, "Request not found");
    return Response.json({ recorded: true });
  } catch (err) {
    if (isMissingMigration(err))
      return jsonError(
        503,
        "Recording replies needs database migration 20261122170000_owner_request_replies.sql. Ask your admin to apply it.",
      );
    throw err;
  }
}
