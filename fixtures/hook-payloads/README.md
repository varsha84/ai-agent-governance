# Recorded Claude Code hook payloads

Real hook events from the hooks spike (2026-11-21, Claude Code in VS Code on macOS), used as test fixtures.

- `spike-2026-11-21.jsonl`: one session. Auto mode (Bash and Write run without prompts), then default mode: an
  approved Write, a denied Bash (no `PostToolUse` follows) and another approved Write.
- **Anonymised:** the username and paths are replaced with `/Users/demo/runa`. The content fields (`tool_input`,
  `tool_response`, `transcript_path`, `permission_suggestions`) keep the real shapes Claude Code sent, but with
  placeholder values that carry the marker `CANARY-7f3a`. The ingest test checks the marker never reaches the database. Everything else is as Claude Code sent it, including fields
  the docs don't list (`prompt_id`, `effort`, `duration_ms`, `scratchpad_dir`, `permission_suggestions`).
- `permission_suggestions` can contain command text (`ruleContent`), which is why ingest keeps only an allow-list
  of fields.
