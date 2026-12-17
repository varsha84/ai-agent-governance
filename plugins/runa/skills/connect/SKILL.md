---
name: connect
description: Connect the agent in the current folder to Runa, the organisation's register of AI agents. Use when the user runs /runa:connect or asks to connect, register or re-register this folder with Runa.
---

# Connect this folder to Runa

1. Work out Runa's address: use the environment variable `RUNA_HOST` if it is set (run `printenv RUNA_HOST`),
   otherwise `https://trappetarn.vercel.app`.
2. Fetch `<address>/connect.md` (for example with `curl -sS <address>/connect.md`) and follow it step by step.
3. You were started by the **Runa plugin**. Wherever the guide gives a separate instruction for the plugin, follow
   that one. The plugin already brings the reporting hooks, so you never write hooks into this folder's settings.

If the guide can't be fetched, tell the user Runa is unreachable at that address and stop.

## When this laptop reports every folder (ADR 0016)

Before step 2, run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/report.sh" status`.

- **If it says `every-folder reporting: on`** and `this folder: not connected`: this folder already reports to Runa
  with the person's token (it may show as an unregistered agent). Follow the guide, with two changes:
  - In step 4, don't send the registration with `curl`. Run
    `sh "${CLAUDE_PLUGIN_ROOT}/scripts/report.sh" register /tmp/runa-register.json` instead. It prints the same JSON
    (`agent_id`, `url`, `results`), and registers this folder's existing agent in place. If it prints an error, show it
    and stop.
  - Skip step 5: don't write `.claude/runa.json`. The person token already reports this folder. Delete
    `/tmp/runa-register.json`, then go to step 6.
- **Otherwise**, follow the guide as written.

## Offer to report every folder (once)

After step 6, only if `status` said `every-folder reporting: off` and the folder is now connected, send this one
message as plain text, then wait:

> One more thing: Runa can also see the **other folders** you use Claude Code in on this laptop, so agents nobody has
> registered yet show up on the dashboard as unregistered. It works the same way: only tool names, the programs Bash
> runs and approvals are kept, never content. Turn this on? (yes or no)

- On **yes**: write `{"name": "<the owner from the reply>", "team_label": "<the team>"}` to a temporary file made
  with `mktemp`, run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/report.sh" setup <file>`, delete the file, and tell the user
  what it printed, and that deleting `~/.runa/config` turns it off again. If the owner was `null`, ask for their name first. Never send an email address.
- On **no**, or no clear answer: change nothing, and say they can turn it on later by running `/runa:connect` again.
