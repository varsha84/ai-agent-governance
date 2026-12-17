import { describe, expect, it } from "vitest";
import { planSessions } from "@/lib/seed";
import { loadDatasets } from "@/lib/seed-files";
import { validateRegistration } from "@/lib/validation";

const NOW = new Date("2026-11-22T10:00:00Z");

/** The hand-designed 20-agent sample (scripts/generate_sample_logistics.py). Sample data only. */
const [loaded] = loadDatasets("sample-logistics");
const dataset = loaded!;
const agents = dataset.agents as unknown as {
  key: string;
  registration: Record<string, unknown> & { name: string; connectors: { server: string }[] };
  activity: { routine: { tool: string; connector?: string }[] };
  _sample: { use_case: string };
}[];

describe("sample logistics dataset", () => {
  it("has 20 valid registrations with unique keys and names", () => {
    expect(agents).toHaveLength(20);
    expect(new Set(agents.map((a) => a.key)).size).toBe(20);
    expect(new Set(agents.map((a) => a.registration.name)).size).toBe(20);
    for (const a of agents) expect(validateRegistration(a.registration).ok).toBe(true);
  });

  it("doesn't reuse a name from the sample enterprise (loading skips names already present)", () => {
    const [enterprise] = loadDatasets("sample-enterprise");
    const taken = new Set(enterprise!.agents.map((a) => a.registration.name));
    for (const a of agents) expect(taken.has(a.registration.name)).toBe(false);
  });

  it("builds most use cases more than once", () => {
    const counts = new Map<string, number>();
    for (const a of agents)
      counts.set(a._sample.use_case, (counts.get(a._sample.use_case) ?? 0) + 1);
    expect([...counts.values()].filter((n) => n > 1).length).toBeGreaterThanOrEqual(6);
  });

  it("is a realistic mix: most agents use every connector and are approved", () => {
    const usedServer = (step: { tool: string; connector?: string }) =>
      step.connector ?? step.tool.split("__")[1];
    const withUnused = agents.filter((a) => {
      const used = new Set(a.activity.routine.map(usedServer));
      return a.registration.connectors.some((c) => !used.has(c.server));
    });
    expect(withUnused.length).toBe(7);
    const approved = dataset.agents.filter((a) => a.approved).length;
    expect(approved).toBeGreaterThanOrEqual(12);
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
