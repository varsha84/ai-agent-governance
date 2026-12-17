/**
 * Who is calling an agent-facing endpoint (ADR 0016). Two kinds of token:
 * - an agent token ("tt_"), written into one folder's settings by the connect prompt;
 * - a person token ("tp_"), held by the Runa Claude Code plugin, which reports every folder the person
 *   works in. Those requests name the folder with a hash of its path (computed on the laptop) and its
 *   name, in headers.
 */
import type { Agent, Person } from "@trappetarn/controls";
import { findAgentByTokenHash, findPersonByTokenHash } from "./repository";
import { hashToken, isPersonToken, requestToken } from "./tokens";

export type Caller =
  | { kind: "agent"; agent: Agent; tokenHash: string }
  | { kind: "person"; person: Person; tokenHash: string };

export async function resolveCaller(request: Request): Promise<Caller | null> {
  const token = requestToken(request);
  if (!token) return null;
  const tokenHash = hashToken(token);
  if (isPersonToken(token)) {
    const person = await findPersonByTokenHash(tokenHash);
    return person ? { kind: "person", person, tokenHash } : null;
  }
  const agent = await findAgentByTokenHash(tokenHash);
  return agent ? { kind: "agent", agent, tokenHash } : null;
}

export const FOLDER_KEY_HEADER = "x-runa-folder";
export const FOLDER_NAME_HEADER = "x-runa-folder-name";

/** A folder name as shown on the dashboard: printable, no path, at most 100 characters. */
export function cleanFolderName(value: string | null | undefined): string | null {
  if (!value) return null;
  const name = value
    .replace(/[^\p{L}\p{N} ._-]/gu, "")
    .replace(/^[.\s]+/, "")
    .trim()
    .slice(0, 100);
  return name || null;
}

/**
 * The folder a plugin request comes from. The key is the hash the plugin sends; without one (no hash
 * tool on the laptop) the folder name stands in, so a person's folders with the same name share an agent.
 */
export function folderFromRequest(
  request: Request,
  fallbackName: string | null = null,
): { key: string; name: string | null } {
  const name =
    cleanFolderName(request.headers.get(FOLDER_NAME_HEADER)) ?? cleanFolderName(fallbackName);
  const raw = (request.headers.get(FOLDER_KEY_HEADER) ?? "").trim().toLowerCase();
  if (/^[0-9a-f]{16,64}$/.test(raw)) return { key: raw, name };
  return { key: `name:${name ?? "unknown"}`, name };
}

/** ADR 0016: the SessionStart line for a discovered folder. A fixed template, never free text. */
export const DISCOVERED_NOTICE =
  "Runa: this folder isn't registered yet, so its agent hasn't been screened. Run /runa:connect to register it.";
