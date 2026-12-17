/**
 * F26 decisions and F33 requests over the API (ADR 0021), against the test database: Runa asks the owner
 * when a policy starts failing, requests resolve themselves, approve needs Ready, retire revokes the token.
 */
import { beforeEach, expect, it } from "vitest";
import type { AgentDetail, RegisterResponse, RequestListResponse } from "@trappetarn/controls";
import * as decisionRoute from "@/app/v1/agents/[id]/decision/route";
import * as agentRoute from "@/app/v1/agents/[id]/route";
import * as agentsRoute from "@/app/v1/agents/route";
import * as policyRoute from "@/app/v1/policies/[id]/route";
import * as recheckRoute from "@/app/v1/agents/[id]/recheck/route";
import * as selfRoute from "@/app/v1/agents/self/route";
import * as eventsRoute from "@/app/v1/events/route";
import * as findingsRoute from "@/app/v1/findings/route";
import * as requestsRoute from "@/app/v1/requests/route";
import * as withdrawRoute from "@/app/v1/requests/[id]/withdraw/route";
import * as replyRoute from "@/app/v1/requests/[id]/reply/route";
import { RUNA } from "@/lib/runa";
import { eventLimiter, registrationLimiter } from "@/lib/rate-limit";
import {
  DASHBOARD_AUTH,
  closeDbAfterAll,
  dashboardGet,
  describeDb,
  freshIp,
  hookEvent,
  jsonRequest,
  params,
  registration,
} from "./helpers";

closeDbAfterAll();

async function register(overrides: Record<string, unknown> = {}): Promise<RegisterResponse> {
  const res = await agentsRoute.POST(
    jsonRequest("POST", "/v1/agents", registration(overrides), { "x-forwarded-for": freshIp() }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as RegisterResponse;
}

/** An empty session: no tool runs, so OVS-1 and ACC-3 become not applicable once it ends. */
async function emptySession(token: string, id: string): Promise<string> {
  const base = { session_id: id, cwd: "/home/ana/work/invoice-triage" };
  const start = await eventsRoute.POST(
    hookEvent(token, { ...base, hook_event_name: "SessionStart" }),
  );
  const text = await start.text();
  await eventsRoute.POST(hookEvent(token, { ...base, hook_event_name: "SessionEnd" }));
  return text;
}

async function detail(id: string): Promise<AgentDetail> {
  return (await agentRoute.GET(dashboardGet(`/v1/agents/${id}`), params({ id }))).json();
}

async function requests(): Promise<RequestListResponse> {
  return (await requestsRoute.GET(dashboardGet("/v1/requests"))).json();
}

function decide(id: string, body: Record<string, unknown>, auth: string | null = DASHBOARD_AUTH) {
  return decisionRoute.POST(
    jsonRequest("POST", `/v1/agents/${id}/decision`, body, auth ? { Authorization: auth } : {}),
    params({ id }),
  );
}

function ask(body: Record<string, unknown>) {
  return requestsRoute.POST(
    jsonRequest("POST", "/v1/requests", body, { Authorization: DASHBOARD_AUTH }),
  );
}

describeDb("Requests and decisions API (ADR 0021)", () => {
  beforeEach(() => {
    registrationLimiter.reset();
    eventLimiter.reset();
  });

  it("asks the owner by itself when a policy starts failing, and resolves it once fixed", async () => {
    const reg = await register();
    const mine = (await requests()).requests.filter((r) => r.agent.id === reg.agent_id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      kind: "fix",
      control_id: "OVS-2",
      status: "open",
      requested_by: RUNA,
      channel: "claude_code",
    });
    expect(mine[0]!.message).toContain("Hi Ana,");

    // The finding on Security issues points at the open request.
    const findings = await (await findingsRoute.GET(dashboardGet("/v1/findings"))).json();
    const f = findings.findings.find(
      (x: { agent: { id: string }; kind: string }) =>
        x.agent.id === reg.agent_id && x.kind === "OVS-2",
    );
    expect(f.request).toMatchObject({ id: mine[0]!.id, requested_by: RUNA });

    // The owner removes the pre-allow and re-registers: the request closes itself.
    const put = await selfRoute.PUT(
      jsonRequest("PUT", "/v1/agents/self", registration({ allowed_tools: [] }), {
        Authorization: `Bearer ${reg.token}`,
      }),
    );
    expect(put.status).toBe(200);
    const after = (await requests()).requests.find((r) => r.id === mine[0]!.id)!;
    expect(after.status).toBe("resolved");
    expect(after.closed_at).not.toBeNull();
  });

  it("doesn't ask when there is no owner, and lists it as not asked", async () => {
    const reg = await register({ owner_name: null, connectors: [], allowed_tools: [] });
    const list = await requests();
    expect(list.requests.some((r) => r.agent.id === reg.agent_id)).toBe(false);
    expect(list.not_asked.some((f) => f.agent.id === reg.agent_id && f.kind === "INV-1")).toBe(
      true,
    );
  });

  it("lets a person ask about a finding once, and withdraw it", async () => {
    const reg = await register({ connectors: [], allowed_tools: [] });
    // Switching the owner off after registration isn't possible, so take an idle-free finding:
    // re-register with a pre-allow, then withdraw Runa's request and ask by hand.
    await selfRoute.PUT(
      jsonRequest("PUT", "/v1/agents/self", registration(), {
        Authorization: `Bearer ${reg.token}`,
      }),
    );
    const auto = (await requests()).requests.find(
      (r) => r.agent.id === reg.agent_id && r.status === "open",
    )!;
    const noName = await withdrawRoute.POST(
      jsonRequest(
        "POST",
        `/v1/requests/${auto.id}/withdraw`,
        {},
        { Authorization: DASHBOARD_AUTH },
      ),
      params({ id: auto.id }),
    );
    expect(noName.status).toBe(400);
    const w = await withdrawRoute.POST(
      jsonRequest(
        "POST",
        `/v1/requests/${auto.id}/withdraw`,
        { withdrawn_by: "Maria" },
        { Authorization: DASHBOARD_AUTH },
      ),
      params({ id: auto.id }),
    );
    expect(w.status).toBe(200);

    const findingId = `${reg.agent_id}:OVS-2`;
    expect((await requests()).not_asked.some((f) => f.id === findingId)).toBe(true);
    expect((await ask({ finding_id: findingId })).status).toBe(400);
    const sent = await ask({ finding_id: findingId, requested_by: "Maria" });
    expect(sent.status).toBe(201);
    expect((await ask({ finding_id: findingId, requested_by: "Maria" })).status).toBe(409);
    const open = (await requests()).requests.filter(
      (r) => r.agent.id === reg.agent_id && r.status === "open",
    );
    expect(open.map((r) => r.requested_by)).toEqual(["Maria"]);
  });

  it("rates how critical a request is, and records the owner's reply (ADR 0052)", async () => {
    const reg = await register();
    const r = (await requests()).requests.find(
      (x) => x.agent.id === reg.agent_id && x.status === "open",
    )!;
    expect(r).toMatchObject({ control_id: "OVS-2", severity: "high", replied_at: null });

    const reply = (body: unknown, id = r.id) =>
      replyRoute.POST(
        jsonRequest("POST", `/v1/requests/${id}/reply`, body, { Authorization: DASHBOARD_AUTH }),
        params({ id }),
      );
    expect((await reply({ note: "on it" })).status).toBe(400);
    expect((await reply({ recorded_by: "Maria", note: 3 })).status).toBe(400);
    expect((await reply({ recorded_by: "Maria", note: "x".repeat(281) })).status).toBe(400);
    expect((await reply({ recorded_by: "Maria" }, crypto.randomUUID())).status).toBe(404);
    expect((await reply({ recorded_by: "Maria" }, "not-a-uuid")).status).toBe(404);
    expect(
      (
        await replyRoute.POST(
          jsonRequest("POST", `/v1/requests/${r.id}/reply`, { recorded_by: "Maria" }),
          params({ id: r.id }),
        )
      ).status,
    ).toBe(401);

    expect((await reply({ recorded_by: "Maria", note: "  Will fix\n by Friday " })).status).toBe(
      200,
    );
    await new Promise((done) => setTimeout(done, 5));
    expect((await reply({ recorded_by: "Jonas", note: "Fixed it, please re-check" })).status).toBe(
      200,
    );
    const after = (await requests()).requests.find((x) => x.id === r.id)!;
    // A reply doesn't close the request: only the fix passing the next check does.
    expect(after).toMatchObject({
      status: "open",
      replied_by: "Jonas",
      reply_note: "Fixed it, please re-check",
    });
    expect(after.replied_at).not.toBeNull();
  });

  it("approves only a Ready agent, and logs every decision", async () => {
    const reg = await register();
    expect((await decide(reg.agent_id, { decision: "approve" })).status).toBe(400);
    const refused = await decide(reg.agent_id, { decision: "approve", decided_by: "Maria" });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toContain("Fix the failing policies first");

    const ok = await register({ connectors: [], allowed_tools: [] });
    await emptySession(ok.token, `s-${ok.agent_id}`);
    expect((await detail(ok.agent_id)).status).toBe("ready");
    const res = await decide(ok.agent_id, { decision: "approve", decided_by: "Maria" });
    expect(res.status).toBe(200);
    const d = (await res.json()) as AgentDetail;
    expect(d).toMatchObject({ status: "approved", approved_by: "Maria" });

    await decide(ok.agent_id, { decision: "flag", decided_by: "Jonas" });
    expect((await detail(ok.agent_id)).status).toBe("flagged");
    await decide(ok.agent_id, { decision: "unflag", decided_by: "Jonas" });
    const last = await detail(ok.agent_id);
    expect(last.status).toBe("approved");
    expect(last.decisions.map((x) => x.decision)).toEqual(["unflagged", "flagged", "approved"]);

    expect((await decide(ok.agent_id, { decision: "approve", decided_by: "x" }, null)).status).toBe(
      401,
    );
    expect((await decide(ok.agent_id, { decision: "delete", decided_by: "x" })).status).toBe(400);
  });

  it("tells the owner about a retire request, and retiring revokes the token", async () => {
    const reg = await register({ connectors: [], allowed_tools: [] });
    await emptySession(reg.token, `a-${reg.agent_id}`);
    // Idle findings need 30 days, so ask through the database-backed endpoint with a retire finding id.
    const { insertRequests } = await import("@/lib/repository");
    await insertRequests([{ agent_id: reg.agent_id, kind: "retire", control_id: null }], "Maria");
    const summary = await emptySession(reg.token, `b-${reg.agent_id}`);
    expect(summary).toContain("asked whether this agent can be retired");

    const res = await decide(reg.agent_id, { decision: "retire", decided_by: "Maria" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as AgentDetail).status).toBe("retired");

    const event = await eventsRoute.POST(
      hookEvent(reg.token, { session_id: "c", hook_event_name: "SessionStart" }),
    );
    expect(event.status).toBe(401);
    const list = await (await agentsRoute.GET(dashboardGet("/v1/agents"))).json();
    expect(list.agents.some((a: { id: string }) => a.id === reg.agent_id)).toBe(false);
    expect((await decide(reg.agent_id, { decision: "flag", decided_by: "Maria" })).status).toBe(
      409,
    );
    const retireReq = (await requests()).requests.find((r) => r.agent.id === reg.agent_id)!;
    expect(retireReq).toMatchObject({ kind: "retire", status: "retired" });
  });

  it("doesn't ask twice when a policy is switched off and on again", async () => {
    const reg = await register();
    const setOvs2 = (enabled: boolean) =>
      policyRoute.PUT(
        jsonRequest(
          "PUT",
          "/v1/policies/OVS-2",
          { enabled, changed_by: "Jonas" },
          { Authorization: DASHBOARD_AUTH },
        ),
        params({ id: "OVS-2" }),
      );
    const mine = async () =>
      (await requests()).requests.filter(
        (r) => r.agent.id === reg.agent_id && r.control_id === "OVS-2",
      );
    expect(await mine()).toHaveLength(1);
    expect((await setOvs2(false)).status).toBe(200);
    // Switched off is not fixed: the request stays open.
    expect((await mine()).map((r) => r.status)).toEqual(["open"]);
    expect((await setOvs2(true)).status).toBe(200);
    expect((await mine()).map((r) => r.status)).toEqual(["open"]);
  });

  it("refuses to re-check a retired agent", async () => {
    const reg = await register();
    await decide(reg.agent_id, { decision: "retire", decided_by: "Maria" });
    const res = await recheckRoute.POST(
      new Request(`https://trappetarn.test/v1/agents/${reg.agent_id}/recheck`, {
        method: "POST",
        headers: { Authorization: DASHBOARD_AUTH },
      }),
      params({ id: reg.agent_id }),
    );
    expect(res.status).toBe(409);
  });
});
