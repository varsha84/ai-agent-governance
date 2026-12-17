import type { PersonResponse } from "@trappetarn/controls";
import { BodyTooLarge, jsonError, parseJson, readBody } from "@/lib/http";
import { clientIp, registrationLimiter } from "@/lib/rate-limit";
import { insertPerson } from "@/lib/repository";
import { logRequest } from "@/lib/request-log";
import { generatePersonToken, hashToken } from "@/lib/tokens";

const MAX_BODY_BYTES = 4 * 1024;
const MAX_SHORT = 200;

function text(body: Record<string, unknown>, key: string): string | null {
  const v = body[key];
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t && t.length <= MAX_SHORT ? t : null;
}

/**
 * POST /v1/people (no auth, 10 per IP per minute, like registration): the Runa plugin's opt-in to
 * report every folder (ADR 0016). `{name, team_label}` → `{person_id, token}`. The token is returned once and
 * reports every folder the person works in; only its hash is stored.
 */
export async function POST(request: Request): Promise<Response> {
  const started = performance.now();
  const route = "POST /v1/people";
  if (!registrationLimiter.allow(clientIp(request))) {
    logRequest({ route, status: 429, started });
    return jsonError(429, "Too many sign-ups from this address. Try again in a minute.");
  }
  let raw: string;
  try {
    raw = await readBody(request, MAX_BODY_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLarge) return jsonError(413, "Body is too large");
    throw err;
  }
  const parsed = parseJson(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return jsonError(400, "Body must be a JSON object");
  }
  const body = parsed as Record<string, unknown>;
  const name = text(body, "name");
  const team = text(body, "team_label");
  if (!name)
    return jsonError(400, `name must be a non-empty string of at most ${MAX_SHORT} characters`);
  if (!team) {
    return jsonError(
      400,
      `team_label must be a non-empty string of at most ${MAX_SHORT} characters`,
    );
  }

  const token = generatePersonToken();
  const person = await insertPerson(name, team, hashToken(token));
  const res: PersonResponse = { person_id: person.id, token };
  logRequest({ route, status: 201, started });
  return Response.json(res, { status: 201 });
}
