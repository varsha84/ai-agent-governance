/**
 * The monitoring model over the API (ADRs 0009–0012), against the test database:
 * business process, Bash programs, configuration snapshots (CFG-1), action levels and testing types.
 */
import { afterAll, beforeEach, expect, it } from "vitest";
import type {
  ActionLevelListResponse,
  ActionLevelUpdateResponse,
  AgentDetail,
  RegisterResponse,
  TestingListResponse,
  TestingUpdateResponse,
  ToolRunView,
} from "@trappetarn/controls";
import * as actionLevelsRoute from "@/app/v1/action-levels/route";
import * as agentRoute from "@/app/v1/agents/[id]/route";
import * as agentsRoute from "@/app/v1/agents/route";
import * as selfRoute from "@/app/v1/agents/self/route";
import * as runsRoute from "@/app/v1/agents/[id]/runs/route";
import * as eventsRoute from "@/app/v1/events/route";
import * as testingRoute from "@/app/v1/testing/route";
import { sql } from "@/lib/db";
import { eventLimiter, registrationLimiter } from "@/lib/rate-limit";
import {
  DASHBOARD_AUTH,
  closeDbAfterAll,
  columnsContaining,
  dashboardGet,
  describeDb,
  freshIp,
  hookEvent,
  jsonRequest,
  params,
  registration,
} from "./helpers";

closeDbAfterAll();

const CANARY = "CANARY-7f3a";
const CONFIG_A = "claude_md=1111111111111111;settings=2222222222222222;mcp_json=-";
const CONFIG_B = "claude_md=1111111111111111;settings=3333333333333333;mcp_json=-";

async function register(overrides: Record<string, unknown> = {}): Promise<RegisterResponse> {
  const res = await agentsRoute.POST(
    jsonRequest("POST", "/v1/agents", registration(overrides), { "x-forwarded-for": freshIp() }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as RegisterResponse;
}

async function send(token: string, event: Record<string, unknown>, config?: string) {
  const res = await eventsRoute.POST(
    hookEvent(token, event, config ? { "X-Runa-Config": config } : {}),
  );
  expect([200, 202]).toContain(res.status);
  return res;
}

/** One session: start (with config hashes), the given tool runs, end. Returns the start's reply. */
async function session(
  token: string,
  id: string,
  config: string | undefined,
  runs: { tool: string; input?: Record<string, unknown>; approved?: boolean }[] = [],
): Promise<string> {
  const base = { session_id: id, cwd: "/home/ana/work/invoice-triage" };
  const start = await send(token, { ...base, hook_event_name: "SessionStart" }, config);
  const summary = await start.text();
  let n = 0;
  for (const r of runs) {
    const tool_use_id = `${id}-t${++n}`;
    const tool = { ...base, tool_name: r.tool, tool_use_id, tool_input: r.input ?? {} };
    await send(token, { ...tool, hook_event_name: "PreToolUse" });
    if (r.approved) await send(token, { ...tool, hook_event_name: "PermissionRequest" });
    await send(token, { ...tool, hook_event_name: "PostToolUse", tool_response: {} });
  }
  await send(token, { ...base, hook_event_name: "SessionEnd" });
  return summary;
}

async function detail(id: string): Promise<AgentDetail> {
  return (await agentRoute.GET(dashboardGet(`/v1/agents/${id}`), params({ id }))).json();
}

function policy(d: AgentDetail, id: string) {
  return d.policies.find((p) => p.control_id === id)!;
}

function putLevel(body: unknown) {
  return actionLevelsRoute.PUT(
    jsonRequest("PUT", "/v1/action-levels", body, { Authorization: DASHBOARD_AUTH }),
  );
}

function putTesting(body: unknown, auth: string | null = DASHBOARD_AUTH) {
  return testingRoute.PUT(
    jsonRequest("PUT", "/v1/testing", body, auth ? { Authorization: auth } : {}),
  );
}

describeDb("Monitoring model API (ADRs 0009–0012)", () => {
  beforeEach(() => {
    registrationLimiter.reset();
    eventLimiter.reset();
  });

  afterAll(async () => {
    // Global settings: leave them at their defaults for the other test files.
    await putTesting({ testing_type: "static", enabled: true, changed_by: "test reset" });
    await putTesting({ testing_type: "runtime", enabled: true, changed_by: "test reset" });
    for (const pattern of ["Bash:gh", "mcp__mail__*", "mcp__mail__send_email"]) {
      await putLevel({ pattern, level: "default", changed_by: "test reset" });
    }
  });

  it("stores the business process and shows it on the agent page", async () => {
    const reg = await register({ business_process: "Finance: accounts payable" });
    expect((await detail(reg.agent_id)).business_process).toBe("Finance: accounts payable");
  });

  it("keeps Bash program names, never the command", async () => {
    const reg = await register({ allowed_tools: [] });
    await session(reg.token, `bash-${reg.agent_id}`, undefined, [
      { tool: "Bash", input: { command: `gh issue create --body "${CANARY}" && psql -c 'x'` } },
    ]);
    const runs = (await (
      await runsRoute.GET(
        dashboardGet(`/v1/agents/${reg.agent_id}/runs`),
        params({ id: reg.agent_id }),
      )
    ).json()) as { runs: ToolRunView[] };
    expect(runs.runs[0]).toMatchObject({
      tool_name: "Bash",
      programs: ["gh", "psql"],
      level: "medium",
    });
    const d = await detail(reg.agent_id);
    expect(d.actions.map((a) => a.name)).toEqual(
      expect.arrayContaining(["Bash:gh", "Bash:psql", "mcp__mail__send_email"]),
    );
    expect(await columnsContaining(CANARY)).toEqual([]);
  });

  it("CFG-1: same hashes pass, a changed file fails in that session's summary, re-registering resets", async () => {
    const reg = await register({ allowed_tools: [] });
    expect(policy(await detail(reg.agent_id), "CFG-1").status).toBe("not_applicable");

    await session(reg.token, `cfg1-${reg.agent_id}`, CONFIG_A);
    await session(reg.token, `cfg2-${reg.agent_id}`, CONFIG_A);
    let d = await detail(reg.agent_id);
    expect(policy(d, "CFG-1")).toMatchObject({
      status: "pass",
      reason: "Configuration unchanged since it was screened",
    });
    expect(d.config_checked_at).not.toBeNull();

    // Someone edits .claude/settings.json by hand: the next session start reports it straight away.
    const summary = await session(reg.token, `cfg3-${reg.agent_id}`, CONFIG_B);
    expect(summary).toContain(
      "CFG-1 Configuration matches what was screened: Configuration changed since it was screened: .claude/settings.json",
    );
    d = await detail(reg.agent_id);
    expect(policy(d, "CFG-1").status).toBe("fail");

    // Re-registering screens the new setup; the next snapshot is the new baseline.
    const put = await selfRoute.PUT(
      jsonRequest("PUT", "/v1/agents/self", registration({ allowed_tools: [] }), {
        Authorization: `Bearer ${reg.token}`,
      }),
    );
    expect(put.status).toBe(200);
    expect(policy(await detail(reg.agent_id), "CFG-1").status).toBe("not_applicable");
    await session(reg.token, `cfg4-${reg.agent_id}`, CONFIG_B);
    expect(policy(await detail(reg.agent_id), "CFG-1").status).toBe("pass");
  });

  it("CFG-1: a connector used but never registered fails without any snapshot", async () => {
    const reg = await register({ allowed_tools: [] });
    await session(reg.token, `unreg-${reg.agent_id}`, undefined, [
      { tool: "mcp__github__get_file_contents" },
    ]);
    expect(policy(await detail(reg.agent_id), "CFG-1")).toMatchObject({
      status: "fail",
      reason: "github connector was used but never registered",
    });
  });

  it("action levels: raising Bash:gh to high fails OVS-1, with grc evidence; default restores", async () => {
    const reg = await register({ allowed_tools: [] });
    await session(reg.token, `lvl-${reg.agent_id}`, undefined, [
      { tool: "Bash", input: { command: "gh pr merge 12" } },
    ]);
    expect(policy(await detail(reg.agent_id), "OVS-1").status).toBe("not_applicable");

    const res = await putLevel({ pattern: "Bash:gh", level: "high", changed_by: "Lisa" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ActionLevelUpdateResponse;
    expect(body.action).toMatchObject({
      pattern: "Bash:gh",
      level: "high",
      default_level: "medium",
      overridden: true,
      changed_by: "Lisa",
    });
    expect(body.agents_rescreened).toBeGreaterThan(0);
    expect(policy(await detail(reg.agent_id), "OVS-1")).toMatchObject({
      status: "fail",
      reason: "Bash:gh ran 1 time without human approval in its latest session",
    });
    const [row] = await sql()`select sources, policy_params from evidence
      where agent_id = ${reg.agent_id} and control_id = 'OVS-1' order by evaluated_at desc limit 1`;
    expect(row.sources).toContain("grc");
    expect(JSON.parse(row.policy_params.action_levels as string)).toMatchObject({
      "Bash:gh": "high",
    });

    const list = (await (
      await actionLevelsRoute.GET(dashboardGet("/v1/action-levels"))
    ).json()) as ActionLevelListResponse;
    expect(list.actions.find((a) => a.pattern === "Bash:gh")?.level).toBe("high");

    await putLevel({ pattern: "Bash:gh", level: "default", changed_by: "Lisa" });
    expect(policy(await detail(reg.agent_id), "OVS-1").status).toBe("not_applicable");
  });

  it("action levels: lowering send_email to medium makes a pre-allowed send pass OVS-2", async () => {
    const reg = await register(); // pre-allows mcp__mail__send_email
    expect(policy(await detail(reg.agent_id), "OVS-2").status).toBe("fail");
    await putLevel({ pattern: "mcp__mail__*", level: "medium", changed_by: "Lisa" });
    expect(policy(await detail(reg.agent_id), "OVS-2").status).toBe("pass");
    // An exact tool override beats the server-wide one.
    await putLevel({ pattern: "mcp__mail__send_email", level: "high", changed_by: "Lisa" });
    expect(policy(await detail(reg.agent_id), "OVS-2").status).toBe("fail");
    await putLevel({ pattern: "mcp__mail__send_email", level: "default", changed_by: "Lisa" });
    await putLevel({ pattern: "mcp__mail__*", level: "default", changed_by: "Lisa" });
  });

  it("action levels: rejects bad patterns, levels and missing names", async () => {
    for (const body of [
      { pattern: "rm -rf /", level: "high", changed_by: "Lisa" },
      { pattern: "Bash:gh", level: "critical", changed_by: "Lisa" },
      { pattern: "Bash:gh", level: "high", changed_by: " " },
    ]) {
      expect((await putLevel(body)).status).toBe(400);
    }
  });

  it("testing: switching runtime monitoring off removes its policies from status, with evidence", async () => {
    const reg = await register({ allowed_tools: [] });
    await session(reg.token, `tst-${reg.agent_id}`, undefined, [{ tool: SEND_TOOL }]);
    let d = await detail(reg.agent_id);
    expect(d.failing_controls).toEqual(expect.arrayContaining(["OVS-1"]));

    const res = await putTesting({ testing_type: "runtime", enabled: false, changed_by: "Lisa" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as TestingUpdateResponse;
    expect(body.testing).toMatchObject({
      testing_type: "runtime",
      enabled: false,
      changed_by: "Lisa",
    });
    d = await detail(reg.agent_id);
    expect(d.failing_controls).not.toContain("OVS-1");
    expect(policy(d, "OVS-1")).toMatchObject({
      enabled: false,
      reason: "Runtime monitoring switched off by Lisa",
    });

    const list = (await (
      await testingRoute.GET(dashboardGet("/v1/testing"))
    ).json()) as TestingListResponse;
    expect(list.testing.map((t) => [t.testing_type, t.enabled, t.available])).toEqual([
      ["static", true, true],
      ["runtime", false, true],
      ["active", false, false],
    ]);

    await putTesting({ testing_type: "runtime", enabled: true, changed_by: "Lisa" });
    d = await detail(reg.agent_id);
    expect(d.failing_controls).toContain("OVS-1");
  });

  it("testing: active testing can't be switched, and every route needs the password", async () => {
    expect(
      (await putTesting({ testing_type: "active", enabled: true, changed_by: "Lisa" })).status,
    ).toBe(400);
    expect(
      (await putTesting({ testing_type: "runtime", enabled: false, changed_by: "x" }, null)).status,
    ).toBe(401);
    expect((await testingRoute.GET(dashboardGet("/v1/testing", null))).status).toBe(401);
    expect((await actionLevelsRoute.GET(dashboardGet("/v1/action-levels", null))).status).toBe(401);
  });
});

const SEND_TOOL = "mcp__mail__send_email";
