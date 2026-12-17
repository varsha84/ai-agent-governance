import { validateGenericEvents } from "@/lib/generic-adapter";
import { BodyTooLarge, jsonError, parseJson, readBody } from "@/lib/http";
import { ingestGenericEvents } from "@/lib/ingest";
import { eventLimiter } from "@/lib/rate-limit";
import { findAgentByTokenHash } from "@/lib/repository";
import { logRequest } from "@/lib/request-log";
import { hashToken, requestToken } from "@/lib/tokens";

const MAX_RUNS_BYTES = 1024 * 1024;

/**
 * POST /v1/runs (agent token; F27): already-normalized events from any platform, as
 * `{ "events": [...] }`. Keeps only the normalized fields, re-evaluates the agent's policies, and
 * answers 202. Shares the per-token event rate limit with /v1/events (one count per event; a batch
 * that doesn't fit is refused whole and counts nothing).
 */
export async function POST(request: Request): Promise<Response> {
  const started = performance.now();
  const route = "POST /v1/runs";
  const token = requestToken(request);
  const tokenHash = token ? hashToken(token) : null;
  const agent = tokenHash ? await findAgentByTokenHash(tokenHash) : null;
  if (!agent || !tokenHash) {
    logRequest({ route, status: 401, started });
    return jsonError(401, "Unknown or missing agent token");
  }

  // Over the limit already: refuse before reading the body (as /v1/events does).
  if (!eventLimiter.hasRoom(tokenHash, 1)) {
    logRequest({ route, status: 429, started, agent_id: agent.id });
    return jsonError(429, "Too many events");
  }

  let parsed: unknown;
  try {
    parsed = parseJson(await readBody(request, MAX_RUNS_BYTES));
  } catch (err) {
    if (err instanceof BodyTooLarge) {
      logRequest({ route, status: 413, started, agent_id: agent.id });
      return jsonError(413, "Body is larger than 1 MB");
    }
    throw err;
  }
  if (parsed === undefined) {
    logRequest({ route, status: 400, started, agent_id: agent.id });
    return jsonError(400, "Body must be valid JSON");
  }
  const validation = validateGenericEvents(parsed);
  if (!validation.ok) {
    logRequest({ route, status: 400, started, agent_id: agent.id });
    return jsonError(400, validation.error);
  }
  // All or nothing: a refused batch must not use up the budget the agent's live hooks need.
  if (!eventLimiter.allowMany(tokenHash, validation.value.length)) {
    logRequest({ route, status: 429, started, agent_id: agent.id });
    return jsonError(429, "Too many events");
  }

  await ingestGenericEvents(agent, validation.value);
  logRequest({ route, status: 202, started, agent_id: agent.id });
  return new Response(null, { status: 202 });
}
