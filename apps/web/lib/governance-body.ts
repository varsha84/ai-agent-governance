/** Shared body parsing for the governance write endpoints (decisions, requests). */
import { BodyTooLarge, jsonError, parseJson, readBody } from "./http";
import { MAX_CHANGED_BY_LENGTH } from "./policies";

/** Reads a small JSON object body, or returns the error response to send. */
export async function readSmallJson(
  request: Request,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  let text: string;
  try {
    text = await readBody(request, 4 * 1024);
  } catch (err) {
    if (err instanceof BodyTooLarge)
      return { ok: false, response: jsonError(413, "Body is too large") };
    throw err;
  }
  const parsed = parseJson(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return { ok: false, response: jsonError(400, "Body must be a JSON object") };
  return { ok: true, body: parsed as Record<string, unknown> };
}

/** The name a change is signed with: required, one line, at most 80 characters. */
export function signedName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  return name && name.length <= MAX_CHANGED_BY_LENGTH ? name : null;
}

export const NAME_ERROR =
  "Add your name (up to 80 characters): every decision is kept as evidence.";
export const MIGRATION_ERROR =
  "This needs database migration 20261122120000_requests_and_decisions.sql. Ask your admin to apply it.";
