#!/bin/sh
# Runa plugin hook and helper (ADRs 0013, 0016).
#
# As a hook: forwards one Claude Code hook event (stdin) to Runa. Same request as the per-folder hook in
# apps/web/lib/hook-settings.ts.
# - Folder connected with /runa:connect (.claude/runa.json): sends with that folder's token.
# - Otherwise, if this laptop opted in to reporting every folder (~/.runa/config, ADR 0016): sends with
#   the person's token, naming the folder by a hash of its path (computed here; the path never leaves
#   the laptop). Runa shows a folder nobody registered as an "Unregistered" agent.
# - Otherwise: reads stdin, prints nothing, exits 0.
# - Folder still has the per-folder hooks (settings.local.json mentions /v1/events): does nothing, so
#   events are never reported twice.
# - Always exits 0 and gives up within 2 seconds: Runa can slow an agent down, never stop it.
# - Prints only for SessionStart, and only a successful reply (the policy summary for Claude).
#
# As a helper for the connect skill:
#   report.sh status              is this laptop reporting every folder?
#   report.sh setup <person.json> opt in: sign up ({"name","team_label"}) and save the person token
#   report.sh register <reg.json> register this folder with the person token (PUT /v1/agents/self)

DEFAULT_HOST="https://trappetarn.vercel.app"
dir="${CLAUDE_PROJECT_DIR:-$PWD}"
config="$dir/.claude/runa.json"
person_conf="${RUNA_HOME:-$HOME/.runa}/config"

# runa.json is written by /runa:connect: {"host": "https://…", "agent_id": "…", "token": "tt_…"}
field() {
  tr -d '\n' <"$config" | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p"
}
# ~/.runa/config: "host=…" and "token=tp_…" lines, written by `report.sh setup`.
person() { [ -f "$person_conf" ] && sed -n "s/^$1=//p" "$person_conf" | head -n 1; }
s() { shasum -a 256 2>/dev/null || sha256sum 2>/dev/null; }

# The folder, for person-token requests: its physical path hashed, and its name for the dashboard.
real=$(cd "$dir" 2>/dev/null && pwd -P) || real="$dir"
folder_key=$(printf %s "$real" | s | cut -c1-32)
folder_name=$(basename "$real" | tr -cd 'A-Za-z0-9._ -' | cut -c1-100)

case "$1" in
  status)
    if [ -n "$(person token)" ]; then
      echo "every-folder reporting: on ($(person host))"
    else
      echo "every-folder reporting: off"
    fi
    if [ -f "$config" ]; then echo "this folder: connected (.claude/runa.json)"; else echo "this folder: not connected"; fi
    exit 0
    ;;
  setup)
    [ -f "$2" ] || { echo "runa: no such file: $2" >&2; exit 1; }
    host="${RUNA_HOST:-}"
    [ -z "$host" ] && [ -f "$config" ] && host=$(field host)
    host="${host:-$DEFAULT_HOST}"
    host="${host%/}"
    out=$(curl -sS -m 15 -X POST "$host/v1/people" -H "Content-Type: application/json" --data-binary "@$2") || {
      echo "runa: could not reach $host" >&2
      exit 1
    }
    token=$(printf %s "$out" | sed -n 's/.*"token":"\(tp_[A-Za-z0-9_-]*\)".*/\1/p')
    [ -n "$token" ] || { echo "runa: sign-up failed: $out" >&2; exit 1; }
    (umask 077 && mkdir -p "$(dirname "$person_conf")" && printf "host=%s\ntoken=%s\n" "$host" "$token" >"$person_conf")
    echo "Runa: every folder you work in on this laptop now reports to $host."
    exit 0
    ;;
  register)
    [ -f "$2" ] || { echo "runa: no such file: $2" >&2; exit 1; }
    host=$(person host)
    token=$(person token)
    [ -n "$host" ] && [ -n "$token" ] || { echo "runa: every-folder reporting is off" >&2; exit 1; }
    curl -sS -m 15 -X PUT "$host/v1/agents/self" \
      -H "X-Runa-Token: $token" -H "Content-Type: application/json" \
      -H "X-Runa-Folder: $folder_key" -H "X-Runa-Folder-Name: $folder_name" \
      --data-binary "@$2"
    echo
    exit 0
    ;;
esac

# ---------- Hook ----------

event="$1"
if grep -q '/v1/events' "$dir/.claude/settings.local.json" 2>/dev/null; then
  cat >/dev/null
  exit 0
fi

if [ -f "$config" ]; then
  host=$(field host)
  token=$(field token)
  set --
else
  host=$(person host)
  token=$(person token)
  set -- -H "X-Runa-Folder: $folder_key" -H "X-Runa-Folder-Name: $folder_name"
fi

if [ -z "$host" ] || [ -z "$token" ]; then
  cat >/dev/null
  exit 0
fi

if [ "$event" = "session-start" ]; then
  # ADR 0012: hashes (never content) of the agent's configuration files, as in CONFIG_HASH_SCRIPT in
  # apps/web/lib/hook-settings.ts. Keep the two identical; test/plugin-hook.test.ts compares them.
  d="$dir"
  h(){ if [ -f "$1" ]; then s < "$1" | cut -c1-16; else echo -; fi; }
  hd(){ if [ -d "$1" ]; then (cd "$1" && find . -type f | LC_ALL=C sort | while IFS= read -r f; do printf "%s %s\n" "$f" "$(h "$f")"; done) | s | cut -c1-16; else echo -; fi; }
  c="claude_md=$(h "$d/CLAUDE.md");claude_dir_md=$(h "$d/.claude/CLAUDE.md");settings=$(h "$d/.claude/settings.json");settings_local=$(h "$d/.claude/settings.local.json");mcp_json=$(h "$d/.mcp.json");user_settings=$(h "$HOME/.claude/settings.json");agents_dir=$(hd "$d/.claude/agents");skills_dir=$(hd "$d/.claude/skills");commands_dir=$(hd "$d/.claude/commands")"
  curl -sS -f --connect-timeout 1 -m 2 -X POST "${host%/}/v1/events" \
    -H "X-Runa-Token: $token" -H "Content-Type: application/json" \
    -H "X-Runa-Config: $c" "$@" \
    --data-binary @- 2>/dev/null || true
else
  curl -sS --connect-timeout 1 -m 2 -o /dev/null -X POST "${host%/}/v1/events" \
    -H "X-Runa-Token: $token" -H "Content-Type: application/json" "$@" \
    --data-binary @- 2>/dev/null || true
fi
exit 0
