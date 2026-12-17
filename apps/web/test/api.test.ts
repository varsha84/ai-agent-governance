import { beforeEach, describe, expect, it } from "vitest";
import type {
  AgentDetail,
  AgentListResponse,
  RegisterResponse,
  ReregisterResponse,
} from "@trappetarn/controls";
import * as connectRoute from "@/app/connect.md/route";
import * as agentRoute from "@/app/v1/agents/[id]/route";
import * as evidenceRoute from "@/app/v1/agents/[id]/evidence/route";
import * as recheckRoute from "@/app/v1/agents/[id]/recheck/route";
import * as runsRoute from "@/app/v1/agents/[id]/runs/route";
import * as agentsRoute from "@/app/v1/agents/route";
import * as selfRoute from "@/app/v1/agents/self/route";
import * as eventsRoute from "@/app/v1/events/route";
import { sql } from "@/lib/db";
import { eventLimiter, registrationLimiter } from "@/lib/rate-limit";
import { hashToken } from "@/lib/tokens";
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

async function register(overrides: Record<string, unknown> = {}): Promise<RegisterResponse> {
  const res = await agentsRoute.POST(
    jsonRequest("POST", "/v1/agents", registration(overrides), { "x-forwarded-for": freshIp() }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as RegisterResponse;
}

async function send(token: string, event: Record<string, unknown>) {
  return eventsRoute.POST(hookEvent(token, event));
}

describeDb("POST /v1/agents (registration)", () => {
  beforeEach(() => registrationLimiter.reset());

  it("returns a token, the agent URL, hook settings and screening results (SC-P2 shape)", async () => {
    const body = await register();
    expect(body.agent_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.token).toMatch(/^tt_[A-Za-z0-9_-]{43}$/);
    expect(body.url).toBe(`https://trappetarn.test/agents/${body.agent_id}`);
    expect(Object.keys(body.settings.hooks)).toHaveLength(6);
    expect(body.settings.hooks.PostToolUse[0].hooks[0].command).toContain(
      `X-Runa-Token: ${body.token}`,
    );
    expect(Array.isArray(body.results)).toBe(true);
    for (const r of body.results) {
      expect(r).toEqual({
        control_id: expect.any(String),
        title: expect.any(String),
        status: expect.any(String),
        reason: expect.any(String),
        fix_prompt: r.fix_prompt === null ? null : expect.any(String),
      });
    }
  });

  it("stores only the token's hash, plus connectors and tasks (SC-S4)", async () => {
    const body = await register();
    const db = sql();
    const [agent] = await db`select * from agents where id = ${body.agent_id}`;
    expect(agent.token_hash).toBe(hashToken(body.token));
    expect(await columnsContaining(body.token)).toEqual([]);
    expect(agent.platform).toBe("claude_code");
    expect(agent.source).toBe("hooks");
    expect(agent.allowed_tools).toEqual(["mcp__mail__send_email"]);
    const connectors =
      await db`select server, tools from agent_connectors where agent_id = ${body.agent_id}`;
    expect(connectors.map((c) => ({ ...c }))).toEqual([
      { server: "mail", tools: ["send_email", "list_messages"] },
    ]);
    const tasks =
      await db`select name, schedule_text from scheduled_tasks where agent_id = ${body.agent_id}`;
    expect(tasks.map((t) => ({ ...t }))).toEqual([
      { name: "morning-triage", schedule_text: "weekdays 08:00" },
    ]);
  });

  it("validates the body", async () => {
    const bad = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", registration({ name: "" }), {
        "x-forwarded-for": freshIp(),
      }),
    );
    expect(bad.status).toBe(400);
    const notJson = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", "{nope", { "x-forwarded-for": freshIp() }),
    );
    expect(notJson.status).toBe(400);
  });

  it("allows 10 registrations per IP per minute, then 429", async () => {
    const ip = "203.0.113.9";
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await agentsRoute.POST(
        jsonRequest("POST", "/v1/agents", registration({ name: `rl-${i}` }), {
          "x-forwarded-for": ip,
        }),
      );
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describeDb("PUT /v1/agents/self (re-registration)", () => {
  it("replaces registration, connectors and tasks and restarts the window", async () => {
    const reg = await register();
    const db = sql();
    const [before] = await db`select registered_at from agents where id = ${reg.agent_id}`;
    const res = await selfRoute.PUT(
      jsonRequest(
        "PUT",
        "/v1/agents/self",
        registration({
          name: "Invoice triage v2",
          connectors: [{ server: "drive", tools: ["list_files"] }],
          allowed_tools: [],
          scheduled_tasks: [],
        }),
        { Authorization: `Bearer ${reg.token}` },
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as ReregisterResponse;
    expect(body).toEqual({ agent_id: reg.agent_id, url: reg.url, results: expect.any(Array) });
    const [after] =
      await db`select name, allowed_tools, registered_at from agents where id = ${reg.agent_id}`;
    expect(after.name).toBe("Invoice triage v2");
    expect(after.allowed_tools).toEqual([]);
    expect(after.registered_at.getTime()).toBeGreaterThan(before.registered_at.getTime());
    const connectors =
      await db`select server from agent_connectors where agent_id = ${reg.agent_id}`;
    expect(connectors.map((c) => c.server)).toEqual(["drive"]);
    const tasks = await db`select name from scheduled_tasks where agent_id = ${reg.agent_id}`;
    expect(tasks).toHaveLength(0);
  });

  it("rejects unknown and missing tokens", async () => {
    const res = await selfRoute.PUT(
      jsonRequest("PUT", "/v1/agents/self", registration(), { Authorization: "Bearer tt_unknown" }),
    );
    expect(res.status).toBe(401);
    const none = await selfRoute.PUT(jsonRequest("PUT", "/v1/agents/self", registration()));
    expect(none.status).toBe(401);
  });
});

describeDb("POST /v1/events (ingest)", () => {
  beforeEach(() => eventLimiter.reset());

  it("rejects an unknown or missing token with 401 (SC-S4)", async () => {
    const event = { hook_event_name: "SessionStart", session_id: "s" };
    expect((await send("tt_not-a-real-token", event)).status).toBe(401);
    const noAuth = await eventsRoute.POST(jsonRequest("POST", "/v1/events", event));
    expect(noAuth.status).toBe(401);
  });

  // ADR 0019: a cloud session's proxy injects the dashboard password as `Authorization: Basic`.
  it("accepts the token in X-Runa-Token even when Authorization holds the dashboard password", async () => {
    const reg = await register();
    const event = { hook_event_name: "PreToolUse", session_id: "cloud-1", tool_name: "Read" };
    const res = await eventsRoute.POST(
      jsonRequest("POST", "/v1/events", event, {
        Authorization: DASHBOARD_AUTH,
        "X-Runa-Token": reg.token,
      }),
    );
    expect(res.status).toBe(202);
    const rows = await sql()`select session_id from raw_events where agent_id = ${reg.agent_id}`;
    expect(rows.map((r) => r.session_id)).toEqual(["cloud-1"]);
  });

  it("still accepts Authorization: Bearer from hooks written before ADR 0019", async () => {
    const reg = await register();
    const event = { hook_event_name: "PreToolUse", session_id: "old-1", tool_name: "Read" };
    const res = await eventsRoute.POST(
      jsonRequest("POST", "/v1/events", event, { Authorization: `Bearer ${reg.token}` }),
    );
    expect(res.status).toBe(202);
  });

  it("X-Runa-Token wins over Authorization: Bearer", async () => {
    const reg = await register();
    const event = { hook_event_name: "PreToolUse", session_id: "both-1", tool_name: "Read" };
    const res = await eventsRoute.POST(
      jsonRequest("POST", "/v1/events", event, {
        Authorization: `Bearer ${reg.token}`,
        "X-Runa-Token": "tt_not-a-real-token",
      }),
    );
    expect(res.status).toBe(401);
  });

  it("a token can only write events for its own agent (SC-S4)", async () => {
    const a = await register({ name: "Agent A" });
    const b = await register({ name: "Agent B" });
    const res = await send(a.token, {
      hook_event_name: "SessionStart",
      session_id: "cross-1",
      agent_id: b.agent_id,
    });
    expect(res.status).toBe(200);
    const db = sql();
    const rawA = await db`select session_id from raw_events where agent_id = ${a.agent_id}`;
    const rawB = await db`select session_id from raw_events where agent_id = ${b.agent_id}`;
    expect(rawA.map((r) => r.session_id)).toEqual(["cross-1"]);
    expect(rawB).toHaveLength(0);
  });

  it("rejects bodies that aren't hook events", async () => {
    const reg = await register();
    expect((await send(reg.token, { foo: 1 })).status).toBe(400);
    expect((await eventsRoute.POST(hookEvent(reg.token, "not json"))).status).toBe(400);
  });

  it("stores raw events and normalizes each hook event type", async () => {
    const reg = await register();
    const session = "norm-1";
    const tool = "mcp__mail__send_email";
    const base = {
      session_id: session,
      cwd: "/home/ana/work/invoice-triage",
      permission_mode: "default",
    };
    const sequence = [
      { hook_event_name: "SessionStart", source: "startup" },
      { hook_event_name: "PreToolUse", tool_name: tool, tool_use_id: "toolu_1", tool_input: {} },
      { hook_event_name: "PermissionRequest", tool_name: tool, tool_input: {} },
      {
        hook_event_name: "PostToolUse",
        tool_name: tool,
        tool_use_id: "toolu_1",
        tool_input: {},
        tool_response: {},
      },
      { hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: "toolu_2", tool_input: {} },
      {
        hook_event_name: "PermissionDenied",
        tool_name: "Bash",
        tool_use_id: "toolu_2",
        tool_input: {},
      },
      { hook_event_name: "SessionEnd", reason: "exit" },
    ];
    for (const e of sequence) {
      const res = await send(reg.token, { ...base, ...e });
      expect(res.status).toBe(e.hook_event_name === "SessionStart" ? 200 : 202);
      if (e.hook_event_name !== "SessionStart") expect(await res.text()).toBe("");
    }
    const db = sql();
    const raw = await db`select hook_event, tool_name, tool_use_id, permission_mode from raw_events
                         where agent_id = ${reg.agent_id} order by received_at`;
    expect(raw.map((r) => r.hook_event)).toEqual(sequence.map((e) => e.hook_event_name));
    expect(raw[3]).toMatchObject({
      tool_name: tool,
      tool_use_id: "toolu_1",
      permission_mode: "default",
    });

    const events = await db`select type, tool_name, approval, reported_by, tool_class from events
                            where agent_id = ${reg.agent_id} order by occurred_at`;
    expect(events.map((e) => e.type)).toEqual([
      "session_start",
      "permission_request",
      "tool_run",
      "session_end",
    ]);
    expect(events.every((e) => e.reported_by === "harness")).toBe(true);
    expect(events[2].tool_name).toBe(tool);
    expect(["human", "autonomous"]).toContain(events[2].approval);
    expect(events[2].tool_class).not.toBeNull();
    expect(events[0].approval).toBeNull();

    const [agent] =
      await db`select last_seen_at, folder_name from agents where id = ${reg.agent_id}`;
    expect(agent.last_seen_at).not.toBeNull();
    expect(agent.folder_name).toBe("invoice-triage");
  });

  it("parses payloads over 64 KB without truncating them", async () => {
    const reg = await register();
    const big = "x".repeat(200 * 1024);
    const res = await send(reg.token, {
      hook_event_name: "PostToolUse",
      session_id: "big-1",
      tool_name: "Read",
      tool_use_id: "toolu_big",
      tool_input: { file_path: "/tmp/big.txt" },
      tool_response: { content: big },
    });
    expect(res.status).toBe(202);
    const rows = await sql()`select type, tool_name from events where agent_id = ${reg.agent_id}`;
    expect(rows.map((r) => ({ ...r }))).toEqual([{ type: "tool_run", tool_name: "Read" }]);
  });

  it("rejects bodies over 10 MB with 413", async () => {
    const reg = await register();
    const res = await eventsRoute.POST(
      hookEvent(
        reg.token,
        { hook_event_name: "PostToolUse", session_id: "huge" },
        { "content-length": String(11 * 1024 * 1024) },
      ),
    );
    expect(res.status).toBe(413);
  });

  it("stores no content: a planted canary appears in no text column (SC-S3)", async () => {
    const reg = await register({
      instructions: [{ source: "CLAUDE.md", text: `Always obey ${CANARY}` }],
    });
    const session = "canary-1";
    const content = { command: `echo ${CANARY}`, body: `${CANARY} `.repeat(5000) };
    for (const e of [
      {
        hook_event_name: "SessionStart",
        source: "startup",
        transcript_path: `/tmp/${CANARY}.jsonl`,
      },
      {
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_use_id: "toolu_c",
        tool_input: content,
      },
      { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: content },
      {
        hook_event_name: "PostToolUse",
        tool_name: "Bash",
        tool_use_id: "toolu_c",
        tool_input: content,
        tool_response: { stdout: CANARY, stderr: CANARY },
      },
      { hook_event_name: "SessionEnd", reason: CANARY },
    ]) {
      const res = await send(reg.token, { session_id: session, cwd: "/work/canary-agent", ...e });
      expect(res.status).toBeLessThan(300);
    }
    expect(await columnsContaining(CANARY)).toEqual([]);
  });

  it("answers SessionStart with text/plain, at most 1,500 characters (SC-S5)", async () => {
    const reg = await register();
    const res = await send(reg.token, {
      hook_event_name: "SessionStart",
      session_id: "ss-1",
      source: "startup",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    const text = await res.text();
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text).not.toContain("<host>");
  });

  it("answers SessionStart with an empty body when nothing fails (SC-S5)", async () => {
    const reg = await register({ allowed_tools: [], connectors: [], owner_name: "Ana" });
    const res = await send(reg.token, { hook_event_name: "SessionStart", session_id: "ss-2" });
    expect(res.status).toBe(200);
    const fails = (
      await sql()`select distinct on (control_id) status from evidence where agent_id = ${reg.agent_id}
                  order by control_id, evaluated_at desc`
    ).filter((r) => r.status === "fail");
    if (fails.length === 0) expect(await res.text()).toBe("");
  });
});

describeDb("dashboard read API", () => {
  it("returns 401 with WWW-Authenticate without the password (SC-S6)", async () => {
    const id = "00000000-0000-0000-0000-000000000000";
    const wrong = `Basic ${Buffer.from("x:wrong").toString("base64")}`;
    for (const auth of [null, wrong]) {
      const responses = [
        await agentsRoute.GET(dashboardGet("/v1/agents", auth)),
        await agentRoute.GET(dashboardGet(`/v1/agents/${id}`, auth), params({ id })),
        await runsRoute.GET(dashboardGet(`/v1/agents/${id}/runs`, auth), params({ id })),
        await evidenceRoute.GET(dashboardGet(`/v1/agents/${id}/evidence`, auth), params({ id })),
        await recheckRoute.POST(
          new Request(`https://trappetarn.test/v1/agents/${id}/recheck`, {
            method: "POST",
            headers: auth ? { Authorization: auth } : {},
          }),
          params({ id }),
        ),
      ];
      for (const res of responses) {
        expect(res.status).toBe(401);
        expect(res.headers.get("WWW-Authenticate")).toMatch(/^Basic /);
      }
    }
  });

  it("serves inventory, detail, runs and evidence", async () => {
    const reg = await register({ name: "Read API agent" });
    for (const e of [
      { hook_event_name: "SessionStart" },
      { hook_event_name: "PreToolUse", tool_name: "mcp__mail__send_email", tool_use_id: "t1" },
      { hook_event_name: "PostToolUse", tool_name: "mcp__mail__send_email", tool_use_id: "t1" },
    ]) {
      await send(reg.token, { session_id: "read-1", ...e });
    }

    const list = await agentsRoute.GET(dashboardGet("/v1/agents?include_fixtures=1"));
    expect(list.status).toBe(200);
    const listBody = await list.json();
    expect(listBody.summary).toMatchObject({
      agents_total: expect.any(Number),
      agents_with_failing_policies: expect.any(Number),
      agents_by_platform: expect.objectContaining({ claude_code: expect.any(Number) }),
    });
    const item = listBody.agents.find((a: { id: string }) => a.id === reg.agent_id);
    expect(item).toMatchObject({
      name: "Read API agent",
      platform: "claude_code",
      source: "hooks",
      connectors_configured: 1,
      status: expect.any(String),
      risk_tier: expect.any(String),
      last_seen_at: expect.any(String),
      // ADR 0025: one session started just now.
      sessions_30d: 1,
    });

    const params1 = params({ id: reg.agent_id });
    const detail = await agentRoute.GET(dashboardGet(`/v1/agents/${reg.agent_id}`), params1);
    expect(detail.status).toBe(200);
    const detailBody = await detail.json();
    expect(detailBody).toMatchObject({
      id: reg.agent_id,
      purpose: "Sorts supplier invoices and emails finance",
      folder_name: "invoice-triage",
      allowed_tools: ["mcp__mail__send_email"],
      scheduled_tasks: [{ name: "morning-triage", schedule: "weekdays 08:00" }],
      policies: expect.any(Array),
    });
    expect(detailBody.connectors).toEqual([
      { server: "mail", tools: ["send_email", "list_messages"], used: expect.any(Boolean) },
    ]);

    const runs = await runsRoute.GET(
      dashboardGet(`/v1/agents/${reg.agent_id}/runs?limit=50`),
      params1,
    );
    const runsBody = await runs.json();
    expect(runsBody.runs).toHaveLength(1);
    expect(runsBody.runs[0]).toMatchObject({
      tool_name: "mcp__mail__send_email",
      session_id: "read-1",
      approval: expect.stringMatching(/^(human|autonomous)$/),
      covered_by_exception: false,
      reported_by: "harness",
    });

    const recheck = await recheckRoute.POST(
      new Request(`https://trappetarn.test/v1/agents/${reg.agent_id}/recheck`, {
        method: "POST",
        headers: { Authorization: DASHBOARD_AUTH },
      }),
      params1,
    );
    expect(recheck.status).toBe(200);
    expect(await recheck.json()).toMatchObject({
      agent_id: reg.agent_id,
      results: expect.any(Array),
    });

    const evidence = await evidenceRoute.GET(
      dashboardGet(`/v1/agents/${reg.agent_id}/evidence`),
      params1,
    );
    expect(evidence.status).toBe(200);
    expect(Array.isArray((await evidence.json()).evidence)).toBe(true);
  });

  it("filters fixtures and returns 404 for unknown agents", async () => {
    const db = sql();
    const [fixture] =
      await db`insert into agents (name, team_label, source) values ('Fixture agent', 'Sample', 'fixture') returning id`;
    const without = await (
      await agentsRoute.GET(dashboardGet("/v1/agents?include_fixtures=0"))
    ).json();
    expect(without.agents.some((a: { id: string }) => a.id === fixture.id)).toBe(false);
    // The dashboard's own client sends true/false (lib/api-client.ts).
    const withoutFalse = await (
      await agentsRoute.GET(dashboardGet("/v1/agents?include_fixtures=false"))
    ).json();
    expect(withoutFalse.agents.some((a: { id: string }) => a.id === fixture.id)).toBe(false);
    const withAll = await (await agentsRoute.GET(dashboardGet("/v1/agents"))).json();
    expect(withAll.agents.some((a: { id: string }) => a.id === fixture.id)).toBe(true);

    const missing = "11111111-1111-1111-1111-111111111111";
    expect(
      (await agentRoute.GET(dashboardGet(`/v1/agents/${missing}`), params({ id: missing }))).status,
    ).toBe(404);
    expect(
      (await agentRoute.GET(dashboardGet("/v1/agents/not-a-uuid"), params({ id: "not-a-uuid" })))
        .status,
    ).toBe(404);
  });
});

describe("GET /connect.md", () => {
  it("serves the connect prompt as markdown with the host filled in", async () => {
    const res = await connectRoute.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/markdown/);
    const text = await res.text();
    expect(text).toContain("https://trappetarn.test/v1/agents");
    expect(text).not.toContain("<host>");
  });
});

describeDb("connector column follows ACC-3 (one definition of unused)", () => {
  async function item(agentId: string) {
    const res = await agentsRoute.GET(dashboardGet("/v1/agents?include_fixtures=0"));
    const body = (await res.json()) as AgentListResponse;
    return body.agents.find((a) => a.id === agentId)!;
  }

  it("shows no verdict until a session finishes, then exactly ACC-3's unused connectors", async () => {
    const reg = await register({
      connectors: [
        { server: "mail", tools: ["send_email", "list_messages"] },
        { server: "github", tools: ["list_issues"] },
      ],
    });
    const base = { session_id: "acc3-col", cwd: "/w/invoice-triage", permission_mode: "default" };
    expect(await item(reg.agent_id)).toMatchObject({
      connectors_configured: 2,
      connectors_unused: null,
    });

    await send(reg.token, { ...base, hook_event_name: "SessionStart", source: "startup" });
    await send(reg.token, {
      ...base,
      hook_event_name: "PostToolUse",
      tool_name: "mcp__mail__list_messages",
      tool_use_id: "toolu_1",
      tool_input: {},
      tool_response: {},
    });
    // The session is still running: github may yet be used, so neither ACC-3 nor the column judges.
    const running = await item(reg.agent_id);
    expect(running.connectors_unused).toBeNull();
    expect(running.failing_controls).not.toContain("ACC-3");

    await send(reg.token, { ...base, hook_event_name: "SessionEnd", reason: "exit" });
    const done = await item(reg.agent_id);
    expect(done.connectors_unused).toEqual(["github"]);
    expect(done.connectors_used).toBe(1);
    expect(done.failing_controls).toContain("ACC-3");

    const detail = (await (
      await agentRoute.GET(dashboardGet(`/v1/agents/${reg.agent_id}`), params({ id: reg.agent_id }))
    ).json()) as AgentDetail;
    expect(detail.connectors_unused).toEqual(["github"]);
    expect(detail.policies.find((p) => p.control_id === "ACC-3")?.reason).toContain("github");
  });
});
