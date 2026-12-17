/**
 * Evidence writing and result plumbing, with the engine's evaluate() replaced by a fixed result
 * (the real policies are tested in packages/controls). Checks the API's side of the contract:
 * evidence appended only on change or re-check, the latest row is the current result, and fix
 * prompts get our host.
 */
import { beforeEach, expect, it, vi } from "vitest";
import type { PolicyResult, RegisterResponse } from "@trappetarn/controls";
import * as agentRoute from "@/app/v1/agents/[id]/route";
import * as recheckRoute from "@/app/v1/agents/[id]/recheck/route";
import * as agentsRoute from "@/app/v1/agents/route";
import * as eventsRoute from "@/app/v1/events/route";
import { sql } from "@/lib/db";
import { agentList } from "@/lib/read-model";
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

const engine = vi.hoisted(() => ({
  results: [] as PolicyResult[],
  summary: "",
  /** How many of the next evaluate() calls throw, to simulate a screening that fails. */
  failures: 0,
}));

vi.mock("@trappetarn/controls", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@trappetarn/controls")>();
  return {
    ...actual,
    evaluate: () => {
      if (engine.failures > 0) {
        engine.failures -= 1;
        throw new Error("simulated screening failure");
      }
      return engine.results;
    },
    sessionStartSummary: () => engine.summary,
  };
});

closeDbAfterAll();

function result(
  control_id: PolicyResult["control_id"],
  status: PolicyResult["status"],
  reason: string,
): PolicyResult {
  return {
    control_id,
    status,
    reason,
    event_ids: [],
    sources: ["self_reported"],
    fix_prompt: status === "fail" ? "Ask Claude: see https://<host>/connect.md" : null,
  };
}

async function evidenceRows(agentId: string) {
  return sql()`select control_id, status, reason from evidence where agent_id = ${agentId} order by evaluated_at, id`;
}

describeDb("screening and evidence", () => {
  let reg: RegisterResponse;

  beforeEach(async () => {
    engine.results = [
      result("INV-1", "pass", "Owner: Ana"),
      result("OVS-2", "fail", "send_email is pre-allowed"),
    ];
    engine.summary = "";
    engine.failures = 0;
    const res = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", registration(), { "x-forwarded-for": freshIp() }),
    );
    reg = (await res.json()) as RegisterResponse;
  });

  it("returns results with the host filled in and writes one evidence row per result", async () => {
    expect(reg.results.map((r) => [r.control_id, r.status])).toEqual([
      ["INV-1", "pass"],
      ["OVS-2", "fail"],
    ]);
    expect(reg.results[1].fix_prompt).toBe("Ask Claude: see https://trappetarn.test/connect.md");
    expect(await evidenceRows(reg.agent_id)).toHaveLength(2);
  });

  it("appends evidence only when a status or reason changes, and always on re-check", async () => {
    await eventsRoute.POST(
      hookEvent(reg.token, { hook_event_name: "PreToolUse", session_id: "e1", tool_name: "Read" }),
    );
    expect(await evidenceRows(reg.agent_id)).toHaveLength(2);

    engine.results = [
      result("INV-1", "pass", "Owner: Ana"),
      result("OVS-2", "pass", "Nothing pre-allowed"),
    ];
    await eventsRoute.POST(
      hookEvent(reg.token, { hook_event_name: "PreToolUse", session_id: "e1", tool_name: "Read" }),
    );
    const rows = await evidenceRows(reg.agent_id);
    expect(rows.map((r) => `${r.control_id}:${r.status}`)).toEqual([
      "INV-1:pass",
      "OVS-2:fail",
      "OVS-2:pass",
    ]);

    const recheck = await recheckRoute.POST(
      new Request(`https://trappetarn.test/v1/agents/${reg.agent_id}/recheck`, {
        method: "POST",
        headers: { Authorization: DASHBOARD_AUTH },
      }),
      params({ id: reg.agent_id }),
    );
    expect(recheck.status).toBe(200);
    expect(await evidenceRows(reg.agent_id)).toHaveLength(5);
  });

  it("shows the latest evidence row per control as the current result", async () => {
    engine.results = [
      result("INV-1", "fail", "No owner"),
      result("OVS-2", "fail", "send_email is pre-allowed"),
    ];
    await eventsRoute.POST(
      hookEvent(reg.token, { hook_event_name: "SessionEnd", session_id: "e2" }),
    );
    const detail = await (
      await agentRoute.GET(dashboardGet(`/v1/agents/${reg.agent_id}`), params({ id: reg.agent_id }))
    ).json();
    expect(
      detail.policies.map(
        (p: { control_id: string; status: string }) => `${p.control_id}:${p.status}`,
      ),
    ).toEqual(["INV-1:fail", "OVS-2:fail"]);
    expect(detail.failing_controls).toEqual(["INV-1", "OVS-2"]);
    expect(detail.policies_total).toBe(2);
    expect(detail.policies[1].fix_prompt).toContain("https://trappetarn.test/connect.md");
    expect(detail.policies[0].evaluated_at).toEqual(expect.any(String));
  });

  it("caps the SessionStart summary at 1,500 characters and fills in the host (SC-S5)", async () => {
    engine.summary = "Runa: see https://<host>/agents/x " + "y".repeat(3000);
    const res = await eventsRoute.POST(
      hookEvent(reg.token, { hook_event_name: "SessionStart", session_id: "e3" }),
    );
    const text = await res.text();
    expect(text.length).toBe(1500);
    expect(text).toContain("https://trappetarn.test/agents/x");
  });

  it("retries a failed first screening, so a new agent isn't left without evidence", async () => {
    engine.failures = 1;
    const res = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", registration(), { "x-forwarded-for": freshIp() }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as RegisterResponse;
    expect(body.results).toHaveLength(2);
    expect(await evidenceRows(body.agent_id)).toHaveLength(2);
  });

  it("shows an agent with no evidence as waiting for a run, never as Ready", async () => {
    engine.failures = 2; // both tries fail: the agent row exists, the screening doesn't
    await expect(
      agentsRoute.POST(
        jsonRequest("POST", "/v1/agents", registration(), { "x-forwarded-for": freshIp() }),
      ),
    ).rejects.toThrow("simulated screening failure");
    const [row] = await sql()`select id from agents order by created_at desc limit 1`;
    const item = (await agentList(true)).agents.find((a) => a.id === row!.id)!;
    expect(item).toMatchObject({
      status: "waiting_for_data",
      policies_passing: 0,
      policies_total: 0,
      policies_waiting: 0,
    });
  });

  it("counts only the policies that apply, and counts no-data ones as waiting", async () => {
    engine.results = [
      result("INV-1", "pass", "Owner: Ana"),
      result("OVS-1", "no_data", "No sessions yet"),
      result("OVS-2", "not_applicable", "No connectors are registered"),
      result("ACC-3", "no_data", "No sessions since registration"),
    ];
    const res = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", registration(), { "x-forwarded-for": freshIp() }),
    );
    const { agent_id } = (await res.json()) as RegisterResponse;
    const item = (await agentList(true)).agents.find((a) => a.id === agent_id)!;
    expect(item).toMatchObject({
      status: "waiting_for_data",
      policies_passing: 1,
      policies_total: 3,
      policies_waiting: 2,
      failing_controls: [],
    });
  });
});
