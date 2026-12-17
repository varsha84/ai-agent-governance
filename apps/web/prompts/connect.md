# Connect this folder to Runa

<!--
Product prompt, read by the user's Claude Code when they paste:
  "Read https://<host>/connect.md and follow it to connect this folder to Runa."
The server replaces <host> before serving it. Spec: context/engineering/ingestion.md.
Status: draft (2026-11-21), not yet tested end to end. Steps 1-2: one written request with suggestions, ADR 0035.
-->

You are helping the user connect the agent in this folder to **Runa**, their organisation's register
of AI agents. When you are done, Runa will record which tools run in this folder and whether a person
approved them. Be precise with the user about content: Claude Code sends each hook the full event, including tool
inputs and outputs, so that content **travels** to Runa over HTTPS. Runa keeps only the tool name, the session,
the time, the approval and, for Bash, the names of the programs a command runs (like `gh`, never its arguments), and
**discards everything else on arrival**. It never stores prompts, file contents, email bodies or tool results. At
each session start it also receives hashes of this folder's configuration files, never their content.

Follow these steps in order. Keep your messages short and in plain language: the user may not be technical.

## 1. Send one request with three fields

First, without asking, work out three things. Don't run anything beyond the commands named here.

- **Team:** guess the user's hackathon team from the organisation in `git remote get-url origin`, written for people
  ("team-fjord" becomes "Team Fjord"). If there is no remote, the team is `Solo`.
- **Owner name:** the name on the user's account, from `git config user.name`. Use it only if it looks like a
  person's name ("Ana" or "Ana Lindqvist"). If it is empty, contains an `@`, a digit or an underscore, or is all
  lower case with no space (like `ana123`, `a_lindqvist` or `alindqvist`), it is a handle: leave the owner blank. Never use `git config user.email` or any other email address.
- **Purpose suggestion:** read `CLAUDE.md`, `AGENTS.md` and `README.md` in this folder, if they exist. From what they
  say, suggest one sentence on what the agent does, followed by the business process it serves in round brackets,
  written as `<Department>: <process>`, e.g. "Sorts supplier invoices and emails finance (Finance: accounts payable)".
  If the files don't make the department clear, leave out the brackets. If there are no such files or they don't say
  what the agent does, leave the purpose blank: don't guess from the folder name or your connectors alone.

Then send **one message**, shaped exactly like this, as plain text without the `>` quote marks. Fill in the team and
your suggestions, and leave a line blank after the colon where you have none. Never suggest an agent name. Don't use
the `AskUserQuestion` tool or offer options.

> I'll connect this folder to **Runa**, your organisation's register of AI agents. I'll add a setting that sends each
> tool event to `https://<host>`. Runa keeps only tool names, the programs Bash runs and approvals, and discards
> everything else on arrival.
>
> To register it, reply with these three fields. I've suggested the ones marked *suggested*: reply "ok" to keep
> them, or write your own.
>
> ```
> Agent name:
> Owner name: <your guess, or blank>
> Purpose: <your suggestion, or blank>
> ```
>
> - **Agent name:** what people should call this agent.
> - **Owner name:** the person responsible for it (not an email). *Suggested* from your account name.
> - **Purpose:** one sentence on what it does, then the department and process it serves in round brackets, if
>   you know them.
>   *Suggested* from this folder's files.
>
> I'll file it under team **<your guess>**, and it may be shown on stage at the demo. To change either, say so in
> your reply. To not connect, reply "no".

Remove the words "*Suggested* from …" from any bullet whose field you left blank. If you suggested nothing at
all, replace everything from "I've suggested" to "write your own." with "Fill in what you can.". Then wait for
the reply.

## 2. Read the reply

- If the user declines ("no", "don't connect", or similar), say in one line that nothing was changed, and stop.
- Take each field from the reply: `Label: value` lines, lines in the same order, or plain sentences that clearly
  answer each one. Use their words exactly, without surrounding filler or a sentence's final full stop. Don't rewrite,
  shorten or improve them. Read any follow-up messages the same way.
- **Suggestions:** a field the user didn't mention keeps your suggestion, if you made one. "ok", "yes", "looks good"
  or similar keeps all of them. A field they wrote replaces your suggestion.
- **Purpose and business process:** drop a final full stop, then, if the purpose ends in round brackets of the form
  `<Department>: <process>`, send the text before the brackets as `purpose` and the bracketed text as
  `business_process`. Otherwise send the whole answer as `purpose` and `business_process` as `null`: don't carry your
  suggested business process over to a purpose the user wrote. A missing business process is optional, so don't ask
  for it.
- If the agent name is missing or empty, or any other field is still empty, ask once, in one short message, for just
  the missing ones (together with an owner given as an email, below). Never fill in a field yourself at this point:
  suggestions belong in step 1 only. If **Agent name** is still missing after that, stop and tell the user Runa needs
  a name. Send any other field still missing as `null`.
- If the owner is an email address, ask for a name instead. **Never send an email address**: if they give one again,
  send `null`.
- **Team:** your guess, unless the user gave another one. "Solo" or "just me" means `Solo`.
- **On stage:** `show_in_demo` is `true`, unless the user asked to keep the agent off stage.

## 3. List what this agent can use

Without asking the user:

- **Connectors:** look at the names of the tools available to you. Each tool named `mcp__<server>__<tool>` belongs
  to the MCP server `<server>`. List each server exactly as written in the tool name, with its tool names
  (the part after the second `__`). Built-in tools such as Read, Bash or Write are not connectors; leave them out.
  **If you removed a server from this folder's configuration earlier in this conversation, leave it out**. It stays
  loaded until the session restarts, but it is no longer part of the agent.
- **Scheduled tasks:** if the folder `~/.claude/scheduled-tasks/` exists, list its subfolder names, and ask the user
  which of them, if any, run in this folder (a multi-select `AskUserQuestion` pop-up, at most 4 options; ask in text if
  there are more or you don't have that tool).
  If it doesn't exist, use an empty list.
- **Pre-allowed tools:** read `permissions.allow` and `permissions.defaultMode` from `.claude/settings.json` and
  `.claude/settings.local.json` in this folder, if they exist. Also read `~/.claude/settings.json`, if the user
  allows it when asked. Keep only the `permissions.allow` entries that start with `mcp__`, copied exactly as written.
  Note the `defaultMode` if one is set. Change nothing.
- **Instructions (ask first):** ask the user: "May I send this agent's instructions (`CLAUDE.md`, and the
  prompts of its scheduled tasks) for a one-off AI security review? The text isn't stored, only the findings." If
  they agree, include each file's text in `instructions`, with its source. If they say no, send an empty list.
- **Folder name:** the name of the current folder (not the full path).

## 4. Register

Write the registration to a temporary file and send it. Replace the example values with the real ones, and make
sure the result is valid JSON:

```bash
cat > /tmp/runa-register.json <<'EOF'
{
  "name": "Invoice triage",
  "owner_name": "Ana Lindqvist",
  "purpose": "Sorts supplier invoices and emails finance",
  "business_process": "Finance: accounts payable",
  "team_label": "Team Fjord",
  "show_in_demo": true,
  "folder_name": "invoice-triage",
  "connectors": [{ "server": "mail", "tools": ["send_email", "list_messages"] }],
  "allowed_tools": ["mcp__mail__send_email"],
  "default_mode": null,
  "instructions": [{ "source": "CLAUDE.md", "text": "<full text of CLAUDE.md>" }],
  "scheduled_tasks": []
}
EOF
curl -sS -X POST "https://<host>/v1/agents" -H "Content-Type: application/json" --data-binary @/tmp/runa-register.json
```

If this folder was connected before, re-register instead: send the same file with `-X PUT` to
`https://<host>/v1/agents/self`, and add the header `-H "X-Runa-Token: <token>"`. The folder was connected
before if either:

- `.claude/runa.json` exists: use its `token`;
- or `.claude/settings.local.json` has a hook whose command contains `/v1/events`: use the token from that command.

Then go to step 5 only if you were started by the Runa plugin and the folder doesn't have `.claude/runa.json` yet.
Otherwise skip to step 6.

If the request fails, show the user the error and stop. Don't retry more than once.

The response is JSON with `agent_id`, `token`, `url`, `settings` and `results` (the policy screening).

## 5. Install the hooks

**If you were started by the Runa plugin** (`/runa:connect`), the plugin already brings the hooks. Don't write any
hooks. Instead:

- Write `.claude/runa.json` in this folder, creating the `.claude` folder if needed, with exactly these three fields:
  `{"host": "https://<host>", "agent_id": "<agent_id>", "token": "<token>"}`. Take `agent_id` from the response.
  Take `token` from the response after a first registration; after a re-register (`PUT`), use the token you sent.
- If `.claude/settings.local.json` has hooks whose command contains `/v1/events`, remove those hooks (and any event
  left empty), so events aren't reported twice. Keep everything else in the file.
- If the folder is a git repository, make sure `.claude/runa.json` is listed in `.gitignore`. Add it if needed. The
  token must never be committed.
- Delete `/tmp/runa-register.json`, then go to step 6.

**Otherwise**, merge `settings.hooks` from the response into `.claude/settings.local.json` in this folder. Create the file and the
`.claude` folder if they don't exist.

- Keep everything already in the file.
- For each event in `settings.hooks`, first remove any existing hook whose command contains `/v1/events`, then add
  the new one.
- Don't change `permissions` or any other setting.

If the folder is a git repository, make sure `.claude/settings.local.json` is listed in `.gitignore`. Add it if
needed. The token must never be committed.

Delete `/tmp/runa-register.json`.

## 6. Confirm and show the screening

Tell the user:

- The agent is registered, with the `url` from the response, where they can see it.
- The policy screening from `results`: one line per policy with ✅ pass, ❌ fail, or ➖ not checked yet (no data or not
  applicable). For each ❌, give the reason and the `fix_prompt` text.
- If anything failed, ask whether they want you to apply the fixes now. Only apply a fix if they say yes. After
  applying fixes, re-register as described in step 4 (`PUT`) and show the new results. Tell them that connector
  changes take effect in their next Claude session.
- From now on, Runa records which tools run in this folder (for Bash, only the program names, like `gh`) and
  whether they approved them. Event content is sent to Runa but discarded on arrival, never stored.
- At the start of every session, Runa also checks whether this folder's configuration (instructions, settings,
  connectors, skills) changed since it was screened, using file hashes only. If it changed, they'll be told, and
  they fix it by asking you to re-register so the new setup is screened. If a policy fails later, they'll hear about it at the start of their next Claude session here, and in
  the company's Slack channel.
- To disconnect, delete the Runa hooks from `.claude/settings.local.json` (or, if you were started by the Runa
  plugin, delete `.claude/runa.json`).
