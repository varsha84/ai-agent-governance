import type { HookCommand, HookMatcherGroup, HookSettings } from "@trappetarn/controls";
import { publicBaseUrl } from "./config";

/** Double-quote a value for a POSIX shell, escaping the characters that are special inside "...". */
function shellQuote(value: string): string {
  return `"${value.replace(/["\\$`]/g, "\\$&")}"`;
}

/**
 * The hook command, "<SEND>" in ingestion.md. Always exits 0 (`|| true`) and prints nothing, except
 * for SessionStart: there `-o /dev/null` is replaced by `-f`, so the server's reply reaches Claude's
 * context but an error response (401, 429, 5xx, a proxy page) prints nothing.
 */
export function sendCommand(token: string, sessionStart: boolean): string {
  const url = `${publicBaseUrl()}/v1/events`;
  return [
    "curl -sS",
    ...(sessionStart ? ["-f"] : []),
    "--connect-timeout 1 -m 2",
    ...(sessionStart ? [] : ["-o /dev/null"]),
    `-X POST ${shellQuote(url)}`,
    `-H ${shellQuote(`X-Runa-Token: ${token}`)}`,
    `-H "Content-Type: application/json"`,
    ...(sessionStart ? ['-H "X-Runa-Config: $c"'] : []),
    "--data-binary @- || true",
  ].join(" ");
}

/**
 * ADR 0012: shell that hashes the agent's configuration files at every session start, into
 * `$c` as `claude_md=<16 hex>;settings=-;...` ("-" = missing). Only hashes leave the laptop, never
 * content. A directory's hash covers its file names and their hashes. Works with shasum (macOS) or
 * sha256sum (Linux, Git Bash on Windows); without either, the values are empty and the server drops them.
 */
export const CONFIG_HASH_SCRIPT = [
  'd="${CLAUDE_PROJECT_DIR:-.}"',
  "s(){ shasum -a 256 2>/dev/null || sha256sum 2>/dev/null; }",
  'h(){ if [ -f "$1" ]; then s < "$1" | cut -c1-16; else echo -; fi; }',
  'hd(){ if [ -d "$1" ]; then (cd "$1" && find . -type f | LC_ALL=C sort | while IFS= read -r f; do printf "%s %s\\n" "$f" "$(h "$f")"; done) | s | cut -c1-16; else echo -; fi; }',
  'c="claude_md=$(h "$d/CLAUDE.md");claude_dir_md=$(h "$d/.claude/CLAUDE.md");settings=$(h "$d/.claude/settings.json");settings_local=$(h "$d/.claude/settings.local.json");mcp_json=$(h "$d/.mcp.json");user_settings=$(h "$HOME/.claude/settings.json");agents_dir=$(hd "$d/.claude/agents");skills_dir=$(hd "$d/.claude/skills");commands_dir=$(hd "$d/.claude/commands")"',
].join("; ");

function group(command: string, matcher?: string): HookMatcherGroup[] {
  const hook: HookCommand = { type: "command", command, timeout: 3 };
  return [matcher === undefined ? { hooks: [hook] } : { matcher, hooks: [hook] }];
}

/** The `settings` object returned at registration and merged into .claude/settings.local.json. */
export function hookSettings(token: string): HookSettings {
  const send = sendCommand(token, false);
  return {
    hooks: {
      SessionStart: group(`${CONFIG_HASH_SCRIPT}; ${sendCommand(token, true)}`),
      PreToolUse: group(send, "*"),
      PermissionRequest: group(send, "*"),
      PermissionDenied: group(send, "*"),
      PostToolUse: group(send, "*"),
      SessionEnd: group(send),
    },
  };
}
