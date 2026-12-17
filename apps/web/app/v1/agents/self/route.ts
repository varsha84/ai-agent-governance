import type { ReregisterResponse } from "@trappetarn/controls";
import { folderFromRequest, resolveCaller } from "@/lib/callers";
import { agentUrl } from "@/lib/config";
import { BodyTooLarge, jsonError, parseJson, readBody } from "@/lib/http";
import { findAgentForFolder, insertAgent, replaceRegistration } from "@/lib/repository";
import { logRequest } from "@/lib/request-log";
import { screenNewRegistration, screeningResults } from "@/lib/screening";
import { validateRegistration } from "@/lib/validation";

const MAX_REGISTRATION_BYTES = 1024 * 1024;

/**
 * PUT /v1/agents/self: (re-)register. Replaces registration details, connectors, allowed tools and
 * tasks, and sets registered_at to now (restarting ACC-3's window and CFG-1's baseline).
 *
 * With an agent token, it re-registers that agent. With a person token (the Runa plugin, ADR 0016), it
 * registers the folder the request names: the discovered agent becomes a registered one, or a new
 * agent is created.
 */
export async function PUT(request: Request): Promise<Response> {
  const started = performance.now();
  const route = "PUT /v1/agents/self";
  const caller = await resolveCaller(request);
  if (!caller) {
    logRequest({ route, status: 401, started });
    return jsonError(401, "Unknown or missing token");
  }
  let text: string;
  try {
    text = await readBody(request, MAX_REGISTRATION_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLarge) return jsonError(413, "Registration body is too large");
    throw err;
  }
  let parsed = parseJson(text);
  if (parsed === undefined) return jsonError(400, "Body must be valid JSON");
  // A plugin registration's owner and team default to the person who set the plugin up.
  if (caller.kind === "person" && typeof parsed === "object" && parsed && !Array.isArray(parsed)) {
    const body = parsed as Record<string, unknown>;
    parsed = {
      ...body,
      owner_name: body.owner_name ?? caller.person.name,
      team_label: body.team_label ?? caller.person.team_label,
    };
  }
  const validation = validateRegistration(parsed);
  if (!validation.ok) return jsonError(400, validation.error);

  let agent;
  if (caller.kind === "agent") {
    agent = await replaceRegistration(caller.agent.id, validation.value);
  } else {
    const folder = folderFromRequest(request, validation.value.folder_name);
    const existing = await findAgentForFolder(caller.person.id, folder.key);
    agent = existing
      ? await replaceRegistration(existing.id, validation.value)
      : await insertAgent(validation.value, "hooks", null, null, {
          personId: caller.person.id,
          folderKey: folder.key,
        });
  }
  const results = await screenNewRegistration(agent);
  const body: ReregisterResponse = {
    agent_id: agent.id,
    url: agentUrl(agent.id),
    results: screeningResults(results),
  };
  logRequest({ route, status: 200, started, agent_id: agent.id });
  return Response.json(body);
}
