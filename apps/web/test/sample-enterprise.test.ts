import { describe, expect, it } from "vitest";
import { planSessions, seedMissingSampleAgents } from "@/lib/seed";
import { loadDatasets } from "@/lib/seed-files";
import { validateRegistration } from "@/lib/validation";
import { sql } from "@/lib/db";
import { closeDbAfterAll, describeDb } from "./helpers";

const NOW = new Date("2026-11-22T10:00:00Z");

/** The generated Fjellvik portfolio (scripts/generate_sample_enterprise.py). Sample data only. */
const [loaded] = loadDatasets("sample-enterprise,sample-logistics");
const dataset = loaded!;

describe("sample enterprise dataset", () => {
  const agents = dataset.agents as unknown as {
    key: string;
    registered_days_ago: number;
    registration: Record<string, unknown> & { connectors: { server: string }[] };
    activity: { routine: { tool: string; connector?: string }[] };
  }[];

  it("has ~100 valid registrations with unique keys", () => {
    expect(agents.length).toBeGreaterThanOrEqual(90);
    expect(new Set(agents.map((a) => a.key)).size).toBe(agents.length);
    for (const a of agents) expect(validateRegistration(a.registration).ok).toBe(true);
  });

  it("looks like a real portfolio: most agents use every connector, a minority leaves one unused", () => {
    const all = loadDatasets(
      "sample-enterprise,sample-enterprise-batch-1,sample-enterprise-batch-2,sample-enterprise-batch-3",
    ).flatMap((d) => d.agents) as unknown as typeof agents;
    expect(all).toHaveLength(1300);
    expect(new Set(all.map((a) => a.key)).size).toBe(all.length);
    const usedServer = (step: { tool: string; connector?: string }) =>
      step.connector ?? step.tool.split("__")[1];
    const withUnused = all.filter((a) => {
      const used = new Set(a.activity.routine.map(usedServer));
      return a.registration.connectors.some((c) => !used.has(c.server));
    }).length;
    // ACC-3 fails for roughly one agent in six, not for most of them.
    expect(withUnused / all.length).toBeGreaterThan(0.1);
    expect(withUnused / all.length).toBeLessThan(0.25);
  });

  it("plans sessions only between registration and now", () => {
    for (const fx of dataset.agents) {
      const registered = new Date(NOW.getTime() - fx.registered_days_ago * 86_400_000);
      for (const s of planSessions(fx, NOW, registered)) {
        expect(s.start.getTime()).toBeGreaterThan(registered.getTime());
        expect(s.start.getTime()).toBeLessThan(NOW.getTime());
      }
    }
  });
});

describeDb("seeding sample agents", () => {
  closeDbAfterAll();

  it("never seeds the same agent twice", async () => {
    const small = { ...dataset, agents: dataset.agents.slice(0, 3) };
    const first = await seedMissingSampleAgents([small]);
    const second = await seedMissingSampleAgents([small]);
    expect(first.seeded + first.alreadyLoaded).toBe(3);
    expect(second).toEqual({ seeded: 0, alreadyLoaded: 3, remaining: 0 });
    const [row] = await sql()`select count(*)::int as n from agents where source = 'fixture'
      and name = any(${small.agents.map((a) => a.registration.name as string)}::text[])`;
    expect(row!.n).toBe(3);
  }, 120_000);

  it("loads disjoint shares in parallel, each agent exactly once", async () => {
    const small = { ...dataset, agents: dataset.agents.slice(3, 9) };
    const names = small.agents.map((a) => a.registration.name as string);
    const results = await Promise.all(
      [0, 1, 2].map((part) => seedMissingSampleAgents([small], { partition: { part, parts: 3 } })),
    );
    expect(results.map((r) => r.seeded + r.alreadyLoaded)).toEqual([2, 2, 2]);
    const rows = await sql()`select name from agents where source = 'fixture'
      and name = any(${names}::text[])`;
    expect(rows.map((r) => r.name as string).sort()).toEqual([...names].sort());
  }, 120_000);
});
