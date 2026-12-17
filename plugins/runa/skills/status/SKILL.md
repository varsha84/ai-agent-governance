---
name: status
description: Say whether the current folder is connected to Runa and link to its agent page. Use when the user runs /runa:status or asks if this agent is connected to Runa.
---

# Is this folder connected to Runa?

Read `.claude/runa.json` in the current folder. Never print the token.

- **If it exists** and has `host` and `agent_id`: say the folder is connected and reporting to Runa, and give the
  link `<host>/agents/<agent_id>`, where the user can see its policy results.
- **If `.claude/settings.local.json` has a hook whose command contains `/v1/events`** instead: the folder was connected
  with the copy-paste sentence, not the plugin. It is connected and reporting; `/runa:connect` would move it to the
  plugin.
- **Otherwise**: the folder isn't connected. Suggest `/runa:connect`.

Then run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/report.sh" status`. If it says `every-folder reporting: on`, add one line:
every folder on this laptop reports to Runa, so a folder that isn't connected shows on the dashboard as an
unregistered agent until someone runs `/runa:connect` in it (ADR 0016). Deleting `~/.runa/config` turns that off.

Keep the answer to two or three lines.
