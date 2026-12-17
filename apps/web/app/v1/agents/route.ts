import type { RegisterResponse } from "@trappetarn/controls";
import { agentUrl } from "@/lib/config";
import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { hookSettings } from "@/lib/hook-settings";
import { BodyTooLarge, includeFixturesParam, jsonError, parseJson, readBody } from "@/lib/http";
import { clientIp, registrationLimiter } from "@/lib/rate-limit";
import { agentList } from "@/lib/read-model";
import { insertAgent } from "@/lib/repository";
import { logRequest } from "@/lib/request-log";
import { screenNewRegistration, screeningResults } from "@/lib/screening";
import { generateToken, hashToken } from "@/lib/tokens";
import { validateRegistration } from "@/lib/validation";

const MAX_REGISTRATION_BYTES = 1024 * 1024;

/** POST /v1/agents: register an agent (no auth, 10 per IP per minute). F1, F22. */
export async function POST(request: Request): Promise<Response> {
  const started = performance.now();
  const route = "POST /v1/agents";
  if (!registrationLimiter.allow(clientIp(request))) {
    logRequest({ route, status: 429, started });
    return jsonError(429, "Too many registrations from this address. Try again in a minute.");
  }
  let text: string;
  try {
    text = await readBody(request, MAX_REGISTRATION_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLarge) return jsonError(413, "Registration body is too large");
    throw err;
  }
  const parsed = parseJson(text);
  if (parsed === undefined) {
    logRequest({ route, status: 400, started });
    return jsonError(400, "Body must be valid JSON");
  }
  const validation = validateRegistration(parsed);
  if (!validation.ok) {
    logRequest({ route, status: 400, started });
    return jsonError(400, validation.error);
  }

  const token = generateToken();
  const agent = await insertAgent(validation.value, "hooks", hashToken(token));
  const results = await screenNewRegistration(agent);
  const body: RegisterResponse = {
    agent_id: agent.id,
    token,
    url: agentUrl(agent.id),
    settings: hookSettings(token),
    results: screeningResults(results),
  };
  logRequest({ route, status: 201, started, agent_id: agent.id });
  return Response.json(body, { status: 201 });
}

/** GET /v1/agents?include_fixtures=…: the inventory (dashboard, basic auth). Fixtures are included by default. */
export async function GET(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  return Response.json(await agentList(includeFixturesParam(request)));
}
