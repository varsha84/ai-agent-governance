/**
 * Tool classification and risk tier (ingestion.md, "Tool classification"; architecture.md, "Risk tier").
 */
import type { ActionLevel, Connector, RiskTier, ToolClass } from "./types";

const LOCAL_WRITE_TOOLS = new Set(["Bash", "Write", "Edit", "NotebookEdit", "MultiEdit"]);

const READ_PREFIX = /^(get|list|search|read|fetch|find|query)/i;

/** True when an MCP tool name starts with a read-like verb ("list_messages", "getEvents", "search"). */
export function isReadLikeToolName(tool: string): boolean {
  const m = READ_PREFIX.exec(tool);
  if (!m) return false;
  const next = tool.charAt(m[0].length);
  // "getaway" or "readme" are not reads: the verb must end the name or be followed by a separator or capital.
  return next === "" || !/[a-z]/.test(next);
}

/**
 * Splits `mcp__<server>__<tool>`. The server may contain underscores (e.g. `claude_ai_Gmail`),
 * so the tool is whatever follows the LAST `__`. `mcp__<server>` alone (a whole-server permission
 * entry) gives tool null; `mcp__<server>__*` gives tool "*".
 */
export function parseMcpName(name: string): { server: string; tool: string | null } | null {
  if (!name.startsWith("mcp__")) return null;
  const rest = name.slice("mcp__".length);
  if (rest === "") return null;
  const cut = rest.lastIndexOf("__");
  if (cut <= 0) return { server: rest, tool: null };
  const tool = rest.slice(cut + 2);
  return { server: rest.slice(0, cut), tool: tool === "" ? null : tool };
}

export function classifyTool(toolName: string): {
  tool_class: ToolClass;
  connector: string | null;
} {
  const mcp = parseMcpName(toolName);
  if (mcp) {
    const readLike = mcp.tool !== null && mcp.tool !== "*" && isReadLikeToolName(mcp.tool);
    return { tool_class: readLike ? "external_read" : "external_write", connector: mcp.server };
  }
  if (LOCAL_WRITE_TOOLS.has(toolName)) return { tool_class: "local_write", connector: null };
  return { tool_class: "internal", connector: null };
}

/** The full tool name of a registered connector's tool. */
export function mcpToolName(server: string, tool: string): string {
  return `mcp__${server}__${tool}`;
}

/** Risk tier: high if any external or local write tool is configured or used. */
export function riskTier(connectors: Connector[], usedToolNames: string[]): RiskTier {
  const configuredWrite = connectors.some((c) =>
    c.tools.some((t) => classifyTool(mcpToolName(c.server, t)).tool_class === "external_write"),
  );
  if (configuredWrite) return "high";
  const usedWrite = usedToolNames.some((name) => {
    const cls = classifyTool(name).tool_class;
    return cls === "external_write" || cls === "local_write";
  });
  return usedWrite ? "high" : "low";
}

// ---------- Action levels (ADR 0011) ----------

const LEVEL_RANK: Record<ActionLevel, number> = { low: 0, medium: 1, high: 2 };

/**
 * The level an action has when the governance team set none. It keeps the hackathon's first rule:
 * external writes need a human (high), local writes are reviewed afterwards (medium), reads run freely.
 */
export function defaultActionLevel(toolClass: ToolClass): ActionLevel {
  switch (toolClass) {
    case "external_write":
      return "high";
    case "local_write":
      return "medium";
    default:
      return "low";
  }
}

/** The pattern a program run through Bash is set by: `Bash:gh`. */
export function bashPattern(program: string): string {
  return `Bash:${program}`;
}

/** Whether a pattern is one the Testing tab and API accept (see ActionLevelSetting). */
export function isValidActionPattern(pattern: string): boolean {
  if (pattern.length === 0 || pattern.length > 200) return false;
  if (/^Bash:[A-Za-z0-9._+-]{1,64}$/.test(pattern)) return true;
  const mcp = parseMcpName(pattern);
  if (mcp) return mcp.tool !== null && /^[A-Za-z0-9_.*-]+$/.test(mcp.tool);
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(pattern);
}

export interface ResolvedLevel {
  level: ActionLevel;
  /** The pattern that set it, or null when it is the default. */
  pattern: string | null;
}

/**
 * The level of one run: an exact tool override first, then a whole-server override, then the default.
 * A Bash run takes the highest level of its programs' overrides, and Bash's own level otherwise.
 */
export function resolveActionLevel(
  toolName: string,
  programs: string[],
  overrides: Record<string, ActionLevel> | undefined,
  /** The class the event was stored with. Self-reported platforms state it; otherwise it's derived. */
  toolClass?: ToolClass | null,
): ResolvedLevel {
  const o = overrides ?? {};
  if (toolName === "Bash" && programs.length > 0) {
    let best: ResolvedLevel | null = null;
    for (const program of programs) {
      const level = o[bashPattern(program)];
      if (level && (!best || LEVEL_RANK[level] > LEVEL_RANK[best.level])) {
        best = { level, pattern: bashPattern(program) };
      }
    }
    if (best) return best;
  }
  if (o[toolName]) return { level: o[toolName]!, pattern: toolName };
  const mcp = parseMcpName(toolName);
  if (mcp) {
    const wildcard = `mcp__${mcp.server}__*`;
    if (o[wildcard]) return { level: o[wildcard]!, pattern: wildcard };
  }
  return {
    level: defaultActionLevel(toolClass ?? classifyTool(toolName).tool_class),
    pattern: null,
  };
}

/** Splits an action name as listed on the dashboard: `Bash:gh` is the Bash tool running gh. */
export function parseActionName(name: string): { tool: string; programs: string[] } {
  return name.startsWith("Bash:")
    ? { tool: "Bash", programs: [name.slice("Bash:".length)] }
    : { tool: name, programs: [] };
}

// ---------- Permission types (Overview, "What permissions do agents have") ----------

/**
 * What a connector tool lets an agent do, in the words a governance team uses. Read from the tool's
 * leading verb, like the tool class: `list_messages` reads, `send_email` sends, `delete_row` deletes.
 * `full` is a whole-server grant (`*`), which allows everything the server offers.
 */
export const PERMISSION_TYPES = ["read", "write", "send", "approve", "delete", "full"] as const;
export type PermissionType = (typeof PERMISSION_TYPES)[number];

const SEND_VERB = /^(send|post|reply|share|publish|forward|email|notify|message|invite|tweet)/i;
const APPROVE_VERB = /^(approve|reject|sign|pay|transfer|refund|grant|authori[sz]e)/i;
const DELETE_VERB =
  /^(delete|remove|trash|purge|destroy|drop|erase|wipe|disable|deactivate|revoke|terminate|cancel)/i;

/** True when the verb ends the name or is followed by a separator or capital ("sendEmail", not "sender"). */
function startsWithVerb(tool: string, verb: RegExp): boolean {
  const m = verb.exec(tool);
  if (!m) return false;
  const next = tool.charAt(m[0].length);
  return next === "" || !/[a-z]/.test(next);
}

/** The permission one connector tool gives. Anything that is not a read, send, approve or delete writes. */
export function permissionOf(tool: string): PermissionType {
  if (tool === "*") return "full";
  if (isReadLikeToolName(tool)) return "read";
  if (startsWithVerb(tool, DELETE_VERB)) return "delete";
  if (startsWithVerb(tool, SEND_VERB)) return "send";
  if (startsWithVerb(tool, APPROVE_VERB)) return "approve";
  return "write";
}

/** Every permission type an agent's configured connectors give, in PERMISSION_TYPES order. */
export function permissionTypes(connectors: Pick<Connector, "tools">[]): PermissionType[] {
  const found = new Set(connectors.flatMap((c) => c.tools.map(permissionOf)));
  return PERMISSION_TYPES.filter((p) => found.has(p));
}
