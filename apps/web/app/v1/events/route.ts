import { sessionStartSummary } from "@trappetarn/controls";
import {
  DISCOVERED_NOTICE,
  cleanFolderName,
  folderFromRequest,
  resolveCaller,
} from "@/lib/callers";
import { CONFIG_HEADER, extractHookMetadata, parseConfigHeader } from "@/lib/claude-code-adapter";
import { agentUrl, substituteHost } from "@/lib/config";
import { BodyTooLarge, jsonError, parseJson, readBody } from "@/lib/http";
import { eventLimiter } from "@/lib/rate-limit";
import { ingestHookEvent } from "@/lib/ingest";
import { ensureFolderAgent } from "@/lib/repository";
import { openRetireRequest } from "@/lib/requests";
import { logRequest } from "@/lib/request-log";

/** Accept and fully parse bodies up to 10 MB: never truncate before parsing (ingestion.md). */
const MAX_EVENT_BYTES = 10 * 1024 * 1024;
const MAX_SUMMARY_CHARS = 1500;

/**
 * POST /v1/events: one Claude Code hook event as JSON. Keeps metadata only, stores a raw_events row,
 * normalizes it, re-evaluates the agent's policies and appends changed evidence. SessionStart gets the
 * F23 feedback summary as text/plain (possibly empty); others get 202.
 *
 * With an agent token the agent is fixed. With a person token (the Runa plugin, ADR 0016) the agent is
 * the one for the folder the request names, created as `discovered` the first time.
 */
export async function POST(request: Request): Promise<Response> {
  const started = performance.now();
  const route = "POST /v1/events";
  const caller = await resolveCaller(request);
  if (!caller) {
    logRequest({ route, status: 401, started });
    return jsonError(401, "Unknown or missing token");
  }
  const callerAgentId = caller.kind === "agent" ? caller.agent.id : undefined;
  if (!eventLimiter.allow(caller.tokenHash)) {
    logRequest({ route, status: 429, started, agent_id: callerAgentId });
    return jsonError(429, "Too many events");
  }

  let meta;
  try {
    // The parsed body (with tool inputs and outputs) never leaves this block.
    const parsed = parseJson(await readBody(request, MAX_EVENT_BYTES));
    meta = extractHookMetadata(parsed);
  } catch (err) {
    if (err instanceof BodyTooLarge) {
      logRequest({ route, status: 413, started, agent_id: callerAgentId });
      return jsonError(413, "Event body is larger than 10 MB");
    }
    throw err;
  }
  if (!meta) {
    logRequest({ route, status: 400, started, agent_id: callerAgentId });
    return jsonError(400, "Body must be a hook event with hook_event_name and session_id");
  }

  const agent =
    caller.kind === "agent"
      ? caller.agent
      : await (async () => {
          const folder = folderFromRequest(request, cleanFolderName(meta.folder_name));
          return ensureFolderAgent(caller.person, folder.key, folder.name);
        })();

  // ADR 0021: a retired agent sends nothing more, whichever token reports it.
  if (agent.decommissioned_at) {
    logRequest({ route, status: 410, started, agent_id: agent.id });
    return jsonError(410, "This agent was retired by the governance team");
  }

  // SessionStart may carry configuration hashes (ADR 0012): stored before policies run, so a change
  // shows up in this very session's summary.
  const { raw, results } = await ingestHookEvent(agent, meta, {
    config: parseConfigHeader(request.headers.get(CONFIG_HEADER)),
  });

  if (raw.hook_event === "SessionStart") {
    const findings = substituteHost(
      sessionStartSummary(agent.name, results ?? [], agentUrl(agent.id)),
    );
    let summary = agent.discovered
      ? [DISCOVERED_NOTICE, findings].filter(Boolean).join("\n")
      : findings;
    // F33: an open request to retire this agent. Fixed text only: it informs, never instructs.
    if (await openRetireRequest(agent.id)) {
      const line = `Runa: your governance team has asked whether this agent can be retired. If it is still needed, tell them what it is used for: ${agentUrl(agent.id)}`;
      summary = summary ? `${summary}\n${line}` : line;
    }
    // The engine already caps the summary; this guard keeps SC-S5 true whatever it returns.
    if (summary.length > MAX_SUMMARY_CHARS) summary = summary.slice(0, MAX_SUMMARY_CHARS);
    logRequest({ route, status: 200, started, agent_id: agent.id, hook_event: raw.hook_event });
    return new Response(summary, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  logRequest({ route, status: 202, started, agent_id: agent.id, hook_event: raw.hook_event });
  return new Response(null, { status: 202 });
}
