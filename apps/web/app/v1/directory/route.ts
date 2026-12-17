import type { DirectoryImportRequest } from "@trappetarn/controls";
import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { MAX_DIRECTORY_BYTES } from "@/lib/directory";
import { directoryStatus, importDirectory } from "@/lib/directory-api";
import { NAME_ERROR, signedName } from "@/lib/governance-body";
import { BodyTooLarge, includeFixturesParam, jsonError, parseJson, readBody } from "@/lib/http";

export const maxDuration = 60;

/** GET /v1/directory?include_fixtures=…: the directories in force and the owners they don't cover. */
export async function GET(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  return Response.json(await directoryStatus(includeFixturesParam(request)));
}

/**
 * POST /v1/directory (ADR 0020): { csv, file_name?, imported_by }. Replaces the uploaded employee
 * directory with the file's people. Only the recognised columns are stored.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  let text: string;
  try {
    // The CSV travels inside JSON, so allow for escaping on top of the file's own size limit.
    text = await readBody(request, MAX_DIRECTORY_BYTES * 2);
  } catch (err) {
    if (err instanceof BodyTooLarge) return jsonError(413, "The file is larger than 2 MB.");
    throw err;
  }
  const body = parseJson(text) as Partial<DirectoryImportRequest> | undefined;
  if (!body || typeof body !== "object" || typeof body.csv !== "string")
    return jsonError(400, "Send { csv, imported_by } as JSON");
  if (Buffer.byteLength(body.csv, "utf8") > MAX_DIRECTORY_BYTES)
    return jsonError(413, "The file is larger than 2 MB.");
  const by = signedName(body.imported_by);
  if (!by) return jsonError(400, NAME_ERROR);
  const fileName =
    typeof body.file_name === "string" && body.file_name.trim()
      ? body.file_name.trim().slice(0, 200)
      : null;
  const outcome = await importDirectory(body.csv, fileName, by, "upload");
  if (!outcome.ok) return jsonError(outcome.status, outcome.error);
  return Response.json(outcome.result, { status: 201 });
}
