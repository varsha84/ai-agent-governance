/**
 * Generic adapter (F27; architecture.md, "Adapters" and `POST /v1/runs`): any platform that can say what
 * its agent did sends already-normalized events. Platforms that know the approval send it directly.
 * Only the fields below are kept; anything else in the body (prompts, outputs) is dropped here.
 */
import {
  classifyTool,
  type Approval,
  type NormalizedEvent,
  type NormalizedEventType,
  type ToolClass,
} from "@trappetarn/controls";

export interface GenericEvent {
  type: NormalizedEventType;
  session_id: string;
  tool_name: string | null;
  connector: string | null;
  tool_class: ToolClass | null;
  approval: Approval | null;
  /** When it happened, as reported by the platform; null means "now". */
  occurred_at: Date | null;
}

const TYPES: NormalizedEventType[] = [
  "session_start",
  "tool_run",
  "permission_request",
  "session_end",
];
const TOOL_CLASSES: ToolClass[] = ["external_write", "external_read", "local_write", "internal"];
const APPROVALS: Approval[] = ["human", "autonomous"];

export const MAX_GENERIC_EVENTS = 500;
const MAX_FIELD = 256;
/** ISO 8601 date-time with an explicit zone (Z or ±hh:mm), so no server time zone is ever assumed. */
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
/** Reported times may be slightly ahead of ours; anything further is rejected. */
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

class Invalid extends Error {}

function str(o: Record<string, unknown>, key: string, i: number, required: boolean): string | null {
  const v = o[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new Invalid(`events[${i}].${key} is required`);
    return null;
  }
  if (typeof v !== "string") throw new Invalid(`events[${i}].${key} must be a string`);
  if (v.length > MAX_FIELD) throw new Invalid(`events[${i}].${key} is longer than ${MAX_FIELD}`);
  return v;
}

function oneOf<T extends string>(
  o: Record<string, unknown>,
  key: string,
  i: number,
  allowed: T[],
  required: boolean,
): T | null {
  const v = str(o, key, i, required);
  if (v === null) return null;
  if (!allowed.includes(v as T)) {
    throw new Invalid(`events[${i}].${key} must be one of ${allowed.join(", ")}`);
  }
  return v as T;
}

function parseEvent(item: unknown, i: number, now: number): GenericEvent {
  if (typeof item !== "object" || item === null || Array.isArray(item)) {
    throw new Invalid(`events[${i}] must be an object`);
  }
  const o = item as Record<string, unknown>;
  const type = oneOf(o, "type", i, TYPES, true)!;
  const session_id = str(o, "session_id", i, true)!;

  let occurred_at: Date | null = null;
  const rawTime = str(o, "occurred_at", i, false);
  if (rawTime !== null) {
    const t = ISO_WITH_ZONE.test(rawTime) ? Date.parse(rawTime) : NaN;
    if (Number.isNaN(t)) {
      throw new Invalid(`events[${i}].occurred_at is not an ISO 8601 time with a zone (e.g. ...Z)`);
    }
    if (t > now + MAX_CLOCK_SKEW_MS) throw new Invalid(`events[${i}].occurred_at is in the future`);
    occurred_at = new Date(t);
  }

  if (type === "session_start" || type === "session_end") {
    return {
      type,
      session_id,
      tool_name: null,
      connector: null,
      tool_class: null,
      approval: null,
      occurred_at,
    };
  }

  const tool_name = str(o, "tool_name", i, true)!;
  const fallback = classifyTool(tool_name);
  const tool_class = oneOf(o, "tool_class", i, TOOL_CLASSES, false) ?? fallback.tool_class;
  const connector = str(o, "connector", i, false) ?? fallback.connector;
  const approval = type === "tool_run" ? oneOf(o, "approval", i, APPROVALS, true) : null;
  return { type, session_id, tool_name, connector, tool_class, approval, occurred_at };
}

export type GenericValidation = { ok: true; value: GenericEvent[] } | { ok: false; error: string };

/** Validates a `POST /v1/runs` body: `{ "events": [...] }`. */
export function validateGenericEvents(body: unknown, now = Date.now()): GenericValidation {
  try {
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new Invalid("Body must be an object with an events list");
    }
    const events = (body as Record<string, unknown>).events;
    if (!Array.isArray(events) || events.length === 0) {
      throw new Invalid("events must be a non-empty list");
    }
    if (events.length > MAX_GENERIC_EVENTS) {
      throw new Invalid(`events has more than ${MAX_GENERIC_EVENTS} entries`);
    }
    return { ok: true, value: events.map((e, i) => parseEvent(e, i, now)) };
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message };
    throw err;
  }
}

/** The stored shape. Generic events are self-reported: the platform, not a harness we trust, sent them. */
export function normalizedFromGeneric(
  agentId: string,
  e: GenericEvent,
): Omit<NormalizedEvent, "id" | "occurred_at"> {
  return {
    agent_id: agentId,
    session_id: e.session_id,
    type: e.type,
    tool_name: e.tool_name,
    connector: e.connector,
    tool_class: e.tool_class,
    approval: e.approval,
    programs: [],
    reported_by: "self_reported",
  };
}
