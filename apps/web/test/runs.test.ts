import { beforeEach, describe, expect, it } from "vitest";
import type { RegisterResponse } from "@trappetarn/controls";
import * as agentRoute from "@/app/v1/agents/[id]/route";
import * as agentsRoute from "@/app/v1/agents/route";
import * as runsRoute from "@/app/v1/runs/route";
import { sql } from "@/lib/db";
import { validateGenericEvents } from "@/lib/generic-adapter";
import { eventLimiter, registrationLimiter } from "@/lib/rate-limit";
import { hashToken } from "@/lib/tokens";
import {
  closeDbAfterAll,
  columnsContaining,
  dashboardGet,
  describeDb,
  freshIp,
  jsonRequest,
  params,
  registration,
} from "./helpers";

closeDbAfterAll();

describe("validateGenericEvents", () => {
  const ok = (events: unknown[]) => validateGenericEvents({ events });

  it("accepts the documented example and drops unknown fields", () => {
    const r = ok([
      {
        type: "tool_run",
        session_id: "run-8812",
        tool_name: "send_slack_message",
        connector: "slack",
        tool_class: "external_write",
        approval: "autonomous",
        occurred_at: "2026-11-21T09:14:03Z",
        prompt: "secret content",
      },
    ]);
    expect(r).toEqual({
      ok: true,
      value: [
        {
          type: "tool_run",
          session_id: "run-8812",
          tool_name: "send_slack_message",
          connector: "slack",
          tool_class: "external_write",
          approval: "autonomous",
          occurred_at: new Date("2026-11-21T09:14:03Z"),
        },
      ],
    });
  });

  it("classifies MCP-style names when tool_class is missing", () => {
    const r = ok([
      { type: "tool_run", session_id: "s", tool_name: "mcp__mail__send_email", approval: "human" },
    ]);
    expect(r.ok && r.value[0]).toMatchObject({ tool_class: "external_write", connector: "mail" });
  });

  it.each([
    [{ events: [] }, /non-empty/],
    [{}, /non-empty/],
    [[], /object/],
    [{ events: [{ type: "bogus", session_id: "s" }] }, /type must be one of/],
    [
      {
        events: [
          { type: "tool_run", session_id: "s", tool_name: "x", tool_class: "external_write" },
        ],
      },
      /approval is required/,
    ],
    [
      { events: [{ type: "tool_run", session_id: "s", approval: "human" }] },
      /tool_name is required/,
    ],
    [{ events: [{ type: "session_start" }] }, /session_id is required/],
    [
      { events: [{ type: "session_start", session_id: "s", occurred_at: "yesterday" }] },
      /ISO 8601/,
    ],
    [
      { events: [{ type: "session_start", session_id: "s", occurred_at: "Nov 21 2026" }] },
      /ISO 8601/,
    ],
    [
      { events: [{ type: "session_start", session_id: "s", occurred_at: "2026-11-21T10:00:00" }] },
      /with a zone/,
    ],
    [
      { events: [{ type: "session_start", session_id: "s", occurred_at: "2999-01-01T00:00:00Z" }] },
      /future/,
    ],
    [
      { events: Array.from({ length: 501 }, () => ({ type: "session_start", session_id: "s" })) },
      /more than 500/,
    ],
  ])("rejects %j", (body, error) => {
    const r = validateGenericEvents(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(error);
  });
});

describeDb("POST /v1/runs (generic adapter)", () => {
  beforeEach(() => {
    eventLimiter.reset();
    registrationLimiter.reset();
  });

  async function register() {
    const res = await agentsRoute.POST(
      jsonRequest(
        "POST",
        "/v1/agents",
        registration({
          name: "Support GPT",
          platform: "chatgpt",
          connectors: [{ server: "zendesk", tools: ["post_reply"] }],
          allowed_tools: [],
        }),
        { "x-forwarded-for": freshIp() },
      ),
    );
    return (await res.json()) as RegisterResponse;
  }

  const post = (token: string | null, body: unknown) =>
    runsRoute.POST(
      jsonRequest("POST", "/v1/runs", body, token ? { Authorization: `Bearer ${token}` } : {}),
    );

  const session = (id: string, approval: string) => ({
    events: [
      { type: "session_start", session_id: id },
      {
        type: "tool_run",
        session_id: id,
        tool_name: "post_reply",
        connector: "zendesk",
        tool_class: "external_write",
        approval,
        reply_text: "CANARY-7f3a",
      },
      { type: "session_end", session_id: id },
    ],
  });

  it("rejects a missing or unknown token", async () => {
    expect((await post(null, session("s", "human"))).status).toBe(401);
    expect((await post("nope", session("s", "human"))).status).toBe(401);
  });

  it("rejects an invalid body with 400", async () => {
    const { token } = await register();
    expect((await post(token, { events: [] })).status).toBe(400);
    expect((await post(token, "not json{")).status).toBe(400);
  });

  it("stores self-reported runs: autonomous fails OVS-1, human-approved gives no data (never pass)", async () => {
    const { token, agent_id } = await register();
    expect((await post(token, session("gpt-1", "autonomous"))).status).toBe(202);
    const detail = async () =>
      (await (
        await agentRoute.GET(dashboardGet(`/v1/agents/${agent_id}`), params({ id: agent_id }))
      ).json()) as {
        policies: { control_id: string; status: string; reason: string }[];
        last_seen_at: string | null;
      };
    let ovs1 = (await detail()).policies.find((p) => p.control_id === "OVS-1")!;
    expect(ovs1.status).toBe("fail");

    expect((await post(token, session("gpt-2", "human"))).status).toBe(202);
    const d = await detail();
    ovs1 = d.policies.find((p) => p.control_id === "OVS-1")!;
    expect(ovs1).toMatchObject({
      status: "no_data",
      reason:
        "can't be verified yet: this platform reports its own runs, so human approval isn't confirmed",
    });
    expect(d.policies.find((p) => p.control_id === "ACC-3")!.status).toBe("pass");
    expect(d.last_seen_at).not.toBeNull();

    const rows = await sql()`select reported_by from events where agent_id = ${agent_id}`;
    expect(rows.every((r) => r.reported_by === "self_reported")).toBe(true);
  });

  it("refuses a batch that doesn't fit whole, without using up the hooks' budget", async () => {
    const { token } = await register();
    const tokenHash = hashToken(token);
    for (let i = 0; i < 900; i++) eventLimiter.allow(tokenHash);
    const big = {
      events: Array.from({ length: 200 }, () => ({ type: "session_start", session_id: "b" })),
    };
    expect((await post(token, big)).status).toBe(429);
    // 100 events of room are left: a 3-event session still goes through.
    expect((await post(token, session("gpt-4", "human"))).status).toBe(202);
    for (let i = 0; i < 97; i++) eventLimiter.allow(tokenHash);
    expect((await post(token, session("gpt-5", "human"))).status).toBe(429);
  });

  it("never stores content sent alongside the events (SC-S3)", async () => {
    const { token } = await register();
    await post(token, session("gpt-3", "human"));
    expect(await columnsContaining("CANARY-7f3a")).toEqual([]);
  });
});
