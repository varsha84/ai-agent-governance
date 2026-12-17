import { beforeEach, expect, it } from "vitest";
import type { FindingListResponse, RegisterResponse } from "@trappetarn/controls";
import * as agentsRoute from "@/app/v1/agents/route";
import * as findingsRoute from "@/app/v1/findings/route";
import { sql } from "@/lib/db";
import { registrationLimiter } from "@/lib/rate-limit";
import {
  closeDbAfterAll,
  dashboardGet,
  describeDb,
  freshIp,
  jsonRequest,
  registration,
} from "./helpers";

closeDbAfterAll();

async function findings(query = ""): Promise<FindingListResponse> {
  const res = await findingsRoute.GET(dashboardGet(`/v1/findings${query}`));
  expect(res.status).toBe(200);
  return res.json();
}

describeDb("GET /v1/findings (Security issues tab)", () => {
  beforeEach(() => registrationLimiter.reset());

  it("needs the dashboard password", async () => {
    expect((await findingsRoute.GET(dashboardGet("/v1/findings", null))).status).toBe(401);
  });

  it("lists a pre-allowed external write tool as a high finding, with its reason and fix prompt", async () => {
    // The default test registration pre-allows mcp__mail__send_email, so OVS-2 fails.
    const res = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", registration({ name: "Findings probe" }), {
        "x-forwarded-for": freshIp(),
      }),
    );
    const reg = (await res.json()) as RegisterResponse;

    const { findings: rows, summary } = await findings();
    const mine = rows.filter((f) => f.agent.id === reg.agent_id);
    const ovs2 = mine.find((f) => f.kind === "OVS-2");
    expect(ovs2).toMatchObject({
      id: `${reg.agent_id}:OVS-2`,
      severity: "high",
      agent: { name: "Findings probe", owner_name: "Ana" },
    });
    expect(ovs2!.reason).toContain("send_email");
    expect(ovs2!.fix_prompt).toEqual(expect.any(String));
    expect(ovs2!.fix_prompt).not.toContain("<host>");

    // Most severe first, and the summary counts every row.
    const order = ["critical", "high", "medium", "low"];
    const ranks = rows.map((f) => order.indexOf(f.severity));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(Object.values(summary).reduce((a, b) => a + b, 0)).toBe(rows.length);
  });

  it("leaves sample agents out when asked", async () => {
    const [fixture] = await sql()`insert into agents (name, team_label, source, last_seen_at)
      values ('Idle sample', 'Sample', 'fixture', now() - interval '60 days') returning id`;
    await sql()`insert into agent_connectors (agent_id, server, tools) values (${fixture.id}, 'drive', '{}')`;

    const all = await findings();
    expect(all.findings.find((f) => f.agent.id === fixture.id)).toMatchObject({
      kind: "idle",
      severity: "low",
    });
    const live = await findings("?include_fixtures=false");
    expect(live.findings.some((f) => f.agent.id === fixture.id)).toBe(false);
  });
});
