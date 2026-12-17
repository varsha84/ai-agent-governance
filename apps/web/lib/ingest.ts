/**
 * Ingest for both adapters, shared by the API routes and the sample-company seed, so sample data runs
 * through exactly the same code as live data (architecture.md, "Fixtures (F9)").
 */
import type { Agent, ConfigSnapshot, PolicyResult, RawHookEvent } from "@trappetarn/controls";
import { normalizeHookEvent, type HookMetadata } from "./claude-code-adapter";
import { normalizedFromGeneric, type GenericEvent } from "./generic-adapter";
import {
  insertConfigSnapshot,
  insertEvent,
  insertEvents,
  insertRawEvent,
  sessionRawEvents,
  touchAgent,
} from "./repository";
import { screenAgent } from "./screening";

export interface IngestOptions {
  /** When the event happened. Live ingest leaves this out and uses the database clock. */
  at?: Date | null;
  /** Re-evaluate policies after storing (default true). The seed skips it inside a session. */
  screen?: boolean;
  /** SessionStart only: the configuration hashes the hook sent (ADR 0012). Stored before screening. */
  config?: ConfigSnapshot["files"] | null;
}

/**
 * Claude Code: store the hook metadata, normalize it, and re-evaluate the agent's policies.
 * Returns the fresh results, or null when `screen` is false.
 */
export async function ingestHookEvent(
  agent: Agent,
  meta: HookMetadata,
  { at = null, screen = true, config = null }: IngestOptions = {},
): Promise<{ raw: RawHookEvent; results: PolicyResult[] | null }> {
  if (config && meta.hook_event_name === "SessionStart") {
    await insertConfigSnapshot(agent.id, meta.session_id, config, at);
  }
  const [raw] = await Promise.all([
    insertRawEvent(
      {
        agent_id: agent.id,
        session_id: meta.session_id,
        hook_event: meta.hook_event_name,
        tool_name: meta.tool_name,
        tool_use_id: meta.tool_use_id,
        permission_mode: meta.permission_mode,
        programs: meta.programs,
      },
      at,
    ),
    touchAgent(agent.id, meta.folder_name, at),
  ]);

  const sessionEvents =
    raw.hook_event === "PostToolUse" ? await sessionRawEvents(agent.id, raw.session_id) : [raw];
  const normalized = normalizeHookEvent(raw, sessionEvents);
  if (normalized) await insertEvent(normalized, at);

  return { raw, results: screen ? await screenAgent(agent, false, at) : null };
}

/**
 * Generic adapter (F27): already-normalized events from any platform, in order. Each event keeps its
 * own `occurred_at` when it has one. Policies are evaluated once, after the batch.
 */
export async function ingestGenericEvents(
  agent: Agent,
  events: GenericEvent[],
  { at = null, screen = true }: IngestOptions = {},
): Promise<PolicyResult[] | null> {
  await Promise.all([
    insertEvents(
      events.map((e) => ({ event: normalizedFromGeneric(agent.id, e), at: e.occurred_at ?? at })),
    ),
    // last_seen_at is when we heard from the agent, not the time it reports.
    events.length ? touchAgent(agent.id, null, at) : null,
  ]);
  return screen ? screenAgent(agent, false, at) : null;
}
