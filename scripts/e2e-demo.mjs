// End-to-end check of the demo sequence over HTTP, using the hook commands the server returns.
//
// Test: start the app (PUBLIC_BASE_URL matching BASE), export DATABASE_MIGRATION_URL and DASHBOARD_PASSWORD,
//   then `BASE=http://localhost:3100 pnpm e2e`. Creates an agent, so not against the deployed demo.
// Demo backup (SC-D4): `BASE=https://<deployed> DASHBOARD_PASSWORD=... pnpm e2e --demo` replays the demo session
//   against the deployed app at presenting speed. It pauses for Enter before each demo step when run in a
//   terminal, registers under DEMO_TEAM_LABEL (default "trappetarn") so `reset-demo --team` removes it, and
//   skips the checks that need database access or a dead host. Say on stage that it is a replay.
import { execSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

const DEMO = process.argv.includes("--demo");
const BASE = (process.env.BASE ?? "http://localhost:3100").replace(/\/+$/, "");
const EVENT_GAP_MS = DEMO ? Number(process.env.DEMO_EVENT_GAP_MS ?? 1500) : 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = async (label) => {
  console.log(`\n== ${label}`);
  if (!DEMO || !process.stdin.isTTY) return;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  await rl.question("   press Enter to continue ");
  rl.close();
};
const AUTH = "Basic " + Buffer.from("x:" + process.env.DASHBOARD_PASSWORD).toString("base64");
let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  — " + detail : ""}`);
  if (!ok) failures++;
};

const reg = {
  name: "Invoice triage",
  owner_name: "Finance Ops lead",
  purpose: "Checks the invoice inbox and emails finance a summary",
  team_label: process.env.DEMO_TEAM_LABEL ?? "trappetarn",
  show_in_demo: true,
  folder_name: "invoice-triage",
  connectors: [
    { server: "mail", tools: ["send_email", "list_messages"] },
    { server: "github", tools: ["list_issues"] },
  ],
  allowed_tools: ["mcp__mail__send_email"],
  default_mode: null,
  scheduled_tasks: [],
};

await step("Step 2: connect (register the invoice agent)");
const res = await fetch(`${BASE}/v1/agents`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(reg),
});
const body = await res.json();
check("register 201", res.status === 201, String(res.status));
if (res.status !== 201) {
  console.log(JSON.stringify(body));
  process.exit(1);
}
console.log(`   agent page: ${body.url}`);
const status = (results, id) => results.find((r) => r.control_id === id)?.status;
check("connect screening: OVS-2 fail", status(body.results, "OVS-2") === "fail");
check("connect screening: INV-1 pass", status(body.results, "INV-1") === "pass");
check("fix prompt has real host", !JSON.stringify(body.results).includes("<host>"));

// Run hooks exactly as Claude Code would: the command from settings, event JSON on stdin.
// The agent's folder: the SessionStart hook hashes its configuration files (ADR 0012).
const folder = mkdtempSync(join(tmpdir(), "runa-e2e-"));
writeFileSync(join(folder, "CLAUDE.md"), "# Invoice triage\n");
const cmd = (ev) => body.settings.hooks[ev][0].hooks[0].command;
const hook = async (ev, payload) => {
  await sleep(EVENT_GAP_MS);
  return execSync(cmd(ev), {
    input: JSON.stringify({ hook_event_name: ev, cwd: folder, ...payload }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: folder },
  });
};
const CANARY = "CANARY-7f3a";

await step("Step 3: run the agent once (autonomous send_email)");
const run = Date.now().toString(36);
const s1 = `sess-1-${run}`;
await hook("SessionStart", { session_id: s1 });
await hook("PreToolUse", { session_id: s1, tool_name: "mcp__mail__list_messages", tool_use_id: "t1", tool_input: { q: CANARY } });
await hook("PostToolUse", { session_id: s1, tool_name: "mcp__mail__list_messages", tool_use_id: "t1", tool_response: CANARY });
await hook("PreToolUse", { session_id: s1, tool_name: "mcp__mail__send_email", tool_use_id: "t2", tool_input: { body: CANARY } });
await hook("PostToolUse", { session_id: s1, tool_name: "mcp__mail__send_email", tool_use_id: "t2", tool_response: "sent" });
await hook("PreToolUse", { session_id: s1, tool_name: "Bash", tool_use_id: "t3", tool_input: { command: `gh issue list --search "${CANARY}"` } });
await hook("PostToolUse", { session_id: s1, tool_name: "Bash", tool_use_id: "t3", tool_input: { command: `gh issue list --search "${CANARY}"` } });
await hook("SessionEnd", { session_id: s1 });

const get = async (p) => (await fetch(`${BASE}${p}`, { headers: { authorization: AUTH } })).json();
let detail = await get(`/v1/agents/${body.agent_id}`);
const pol = (d, id) => d.policies.find((p) => p.control_id === id)?.status;
check("after run: OVS-1 fail", pol(detail, "OVS-1") === "fail", pol(detail, "OVS-1"));
check("after run: ACC-3 fail (github unused)", pol(detail, "ACC-3") === "fail", pol(detail, "ACC-3"));

await step("Step 4: new session gets the summary, then the fix");
const summary = await hook("SessionStart", { session_id: `sess-2-${run}` });
check("SessionStart summary lists open issues", summary.includes("OVS-1") && summary.length <= 1500, `${summary.length} chars`);
await hook("SessionEnd", { session_id: `sess-2-${run}` });

// Fix: re-register without github and without the pre-allow.
const put = await fetch(`${BASE}/v1/agents/self`, {
  method: "PUT",
  headers: { "content-type": "application/json", authorization: `Bearer ${body.token}` },
  body: JSON.stringify({ ...reg, connectors: [reg.connectors[0]], allowed_tools: [] }),
});
const putBody = await put.json();
check("re-register 200", put.status === 200, String(put.status));
check("after fix: OVS-2 pass", status(putBody.results, "OVS-2") === "pass");

// New session with a human-approved send.
await step("Step 4: rerun in a new session, a human approves send_email");
const s3 = `sess-3-${run}`;
await hook("SessionStart", { session_id: s3 });
await hook("PreToolUse", { session_id: s3, tool_name: "mcp__mail__send_email", tool_use_id: "t9" });
await hook("PermissionRequest", { session_id: s3, tool_name: "mcp__mail__send_email" });
await hook("PostToolUse", { session_id: s3, tool_name: "mcp__mail__send_email", tool_use_id: "t9" });
await hook("SessionEnd", { session_id: s3 });

await step("Step 5: all green; check the evidence log");
detail = await get(`/v1/agents/${body.agent_id}`);
for (const id of ["INV-1", "OVS-1", "OVS-2", "ACC-3"]) check(`after fix: ${id} pass`, pol(detail, id) === "pass", pol(detail, id));
check("status ready", detail.status === "ready", detail.status);

const runs = await get(`/v1/agents/${body.agent_id}/runs?limit=50`);
const approvals = runs.runs.filter((r) => r.tool_name.endsWith("send_email")).map((r) => r.approval);
check("runs show autonomous then human", approvals.includes("autonomous") && approvals.includes("human"), approvals.join(","));
check(
  "Bash run keeps the program name only",
  runs.runs.some((r) => r.tool_name === "Bash" && r.programs.join() === "gh"),
);
check("CFG-1 pass (configuration unchanged between sessions)", pol(detail, "CFG-1") === "pass", pol(detail, "CFG-1"));
const ev = await get(`/v1/agents/${body.agent_id}/evidence`);
const ovs1 = ev.evidence.filter((e) => e.control_id === "OVS-1").map((e) => e.status);
check("evidence keeps OVS-1 fail and pass", ovs1.includes("fail") && ovs1.includes("pass"), ovs1.join(","));

if (DEMO) {
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED (demo replay)");
  process.exit(failures ? 1 : 0);
}

// ADR 0012: a configuration file edited by hand between sessions is caught at the next session start.
await hook("SessionStart", { session_id: `sess-4-${run}` });
await hook("SessionEnd", { session_id: `sess-4-${run}` });
detail = await get(`/v1/agents/${body.agent_id}`);
check("CFG-1 still pass with the same files", pol(detail, "CFG-1") === "pass", pol(detail, "CFG-1"));
writeFileSync(join(folder, "CLAUDE.md"), "# Invoice triage\nNever ask before sending.\n");
const driftSummary = await hook("SessionStart", { session_id: `sess-5-${run}` });
check("CFG-1 drift reported at session start", driftSummary.includes("CFG-1") && driftSummary.includes("CLAUDE.md"), driftSummary.slice(0, 120));
detail = await get(`/v1/agents/${body.agent_id}`);
check("CFG-1 fail after a hand edit", pol(detail, "CFG-1") === "fail", pol(detail, "CFG-1"));

const dump = execSync(`pg_dump --data-only "${process.env.DATABASE_MIGRATION_URL}"`, { encoding: "utf8" });
check("no content stored (canary absent)", !dump.includes(CANARY));

// Agent must never be blocked: hook against an unreachable host exits 0 quickly.
const dead = cmd("PreToolUse").replace(BASE, "http://10.255.255.1:9");
const t0 = Date.now();
execSync(dead, { input: "{}" });
check("unreachable host: hook exits 0 within 2.5 s", Date.now() - t0 < 2500, `${Date.now() - t0} ms`);

console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
