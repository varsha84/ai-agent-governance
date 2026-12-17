/** ADR 0025: the Lifecycle tab's three breakdowns. Pure. */
import { describe, expect, it } from "vitest";
import type { AgentListItem } from "@trappetarn/controls";
import { FREQUENCY, countBy, frequencyOf, recencyOf, verdictOf } from "@/lib/lifecycle";

const NOW = Date.parse("2026-11-22T12:00:00.000Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

function agent(over: Partial<AgentListItem> = {}): AgentListItem {
  return {
    id: "a1",
    name: "Invoice triage",
    owner_name: "Ana",
    team_label: "Finance",
    purpose: null,
    platform: "claude_code",
    source: "hooks",
    status: "approved",
    risk_tier: "low",
    ai_act_level: "minimal",
    ai_act_basis: "",
    ai_act_suggested: "minimal",
    ai_act_confirmed: null,
    ai_act_review: false,
    connectors_configured: 2,
    connector_names: [],
    permission_types: [],
    connectors_used: 2,
    connectors_unused: [],
    policies_passing: 4,
    policies_total: 4,
    policies_waiting: 0,
    failing_controls: [],
    last_seen_at: daysAgo(0.1),
    sessions_30d: 10,
    discovered: false,
    owner_directory: null,
    ...over,
  };
}

describe("frequencyOf", () => {
  it("buckets runs in the last 30 days at 20, 4 and 1", () => {
    expect(frequencyOf({ sessions_30d: 20 })).toBe("daily");
    expect(frequencyOf({ sessions_30d: 19 })).toBe("weekly");
    expect(frequencyOf({ sessions_30d: 4 })).toBe("weekly");
    expect(frequencyOf({ sessions_30d: 3 })).toBe("rarely");
    expect(frequencyOf({ sessions_30d: 1 })).toBe("rarely");
    expect(frequencyOf({ sessions_30d: 0 })).toBe("none");
  });
});

describe("recencyOf", () => {
  it("buckets the last run by age, and never-run agents apart", () => {
    expect(recencyOf({ last_seen_at: daysAgo(0.5) }, NOW)).toBe("today");
    expect(recencyOf({ last_seen_at: daysAgo(3) }, NOW)).toBe("week");
    expect(recencyOf({ last_seen_at: daysAgo(29.9) }, NOW)).toBe("month");
    expect(recencyOf({ last_seen_at: daysAgo(30) }, NOW)).toBe("quarter");
    expect(recencyOf({ last_seen_at: daysAgo(120) }, NOW)).toBe("older");
    expect(recencyOf({ last_seen_at: null }, NOW)).toBe("never");
  });
});

describe("verdictOf", () => {
  it("calls an active, owned, passing agent fine", () => {
    expect(verdictOf(agent(), NOW).verdict).toBe("fine");
    expect(verdictOf(agent({ status: "ready" }), NOW).verdict).toBe("fine");
  });

  it("decommissions after 30 days without a run, even with other problems", () => {
    const v = verdictOf(agent({ last_seen_at: daysAgo(45), owner_name: null }), NOW);
    expect(v).toEqual({
      verdict: "decommission",
      reason: "No run in 45 days, still holds 2 connectors",
    });
    expect(verdictOf(agent({ last_seen_at: daysAgo(29) }), NOW).verdict).toBe("fine");
  });

  it("asks for a new owner when there is none or the owner has left", () => {
    expect(verdictOf(agent({ owner_name: null }), NOW).verdict).toBe("reassign");
    const left = agent({
      owner_directory: {
        full_name: "Ana",
        email: null,
        chat_handle: null,
        department: null,
        team: null,
        manager_name: null,
        employment_status: "left",
      },
    });
    expect(verdictOf(left, NOW)).toEqual({
      verdict: "reassign",
      reason: "Owner has left the company",
    });
  });

  it("asks for fixes when a policy fails or the agent is flagged", () => {
    expect(verdictOf(agent({ failing_controls: ["OVS-1", "ACC-3"] }), NOW)).toEqual({
      verdict: "fix",
      reason: "2 policies failing",
    });
    expect(verdictOf(agent({ status: "flagged" }), NOW).verdict).toBe("fix");
  });

  it("waits on agents that have not run or have no data yet", () => {
    expect(verdictOf(agent({ last_seen_at: null, sessions_30d: 0 }), NOW).verdict).toBe("new");
    expect(verdictOf(agent({ status: "waiting_for_data" }), NOW).verdict).toBe("new");
  });
});

describe("countBy", () => {
  it("counts every bucket, zeros included, in bucket order", () => {
    const rows = countBy(
      FREQUENCY,
      [agent({ sessions_30d: 30 }), agent({ sessions_30d: 0 }), agent({ sessions_30d: 25 })],
      frequencyOf,
    );
    expect(rows.map((r) => [r.key, r.n])).toEqual([
      ["daily", 2],
      ["weekly", 0],
      ["rarely", 0],
      ["none", 1],
    ]);
  });
});
