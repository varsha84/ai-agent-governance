import { afterAll, beforeEach, expect, it } from "vitest";
import {
  POLICIES,
  enabledByDefault,
  type AgentDetail,
  type PolicyListResponse,
  type PolicyUpdateResponse,
  type RegisterResponse,
} from "@trappetarn/controls";
import * as agentRoute from "@/app/v1/agents/[id]/route";
import * as agentsRoute from "@/app/v1/agents/route";
import * as eventsRoute from "@/app/v1/events/route";
import * as policyRoute from "@/app/v1/policies/[id]/route";
import * as policiesRoute from "@/app/v1/policies/route";
import { sql } from "@/lib/db";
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

function put(id: string, body: unknown, auth: string | null = DASHBOARD_AUTH) {
  return policyRoute.PUT(
    jsonRequest("PUT", `/v1/policies/${id}`, body, auth ? { Authorization: auth } : {}),
    params({ id }),
  );
}

async function listPolicies(): Promise<PolicyListResponse> {
  return (await policiesRoute.GET(dashboardGet("/v1/policies"))).json();
}

async function detail(id: string): Promise<AgentDetail> {
  return (await agentRoute.GET(dashboardGet(`/v1/agents/${id}`), params({ id }))).json();
}

/** Settings are global, so every test leaves them at their defaults (and agents re-screened). */
async function restoreDefaults() {
  for (const p of POLICIES) {
    const res = await put(p.id, {
      enabled: enabledByDefault(p.id),
      params: p.setting ? { [p.setting.key]: p.setting.default } : {},
      changed_by: "test reset",
    });
    expect(res.status).toBe(200);
  }
}

describeDb("Policy manager API (F28)", () => {
  let reg: RegisterResponse;

  beforeEach(async () => {
    registrationLimiter.reset();
    eventLimiter.reset();
    // After one session that only reads a local file, only ACC-3 fails: the mail connector is
    // configured but never used, nothing is pre-allowed, and no external write ran.
    const res = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", registration({ allowed_tools: [] }), {
        "x-forwarded-for": freshIp(),
      }),
    );
    expect(res.status).toBe(201);
    reg = (await res.json()) as RegisterResponse;
    const base = { session_id: `s-${reg.agent_id}`, cwd: "/home/ana/work/invoice-triage" };
    for (const event of [
      { hook_event_name: "SessionStart", source: "startup" },
      { hook_event_name: "PreToolUse", tool_name: "Read", tool_use_id: "toolu_1", tool_input: {} },
      { hook_event_name: "PostToolUse", tool_name: "Read", tool_use_id: "toolu_1", tool_input: {} },
      { hook_event_name: "SessionEnd", reason: "exit" },
    ]) {
      expect(
        (await eventsRoute.POST(hookEvent(reg.token, { ...base, ...event }))).status,
      ).toBeLessThan(300);
    }
  });

  afterAll(restoreDefaults);

  it("lists every policy with its default and needs the dashboard password", async () => {
    expect((await policiesRoute.GET(dashboardGet("/v1/policies", null))).status).toBe(401);
    const { policies } = await listPolicies();
    expect(policies.map((p) => [p.control_id, p.enabled])).toEqual(
      POLICIES.map((p) => [p.id, enabledByDefault(p.id)]),
    );
    const acc3 = policies.find((p) => p.control_id === "ACC-3")!;
    expect(acc3.setting).toMatchObject({ key: "unused_after_days", value: "since_registration" });
    expect(acc3.agents_failing).toBeGreaterThan(0);
    expect(policies.find((p) => p.control_id === "INV-1")!.setting).toBeNull();
  });

  it("rejects bad updates without storing anything", async () => {
    const db = sql();
    const [{ n: before }] = await db`select count(*)::int as n from policy_settings`;
    expect((await put("ACC-3", { enabled: false, changed_by: "x" }, null)).status).toBe(401);
    expect((await put("NOPE-1", { enabled: false, changed_by: "x" })).status).toBe(404);
    const bad = [
      ["ACC-3", "not json"],
      ["ACC-3", { enabled: "no", changed_by: "x" }],
      ["ACC-3", { enabled: true }],
      ["ACC-3", { enabled: true, changed_by: "   " }],
      ["ACC-3", { enabled: true, changed_by: "x".repeat(81) }],
      ["ACC-3", { enabled: true, changed_by: "x", params: { unused_after_days: 14 } }],
      ["ACC-3", { enabled: true, changed_by: "x", params: { unused_after_days: "30" } }],
      ["ACC-3", { enabled: true, changed_by: "x", params: { applies_to: "all" } }],
      ["INV-1", { enabled: true, changed_by: "x", params: { applies_to: "all" } }],
      ["OVS-1", { enabled: true, changed_by: "x", params: [] }],
    ] as const;
    for (const [id, body] of bad) {
      const res = await put(id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect((await res.json()).error).toEqual(expect.any(String));
    }
    const [{ n: after }] = await db`select count(*)::int as n from policy_settings`;
    expect(after).toBe(before);
  });

  it("switching ACC-3 off makes the agent Ready, shows Off and records grc evidence (spec test)", async () => {
    const before = await detail(reg.agent_id);
    expect(before.failing_controls).toEqual(["ACC-3"]);
    expect(before.status).toBe("needs_fixes");

    const res = await put("ACC-3", { enabled: false, changed_by: "Lisa" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as PolicyUpdateResponse;
    expect(body.policy).toMatchObject({
      control_id: "ACC-3",
      enabled: false,
      changed_by: "Lisa",
      agents_failing: 0,
    });
    expect(body.agents_rescreened).toBeGreaterThan(0);

    const after = await detail(reg.agent_id);
    expect(after.status).toBe("ready");
    expect(after.failing_controls).not.toContain("ACC-3");
    expect(after.policies.find((p) => p.control_id === "ACC-3")).toMatchObject({
      enabled: false,
      reason: "Switched off by Lisa",
    });

    const rows = await sql()`select status, reason, sources from evidence
      where agent_id = ${reg.agent_id} and control_id = 'ACC-3' order by evaluated_at desc, id desc limit 1`;
    expect(rows[0]).toMatchObject({ status: "not_applicable", sources: ["grc"] });

    // Switched back on, without params: the policy fails again and the change is grc evidence too.
    expect((await put("ACC-3", { enabled: true, changed_by: "Lisa" })).status).toBe(200);
    const again = await detail(reg.agent_id);
    expect(again.status).toBe("needs_fixes");
    expect(again.policies.find((p) => p.control_id === "ACC-3")).toMatchObject({
      enabled: true,
      status: "fail",
    });
    const [latest] = await sql()`select sources from evidence
      where agent_id = ${reg.agent_id} and control_id = 'ACC-3' order by evaluated_at desc, id desc limit 1`;
    expect(latest.sources).toContain("grc");
  });

  it("stores the setting, keeps it across off/on, and evidence records the settings used", async () => {
    expect(
      (await put("ACC-3", { enabled: true, changed_by: "Lisa", params: { unused_after_days: 30 } }))
        .status,
    ).toBe(200);
    expect((await put("ACC-3", { enabled: false, changed_by: "Lisa" })).status).toBe(200);
    expect((await put("ACC-3", { enabled: true, changed_by: "Lisa" })).status).toBe(200);

    const acc3 = (await listPolicies()).policies.find((p) => p.control_id === "ACC-3")!;
    expect(acc3.setting?.value).toBe(30);

    const [row] = await sql()`select policy_params from evidence
      where agent_id = ${reg.agent_id} and control_id = 'ACC-3' order by evaluated_at desc, id desc limit 1`;
    expect(row.policy_params).toEqual({ unused_after_days: 30 });

    const stored = await sql()`select enabled, params, changed_by from policy_settings
      where control_id = 'ACC-3' order by changed_at desc limit 3`;
    expect(stored.map((r) => [r.enabled, r.params])).toEqual([
      [true, { unused_after_days: 30 }],
      [false, { unused_after_days: 30 }],
      [true, { unused_after_days: 30 }],
    ]);
  });
});
