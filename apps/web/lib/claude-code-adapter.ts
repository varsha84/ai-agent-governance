/**
 * Claude Code adapter (ingestion.md): keeps only the metadata of a hook event and maps it onto
 * the platform-neutral event types. Tool inputs, outputs, transcript paths and everything else
 * are dropped here, right after parsing (SC-S3).
 */
import {
  CONFIG_FILES,
  classifyTool,
  deriveApproval,
  type ConfigFileKey,
  type ConfigSnapshot,
  type NormalizedEvent,
  type RawHookEvent,
} from "@trappetarn/controls";

export interface HookMetadata {
  hook_event_name: string;
  session_id: string;
  tool_name: string | null;
  tool_use_id: string | null;
  permission_mode: string | null;
  /** Last path segment of `cwd`, never the full path. */
  folder_name: string | null;
  /** Bash only: program names from the command, never its arguments (ADR 0009). */
  programs: string[];
}

const MAX_PROGRAMS = 10;
const PROGRAM_RE = /^[A-Za-z0-9._+-]{1,64}$/;
/** Words that start a command but aren't the program it runs, and shell keywords that precede one. */
const PREFIXES = new Set([
  "sudo",
  "env",
  "time",
  "nohup",
  "exec",
  "command",
  "nice",
  "!",
  "if",
  "then",
  "else",
  "elif",
  "do",
  "while",
  "until",
  "fi",
  "done",
  "esac",
]);
/** Options of those prefixes that take a value (`sudo -u postgres psql`). */
const OPTIONS_WITH_VALUE = new Set(["-u", "-g", "-C", "-n"]);
/** A segment starting with one of these is a loop or definition header, not a command. */
const HEADERS = new Set(["for", "case", "select", "function", "in"]);

/**
 * The programs a Bash command runs (`cd x && gh pr list | jq .` gives cd, gh, jq). Only the first word
 * of each command in a chain or pipeline is kept, after dropping quoted text, variable assignments and
 * wrappers like sudo. Everything else in the command, its arguments included, is discarded here.
 */
export function bashPrograms(command: unknown): string[] {
  if (typeof command !== "string" || command === "") return [];
  const text = command
    .slice(0, 20_000)
    .replace(/'[^']*'/g, " ")
    .replace(/"(?:[^"\\]|\\.)*"/g, " ")
    .replace(/\d*>&\d*|&>/g, " ");
  const out: string[] = [];
  for (const segment of text.split(/&&|\|\||[;|&\n(){}`]|\$\(/)) {
    const words = segment.trim().split(/\s+/).filter(Boolean);
    if (words.length > 0 && HEADERS.has(words[0]!)) continue;
    let i = 0;
    while (i < words.length) {
      const w = words[i]!;
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || PREFIXES.has(w)) {
        i += 1;
      } else if (i > 0 && w.startsWith("-")) {
        i += OPTIONS_WITH_VALUE.has(w) ? 2 : 1;
      } else {
        break;
      }
    }
    const first = words[i];
    if (!first) continue;
    const program = first.slice(first.lastIndexOf("/") + 1);
    if (!PROGRAM_RE.test(program) || /^\d+$/.test(program) || program.startsWith("-")) continue;
    if (!out.includes(program)) out.push(program);
    if (out.length >= MAX_PROGRAMS) break;
  }
  return out;
}

const MAX_FIELD = 256;

function field(body: Record<string, unknown>, key: string): string | null {
  const v = body[key];
  if (typeof v !== "string" || !v) return null;
  return v.slice(0, MAX_FIELD);
}

function lastFolder(cwd: unknown): string | null {
  if (typeof cwd !== "string") return null;
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  const last = parts.at(-1);
  return last ? last.slice(0, MAX_FIELD) : null;
}

/** Returns the kept fields, or null if the body isn't a hook event (no event name or session). */
export function extractHookMetadata(parsed: unknown): HookMetadata | null {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const body = parsed as Record<string, unknown>;
  const hook_event_name = field(body, "hook_event_name");
  const session_id = field(body, "session_id");
  if (!hook_event_name || !session_id) return null;
  return {
    hook_event_name,
    session_id,
    tool_name: field(body, "tool_name"),
    tool_use_id: field(body, "tool_use_id"),
    permission_mode: field(body, "permission_mode"),
    folder_name: lastFolder(body.cwd),
    programs:
      body.tool_name === "Bash" && typeof body.tool_input === "object" && body.tool_input !== null
        ? bashPrograms((body.tool_input as Record<string, unknown>).command)
        : [],
  };
}

type NewEvent = Omit<NormalizedEvent, "id" | "occurred_at">;

/**
 * Maps one stored raw event to a normalized event, or null when it stays raw only
 * (PreToolUse, PermissionDenied, unknown events, tool events without a tool name).
 * `sessionEvents` are all raw events of the session in arrival order, including `raw`.
 */
export function normalizeHookEvent(
  raw: RawHookEvent,
  sessionEvents: RawHookEvent[],
): NewEvent | null {
  const base = {
    agent_id: raw.agent_id,
    session_id: raw.session_id,
    reported_by: "harness" as const,
  };
  const none = {
    tool_name: null,
    connector: null,
    tool_class: null,
    approval: null,
    programs: [] as string[],
  };
  switch (raw.hook_event) {
    case "SessionStart":
      return { ...base, ...none, type: "session_start" };
    case "SessionEnd":
      return { ...base, ...none, type: "session_end" };
    case "PermissionRequest": {
      if (!raw.tool_name) return null;
      const { tool_class, connector } = classifyTool(raw.tool_name);
      return {
        ...base,
        type: "permission_request",
        tool_name: raw.tool_name,
        connector,
        tool_class,
        approval: null,
        programs: raw.programs,
      };
    }
    case "PostToolUse": {
      if (!raw.tool_name) return null;
      const { tool_class, connector } = classifyTool(raw.tool_name);
      const approval = deriveApproval(sessionEvents, raw);
      return {
        ...base,
        type: "tool_run",
        tool_name: raw.tool_name,
        connector,
        tool_class,
        approval,
        programs: raw.programs,
      };
    }
    default:
      return null;
  }
}

/** The header the SessionStart hook sends configuration hashes in (ADR 0012). */
export const CONFIG_HEADER = "x-runa-config";

/**
 * Parses `claude_md=<hash>;settings=-;...` into hashes per known file ("-" = file missing). Unknown
 * keys and malformed values are dropped, so the stored snapshot holds only fixed keys and hex hashes.
 */
export function parseConfigHeader(value: string | null): ConfigSnapshot["files"] | null {
  if (!value || value.length > 2000) return null;
  const files: ConfigSnapshot["files"] = {};
  for (const part of value.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const hash = part
      .slice(eq + 1)
      .trim()
      .toLowerCase();
    if (!Object.hasOwn(CONFIG_FILES, key)) continue;
    if (hash === "-") files[key as ConfigFileKey] = null;
    else if (/^[0-9a-f]{8,64}$/.test(hash)) files[key as ConfigFileKey] = hash;
  }
  return Object.keys(files).length > 0 ? files : null;
}
