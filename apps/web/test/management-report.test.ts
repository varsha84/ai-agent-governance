/** The management report: pure summary rules, and the loader against the test database. */
import { describe, expect, it } from "vitest";
import type {
  AgentListItem,
  FindingKind,
  FindingSeverity,
  FindingView,
  OwnerRequestView,
} from "@trappetarn/controls";
import { buildManagementReport, summarize } from "@/lib/management-report";
import type { RequirementCoverage } from "@/lib/report";
import { closeDbAfterAll, describeDb } from "./helpers";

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

function finding(a: AgentListItem, kind: FindingKind, severity: FindingSeverity): FindingView {
  return {
    id: `${a.id}:${kind}`,
    kind,
    severity,
    title: `Title ${kind}`,
    reason: "",
    action: "",
    fix_prompt: null,
    detected_at: null,
    agent: a,
    request: null,
  };
}

function request(over: Partial<OwnerRequestView>): OwnerRequestView {
  return {
    id: "r",
    kind: "fix",
    control_id: "OVS-2",
    title: "",
    requested_by: "Runa",
    requested_at: daysAgo(1),
    status: "open",
    closed_at: null,
    closed_by: null,
    channel: "message",
    message: "",
    agent: agent(),
    owner_directory: null,
    severity: "high",
    replied_at: null,
    replied_by: null,
    reply_note: null,
    ...over,
  };
}

const left = {
  full_name: "Bo",
  email: null,
  chat_handle: null,
  department: null,
  team: null,
  manager_name: null,
  employment_status: "left" as const,
};

describe("summarize", () => {
  const a = agent({ id: "a", name: "Alpha", risk_tier: "high", failing_controls: ["OVS-2"] });
  const b = agent({ id: "b", name: "Beta", owner_name: null, discovered: true });
  const c = agent({
    id: "c",
    name: "Gamma",
    owner_name: "Bo",
    owner_directory: left,
    source: "fixture",
    ai_act_level: "high",
    ai_act_confirmed: {
      level: "high",
      suggested_level: "high",
      decided_by: "Lisa",
      decided_at: daysAgo(2),
      reason: "",
    },
    last_seen_at: daysAgo(45),
  });
  const findings = [
    finding(a, "OVS-2", "critical"),
    finding(c, "OVS-2", "high"),
    finding(a, "ACC-3", "medium"),
    finding(c, "idle", "high"),
  ];
  const coverage: RequirementCoverage[] = [
    // Met, failing, and not covered by any policy.
    {
      framework: "gdpr",
      ref: "Art. 5",
      title: "",
      linked_controls: ["ACC-3"],
      passing: 3,
      failing: 0,
      other: 0,
    },
    {
      framework: "gdpr",
      ref: "Art. 32",
      title: "",
      linked_controls: ["OVS-2"],
      passing: 1,
      failing: 2,
      other: 0,
    },
    {
      framework: "gdpr",
      ref: "Art. 30",
      title: "",
      linked_controls: [],
      passing: 0,
      failing: 0,
      other: 0,
    },
  ] as RequirementCoverage[];
  const r = summarize({
    agents: [a, b, c],
    findings,
    findingSummary: { critical: 1, high: 2, medium: 1, low: 0 },
    requests: {
      requests: [
        request({ id: "1", requested_at: daysAgo(10) }),
        request({ id: "2" }),
        request({ id: "3", status: "resolved", closed_at: daysAgo(5) }),
        request({ id: "4", status: "resolved", closed_at: daysAgo(40) }),
      ],
      not_asked: 2,
    },
    coverage,
    now: NOW,
  });

  it("counts the estate, write access, owners and sample data", () => {
    expect(r.agents_total).toBe(3);
    expect(r.platforms).toBe(1);
    expect(r.discovered).toBe(1);
    expect(r.can_write).toBe(1);
    expect(r.read_only).toBe(2);
    expect(r.no_owner).toBe(1);
    expect(r.owner_left).toBe(1);
    expect(r.includes_sample_data).toBe(true);
  });

  it("ranks issues by worst severity then reach, and agents by critical then high", () => {
    expect(r.top_issues.map((i) => [i.kind, i.severity, i.agents])).toEqual([
      ["OVS-2", "critical", 2],
      ["idle", "high", 1],
      ["ACC-3", "medium", 1],
    ]);
    expect(r.top_agents.map((x) => [x.name, x.critical, x.high])).toEqual([
      ["Alpha", 1, 0],
      ["Gamma", 0, 2],
    ]);
    expect(r.agents_with_critical_or_high).toBe(2);
  });

  it("counts open, week-old and recently resolved requests", () => {
    expect(r.requests).toEqual({ open: 2, open_over_week: 1, resolved_recent: 1, not_asked: 2 });
  });

  it("reports framework readiness from coverage and failing policies", () => {
    const gdpr = r.frameworks.find((f) => f.framework === "gdpr")!;
    expect(gdpr).toMatchObject({
      requirements_total: 3,
      requirements_met: 1,
      requirements_failing: 1,
      requirements_open: 1,
      agents_total: 3,
    });
    expect(r.frameworks.map((f) => f.framework)).not.toContain("owasp_llm");
  });

  it("gives each agent one lifecycle verdict and counts AI Act levels", () => {
    const n = Object.fromEntries(r.lifecycle.map((l) => [l.key, l.n]));
    expect(n).toMatchObject({ decommission: 1, reassign: 1, fix: 1, fine: 0 });
    expect(r.ai_act.find((l) => l.level === "high")).toEqual({
      level: "high",
      agents: 1,
      confirmed: 1,
    });
  });

  it("has no request figures before requests can be stored", () => {
    const none = summarize({
      agents: [],
      findings: [],
      findingSummary: { critical: 0, high: 0, medium: 0, low: 0 },
      requests: null,
      coverage: [],
      now: NOW,
    });
    expect(none.requests).toBeNull();
    expect(none.top_issues).toEqual([]);
  });
});

closeDbAfterAll();

describeDb("buildManagementReport", () => {
  it("loads from the database and agrees with the inventory", async () => {
    const r = await buildManagementReport(true);
    expect(r.agents_total).toBeGreaterThanOrEqual(0);
    expect(r.lifecycle.reduce((s, l) => s + l.n, 0)).toBe(r.agents_total);
    expect(r.can_write + r.read_only).toBe(r.agents_total);
    expect(r.frameworks.length).toBe(4);
  });
});
