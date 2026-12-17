import { beforeAll, describe, expect, it } from "vitest";
import type { AgentListItem } from "@trappetarn/controls";
import * as agentsRoute from "@/app/v1/agents/route";
import { sql } from "@/lib/db";
import { agentList } from "@/lib/read-model";
import { deleteDemoAgents, planSessions, seedSampleCompany } from "@/lib/seed";
import { loadDataset } from "@/lib/seed-files";
import { closeDbAfterAll, describeDb, freshIp, jsonRequest, registration } from "./helpers";
import { registrationLimiter } from "@/lib/rate-limit";

closeDbAfterAll();

const ownerUrl = process.env.DATABASE_MIGRATION_URL;
const NOW = new Date("2026-11-22T10:00:00Z");

/** What F9 asks of the sample company, as the real engine decides it. */
const EXPECTED: Record<string, { status: string; failing: string[] }> = {
  "Outage report drafter": { status: "approved", failing: [] },
  "Contract clause checker": { status: "approved_with_issues", failing: ["ACC-3"] },
  "Meter data QA": { status: "needs_fixes", failing: ["OVS-1", "OVS-2", "ACC-3"] },
  "Customer reply assistant": { status: "flagged", failing: ["OVS-1"] },
  "HR policy helper": { status: "ready", failing: [] },
  // Self-reported runs can never pass OVS-1 (controls.md), so these show "no data", not green.
  "Field work order router": { status: "approved", failing: [] },
  "Supplier onboarding sync": { status: "approved", failing: [] },
  "Tender summary assistant": { status: "needs_fixes", failing: ["INV-1"] },
};

describe("sample company dataset", () => {
  const dataset = loadDataset();

  it("has 8 agents on at least 4 platforms, with unique keys and names", () => {
    expect(dataset.agents).toHaveLength(8);
    expect(new Set(dataset.agents.map((a) => a.registration.platform)).size).toBeGreaterThanOrEqual(
      4,
    );
    expect(new Set(dataset.agents.map((a) => a.key)).size).toBe(8);
    expect(Object.keys(EXPECTED).sort()).toEqual(
      dataset.agents.map((a) => a.registration.name as string).sort(),
    );
  });

  it("plans sessions only between registration and now, deterministically", () => {
    for (const fx of dataset.agents) {
      const registered = new Date(NOW.getTime() - fx.registered_days_ago * 86_400_000);
      const a = planSessions(fx, NOW, registered);
      const b = planSessions(fx, NOW, registered);
      expect(a).toEqual(b);
      expect(a.length).toBeGreaterThan(0);
      for (const s of a) {
        expect(s.start.getTime()).toBeGreaterThan(registered.getTime());
        expect(s.start.getTime()).toBeLessThan(NOW.getTime());
      }
    }
  });

  it("gives the usage panel 7 days of activity", () => {
    const days = new Set<string>();
    for (const fx of dataset.agents) {
      const registered = new Date(NOW.getTime() - fx.registered_days_ago * 86_400_000);
      for (const s of planSessions(fx, NOW, registered))
        days.add(s.start.toISOString().slice(0, 10));
    }
    for (let d = 0; d < 7; d++) {
      expect(days).toContain(new Date(NOW.getTime() - d * 86_400_000).toISOString().slice(0, 10));
    }
  });
});

const describeReset = ownerUrl ? describeDb : describe.skip;

describeReset("seed and reset-demo (SC-D3, SC-P8, SC-H1)", () => {
  let liveId: string;
  let items: AgentListItem[];

  beforeAll(async () => {
    process.env.DEMO_RESET_ALLOWED = "1";
    // A real agent from another team must survive every reset.
    registrationLimiter.reset();
    const res = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", registration({ team_label: "Other team" }), {
        "x-forwarded-for": freshIp(),
      }),
    );
    liveId = ((await res.json()) as { agent_id: string }).agent_id;

    await deleteDemoAgents(ownerUrl!, []);
    await seedSampleCompany({ now: NOW, dataset: loadDataset() });
    items = (await agentList(true)).agents.filter((a) => a.source === "fixture");
  });

  it("seeds 8 sample agents, all labelled as fixtures", () => {
    expect(items).toHaveLength(8);
    expect(items.every((a) => a.source === "fixture")).toBe(true);
  });

  it("gets every status and failing policy from the real engine", () => {
    const got = Object.fromEntries(
      items.map((a) => [a.name, { status: a.status, failing: [...a.failing_controls].sort() }]),
    );
    const want = Object.fromEntries(
      Object.entries(EXPECTED).map(([k, v]) => [k, { ...v, failing: [...v.failing].sort() }]),
    );
    expect(got).toEqual(want);
  });

  it("shows at least 4 platforms, and screens Claude Code and other agents with the same policies", async () => {
    const { summary } = await agentList(true);
    expect(Object.keys(summary.agents_by_platform).length).toBeGreaterThanOrEqual(4);
    const controls =
      await sql()`select a.platform, array_agg(distinct v.control_id order by v.control_id) as ids
      from evidence v join agents a on a.id = v.agent_id where a.source = 'fixture' group by a.platform`;
    const byPlatform = Object.fromEntries(controls.map((r) => [r.platform, r.ids]));
    expect(byPlatform.chatgpt).toEqual(byPlatform.claude_code);
  });

  it("keeps an evidence history: the outage agent failed OVS-1 once and passes now", async () => {
    const rows = await sql()`select v.status from evidence v join agents a on a.id = v.agent_id
      where a.name = 'Outage report drafter' and a.source = 'fixture' and v.control_id = 'OVS-1'
      order by v.evaluated_at`;
    const statuses = rows.map((r) => r.status);
    expect(statuses).toContain("fail");
    expect(statuses.at(-1)).toBe("pass");
  });

  it("shows the idle agent as last seen over 30 days ago", () => {
    const idle = items.find((a) => a.name === "Supplier onboarding sync")!;
    expect(NOW.getTime() - Date.parse(idle.last_seen_at!)).toBeGreaterThan(30 * 86_400_000);
  });

  it("refuses to seed twice", async () => {
    await expect(seedSampleCompany({ now: NOW, dataset: loadDataset() })).rejects.toThrow(
      /reset-demo/,
    );
  });

  it("reset removes sample and demo-team agents only, then reseeds to the same state", async () => {
    const plan = await deleteDemoAgents(ownerUrl!, [], { dryRun: true });
    expect(plan.sampleAgents).toBe(8);
    expect(plan.demoTeamAgents).toEqual([]);

    await deleteDemoAgents(ownerUrl!, []);
    const [{ n }] = await sql()`select count(*)::int as n from agents where source = 'fixture'`;
    expect(n).toBe(0);
    const [live] = await sql()`select id from agents where id = ${liveId}`;
    expect(live).toBeDefined();

    await seedSampleCompany({ now: NOW, dataset: loadDataset() });
    const again = (await agentList(true)).agents.filter((a) => a.source === "fixture");
    expect(again.map((a) => [a.name, a.status]).sort()).toEqual(
      items.map((a) => [a.name, a.status]).sort(),
    );
  });

  it("refuses to reset without DEMO_RESET_ALLOWED=1", async () => {
    process.env.DEMO_RESET_ALLOWED = "";
    try {
      await expect(deleteDemoAgents(ownerUrl!, [])).rejects.toThrow(/DEMO_RESET_ALLOWED/);
    } finally {
      process.env.DEMO_RESET_ALLOWED = "1";
    }
  });
});
