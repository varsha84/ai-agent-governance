import { describe, expect, it } from "vitest";
import {
  IDLE_AFTER_DAYS,
  buildFindings,
  findingSeverity,
  requestSeverity,
  summarizeFindings,
} from "./findings";
import type { AgentListItem } from "./read-api";

const NOW = Date.parse("2026-11-21T18:00:00.000Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

function agent(overrides: Partial<AgentListItem> = {}): AgentListItem {
  return {
    id: "a1",
    name: "Invoice triage",
    owner_name: "Ana",
    team_label: "Finance",
    purpose: null,
    platform: "claude_code",
    source: "hooks",
    status: "ready",
    risk_tier: "low",
    ai_act_level: "minimal",
    ai_act_basis: "",
    ai_act_suggested: "minimal",
    ai_act_confirmed: null,
    ai_act_review: false,
    connectors_configured: 1,
    connector_names: [],
    permission_types: [],
    connectors_used: 1,
    connectors_unused: [],
    policies_passing: 4,
    policies_total: 4,
    policies_waiting: 0,
    failing_controls: [],
    last_seen_at: daysAgo(1),
    sessions_30d: 0,
    discovered: false,
    owner_directory: null,
    ...overrides,
  };
}

describe("findingSeverity", () => {
  it("makes unapproved external actions critical only on high-risk agents", () => {
    expect(findingSeverity("OVS-1", "high")).toBe("critical");
    expect(findingSeverity("OVS-1", "low")).toBe("high");
  });

  it("ranks exposure and accountability high, excess access medium, dormant access low", () => {
    expect(findingSeverity("OVS-2", "low")).toBe("high");
    expect(findingSeverity("INV-1", "low")).toBe("high");
    expect(findingSeverity("flagged", "low")).toBe("high");
    expect(findingSeverity("ACC-3", "high")).toBe("medium");
    expect(findingSeverity("INS-1", "high")).toBe("medium");
    expect(findingSeverity("idle", "high")).toBe("low");
  });
});

describe("buildFindings", () => {
  it("returns nothing for a healthy, active agent", () => {
    expect(buildFindings([agent()], [], NOW)).toEqual([]);
  });

  it("turns each failing policy into a finding with its reason and fix prompt", () => {
    const findings = buildFindings(
      [agent({ failing_controls: ["OVS-2"] })],
      [
        {
          agent_id: "a1",
          control_id: "OVS-2",
          reason: "send_email is pre-allowed",
          fix_prompt: "Remove send_email",
          evaluated_at: daysAgo(2),
        },
      ],
      NOW,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      id: "a1:OVS-2",
      kind: "OVS-2",
      severity: "high",
      reason: "send_email is pre-allowed",
      fix_prompt: "Remove send_email",
      detected_at: daysAgo(2),
      agent: { id: "a1", name: "Invoice triage" },
    });
  });

  it("adds flagged agents, and idle agents only while they still hold access", () => {
    const idle = agent({ id: "idle", last_seen_at: daysAgo(IDLE_AFTER_DAYS + 5) });
    const idleNoAccess = agent({
      id: "bare",
      connectors_configured: 0,
      last_seen_at: daysAgo(90),
    });
    const neverSeen = agent({ id: "new", last_seen_at: null });
    const flagged = agent({ id: "flag", status: "flagged" });
    const kinds = buildFindings([idle, idleNoAccess, neverSeen, flagged], [], NOW).map((f) => f.id);
    expect(kinds).toEqual(["flag:flagged", "idle:idle"]);
  });

  it("sorts by severity, then high-risk agents first", () => {
    const findings = buildFindings(
      [
        agent({ id: "low-acc3", name: "A", failing_controls: ["ACC-3"] }),
        agent({ id: "low-ovs1", name: "B", failing_controls: ["OVS-1"] }),
        agent({ id: "high-ovs2", name: "C", risk_tier: "high", failing_controls: ["OVS-2"] }),
        agent({ id: "high-ovs1", name: "D", risk_tier: "high", failing_controls: ["OVS-1"] }),
      ],
      [],
      NOW,
    );
    expect(findings.map((f) => [f.id, f.severity])).toEqual([
      ["high-ovs1:OVS-1", "critical"],
      ["high-ovs2:OVS-2", "high"],
      ["low-ovs1:OVS-1", "high"],
      ["low-acc3:ACC-3", "medium"],
    ]);
    expect(summarizeFindings(findings)).toEqual({ critical: 1, high: 2, medium: 1, low: 0 });
  });
});

describe("requestSeverity", () => {
  it("gives a request the severity its finding has", () => {
    expect(requestSeverity("fix", "OVS-1", "high")).toBe("critical");
    expect(requestSeverity("fix", "OVS-1", "low")).toBe("high");
    expect(requestSeverity("fix", "ACC-3", "high")).toBe("medium");
    expect(requestSeverity("retire", null, "high")).toBe("low");
    expect(requestSeverity("fix", null, "low")).toBe("medium");
  });
});
