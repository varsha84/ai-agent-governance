import { beforeAll, expect, it } from "vitest";
import type { RegisterResponse } from "@trappetarn/controls";
import * as agentsRoute from "@/app/v1/agents/route";
import { registrationLimiter } from "@/lib/rate-limit";
import { DETAIL_LIMIT, buildReport } from "@/lib/report";
import { agentList } from "@/lib/read-model";
import { closeDbAfterAll, describeDb, freshIp, jsonRequest, registration } from "./helpers";

closeDbAfterAll();

describeDb("evidence report (F10)", () => {
  let agentId: string;

  beforeAll(async () => {
    registrationLimiter.reset();
    const res = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", registration({ name: "Report subject" }), {
        "x-forwarded-for": freshIp(),
      }),
    );
    agentId = ((await res.json()) as RegisterResponse).agent_id;
  });

  it("returns null for an unknown agent", async () => {
    expect(await buildReport({ agentId: "00000000-0000-0000-0000-000000000000" })).toBeNull();
    expect(await buildReport({ agentId: "not-a-uuid" })).toBeNull();
  });

  it("covers one agent: current results, AI Act references and evidence oldest first", async () => {
    const report = (await buildReport({ agentId }))!;
    expect(report.agents).toHaveLength(1);
    expect(report.includes_sample_data).toBe(false);
    const [a] = report.agents;
    expect(a!.detail.name).toBe("Report subject");
    const ovs2 = a!.detail.policies.find((p) => p.control_id === "OVS-2")!;
    expect(ovs2.status).toBe("fail");
    expect(ovs2.supports).toContainEqual({ framework: "eu_ai_act", ref: "Art. 14" });
    const times = a!.evidence.map((e) => Date.parse(e.evaluated_at));
    expect(times).toEqual([...times].sort((x, y) => x - y));
    expect(a!.evidence.length).toBeGreaterThan(0);
  });

  it("builds one framework's pack: only its policies, references, requirements and evidence", async () => {
    const report = (await buildReport({ agentId, framework: "iso_27001" }))!;
    expect(report.framework).toBe("iso_27001");
    expect(report.policies.map((p) => p.id).sort()).toEqual(["ACC-3", "CFG-1"]);
    expect(
      report.policies.flatMap((p) => p.supports).every((s) => s.framework === "iso_27001"),
    ).toBe(true);
    expect(report.coverage.every((r) => r.framework === "iso_27001")).toBe(true);
    const [a] = report.agents;
    expect(a!.detail.policies.every((p) => ["ACC-3", "CFG-1"].includes(p.control_id))).toBe(true);
    expect(a!.evidence.every((e) => ["ACC-3", "CFG-1"].includes(e.control_id))).toBe(true);
  });

  it("counts requirement coverage and marks switched-off policies", async () => {
    const report = (await buildReport({ agentId }))!;
    const art14 = report.coverage.find((r) => r.framework === "eu_ai_act" && r.ref === "Art. 14")!;
    expect(art14).toMatchObject({ failing: 1, passing: 0 });
    const art4 = report.coverage.find((r) => r.ref === "Art. 4")!;
    expect(art4.linked_controls).toEqual([]);
    expect(report.policies.find((p) => p.id === "INS-1")!.enabled).toBe(false);
    expect(report.policies.find((p) => p.id === "INV-1")!.enabled).toBe(true);
  });

  it("leaves sample agents out when asked", async () => {
    const report = (await buildReport({ includeFixtures: false }))!;
    expect(report.agents.every((a) => a.detail.source !== "fixture")).toBe(true);
    expect(report.agents.some((a) => a.detail.id === agentId)).toBe(true);
  });

  it("lists every agent in the inventory, and caps full histories for large companies", async () => {
    const report = (await buildReport({ includeFixtures: true }))!;
    const { agents, retired } = await agentList(true);
    // Active agents plus retired ones (whose evidence is kept).
    expect(report.inventory.map((a) => a.id).sort()).toEqual(
      [...agents, ...retired].map((a) => a.id).sort(),
    );
    expect(report.agents.length).toBeLessThanOrEqual(DETAIL_LIMIT + retired.length);
    expect(report.omitted_details).toBe(report.inventory.length - report.agents.length);
    if (report.inventory.length > DETAIL_LIMIT) {
      expect(report.agents.every((a) => a.detail.source !== "fixture")).toBe(true);
    }
  });
});
