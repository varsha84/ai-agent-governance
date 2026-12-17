import type { ConnectorInput, Platform, ScheduledTaskInput } from "@trappetarn/controls";

/**
 * Registration body (POST /v1/agents, PUT /v1/agents/self), validated per architecture.md:
 * `name` and `team_label` are required, everything else is optional. A missing owner is a
 * finding (INV-1), not an error. `instructions` is not stored and is ignored until F30 exists.
 */
export interface ValidRegistration {
  name: string;
  owner_name: string | null;
  purpose: string | null;
  business_process: string | null;
  team_label: string;
  show_in_demo: boolean;
  folder_name: string | null;
  platform: Platform;
  connectors: ConnectorInput[];
  allowed_tools: string[];
  default_mode: string | null;
  scheduled_tasks: ScheduledTaskInput[];
}

const PLATFORMS: Platform[] = [
  "claude_code",
  "chatgpt",
  "copilot_studio",
  "gemini",
  "n8n",
  "other",
];

const MAX_SHORT = 200;
const MAX_PURPOSE = 2000;
const MAX_LIST = 500;

export type ValidationResult =
  { ok: true; value: ValidRegistration } | { ok: false; error: string };

class Invalid extends Error {}

function requiredString(body: Record<string, unknown>, key: string, max: number): string {
  const v = body[key];
  if (typeof v !== "string" || !v.trim()) throw new Invalid(`${key} is required`);
  if (v.length > max) throw new Invalid(`${key} is longer than ${max} characters`);
  return v.trim();
}

function optionalString(body: Record<string, unknown>, key: string, max: number): string | null {
  const v = body[key];
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw new Invalid(`${key} must be a string or null`);
  if (v.length > max) throw new Invalid(`${key} is longer than ${max} characters`);
  return v.trim() || null;
}

function stringList(v: unknown, key: string): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new Invalid(`${key} must be a list`);
  if (v.length > MAX_LIST) throw new Invalid(`${key} has more than ${MAX_LIST} entries`);
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string" || !item.trim() || item.length > MAX_SHORT) {
      throw new Invalid(
        `${key} entries must be non-empty strings of at most ${MAX_SHORT} characters`,
      );
    }
    if (!out.includes(item.trim())) out.push(item.trim());
  }
  return out;
}

function objectList(v: unknown, key: string): Record<string, unknown>[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new Invalid(`${key} must be a list`);
  if (v.length > MAX_LIST) throw new Invalid(`${key} has more than ${MAX_LIST} entries`);
  return v.map((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new Invalid(`${key} entries must be objects`);
    }
    return item as Record<string, unknown>;
  });
}

export function validateRegistration(input: unknown): ValidationResult {
  try {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      throw new Invalid("body must be a JSON object");
    }
    const body = input as Record<string, unknown>;

    const platform = body.platform ?? "claude_code";
    if (typeof platform !== "string" || !PLATFORMS.includes(platform as Platform)) {
      throw new Invalid(`platform must be one of ${PLATFORMS.join(", ")}`);
    }
    if (body.show_in_demo !== undefined && typeof body.show_in_demo !== "boolean") {
      throw new Invalid("show_in_demo must be true or false");
    }

    // Duplicate servers are merged, so the (agent_id, server) key can't collide.
    const connectors: ConnectorInput[] = [];
    for (const c of objectList(body.connectors, "connectors")) {
      const server = requiredString(c, "server", MAX_SHORT);
      const tools = stringList(c.tools, "connectors.tools");
      const existing = connectors.find((x) => x.server === server);
      if (existing) existing.tools = [...new Set([...existing.tools, ...tools])];
      else connectors.push({ server, tools });
    }

    const scheduled_tasks: ScheduledTaskInput[] = [];
    for (const t of objectList(body.scheduled_tasks, "scheduled_tasks")) {
      const name = requiredString(t, "name", MAX_SHORT);
      const schedule = optionalString(t, "schedule", MAX_SHORT) ?? "";
      if (!scheduled_tasks.some((x) => x.name === name)) scheduled_tasks.push({ name, schedule });
    }

    return {
      ok: true,
      value: {
        name: requiredString(body, "name", MAX_SHORT),
        owner_name: optionalString(body, "owner_name", MAX_SHORT),
        purpose: optionalString(body, "purpose", MAX_PURPOSE),
        business_process: optionalString(body, "business_process", MAX_SHORT),
        team_label: requiredString(body, "team_label", MAX_SHORT),
        show_in_demo: body.show_in_demo === true,
        folder_name: optionalString(body, "folder_name", MAX_SHORT),
        platform: platform as Platform,
        connectors,
        allowed_tools: stringList(body.allowed_tools, "allowed_tools"),
        default_mode: optionalString(body, "default_mode", MAX_SHORT),
        scheduled_tasks,
      },
    };
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message };
    throw err;
  }
}
