/**
 * The monitoring model (ADRs 0009–0012): action levels, testing types and the configuration check.
 */
import { describe, expect, it } from "vitest";
import {
  bashPattern,
  defaultActionLevel,
  isValidActionPattern,
  resolveActionLevel,
} from "./classify";
import { POLICIES, TESTING_TYPE_OF, deriveStatus, evaluate } from "./engine";
import type { ConfigSnapshot, ControlId, EvaluationContext, PolicyResult } from "./types";
import { CONTROL_IDS } from "./types";
import { EventLog, REGISTERED_AT, agent, connector, ctx, exception } from "./test-helpers";

const SEND = "mcp__mail__send_email";
const LIST = "mcp__mail__list_messages";
const MAIL = connector("mail", ["send_email", "list_messages"]);

function one(c: EvaluationContext, id: ControlId): PolicyResult {
  const r = POLICIES.find((p) => p.id === id)!.evaluate(c);
  if (!r) throw new Error(`${id} returned null`);
  return r;
}

function snapshot(
  files: ConfigSnapshot["files"],
  received_at: string,
  id = `snap-${received_at}`,
): ConfigSnapshot {
  return { id, agent_id: "agent-1", session_id: `s-${received_at}`, files, received_at };
}

describe("action levels (ADR 0011)", () => {
  it("defaults keep the first rule: external writes high, local writes medium, reads low", () => {
    expect(defaultActionLevel("external_write")).toBe("high");
    expect(defaultActionLevel("local_write")).toBe("medium");
    expect(defaultActionLevel("external_read")).toBe("low");
    expect(defaultActionLevel("internal")).toBe("low");
    expect(resolveActionLevel(SEND, [], undefined)).toEqual({ level: "high", pattern: null });
    expect(resolveActionLevel("Bash", ["gh"], undefined)).toEqual({
      level: "medium",
      pattern: null,
    });
  });

  it("an exact tool beats a server-wide override, which beats the default", () => {
    const o = { "mcp__mail__*": "medium", [SEND]: "high" } as const;
    expect(resolveActionLevel(SEND, [], o)).toEqual({ level: "high", pattern: SEND });
    expect(resolveActionLevel(LIST, [], o)).toEqual({ level: "medium", pattern: "mcp__mail__*" });
    expect(resolveActionLevel("mcp__github__create_issue", [], o).pattern).toBeNull();
  });

  it("a Bash run takes the highest level of its programs' overrides", () => {
    const o = { "Bash:gh": "high", "Bash:ls": "low" } as const;
    expect(resolveActionLevel("Bash", ["ls", "gh"], o)).toEqual({
      level: "high",
      pattern: "Bash:gh",
    });
    expect(resolveActionLevel("Bash", ["ls"], o)).toEqual({ level: "low", pattern: "Bash:ls" });
    // No program override: Bash's own level.
    expect(resolveActionLevel("Bash", ["cat"], { Bash: "low" })).toEqual({
      level: "low",
      pattern: "Bash",
    });
  });

  it("accepts only tool, server-wide and Bash program patterns", () => {
    for (const ok of [SEND, "mcp__mail__*", "mcp__claude_ai_Gmail__send", "Bash:gh", "WebFetch"]) {
      expect(isValidActionPattern(ok), ok).toBe(true);
    }
    for (const bad of ["", "mcp__mail", "Bash:", "Bash:rm -rf", "drop table", "a".repeat(201)]) {
      expect(isValidActionPattern(bad), bad).toBe(false);
    }
    expect(bashPattern("psql")).toBe("Bash:psql");
  });

  it("OVS-1: a medium action may run on its own; raising it to high needs approval", () => {
    const log = new EventLog();
    log.start("s1");
    log.run("s1", "mcp__jira__create_issue", "autonomous");
    log.end("s1");
    const base = { connectors: [connector("jira", ["create_issue"])], events: log.events };

    expect(one(ctx(base), "OVS-1").status).toBe("fail"); // default: external write = high
    const medium = ctx({ ...base, actionLevels: { "mcp__jira__*": "medium" } });
    expect(one(medium, "OVS-1")).toMatchObject({
      status: "not_applicable",
      reason: "No high-risk action has run yet",
    });
  });

  it("OVS-1: a Bash program marked high fails when it ran without approval, and names it", () => {
    const log = new EventLog();
    log.start("s1");
    log.run("s1", "Bash", "autonomous", "harness", ["gh"]);
    log.end("s1");
    const c = ctx({ events: log.events, actionLevels: { "Bash:gh": "high" } });
    const r = one(c, "OVS-1");
    expect(r.status).toBe("fail");
    expect(r.reason).toBe("Bash:gh ran 1 time without human approval in its latest session");
    expect(r.fix_prompt).toContain("`Bash:gh`");
    // Without the override, Bash is medium and OVS-1 doesn't apply.
    expect(one(ctx({ events: log.events }), "OVS-1").status).toBe("not_applicable");
  });

  it("OVS-1: an exception on the Bash program label covers it", () => {
    const log = new EventLog();
    log.start("s1");
    log.run("s1", "Bash", "autonomous", "harness", ["gh"]);
    const c = ctx({
      events: log.events,
      actionLevels: { "Bash:gh": "high" },
      exceptions: [exception("Bash:gh")],
    });
    expect(one(c, "OVS-1").status).toBe("pass");
  });

  it("OVS-2: follows levels for pre-allowed tools", () => {
    const pre = agent({ allowed_tools: [SEND] });
    expect(one(ctx({ agent: pre, connectors: [MAIL] }), "OVS-2").status).toBe("fail");
    const lowered = ctx({ agent: pre, connectors: [MAIL], actionLevels: { [SEND]: "medium" } });
    expect(one(lowered, "OVS-2")).toMatchObject({
      status: "pass",
      reason: "No high-risk action is pre-allowed",
    });
    // A read raised to high fails when the whole server is pre-allowed.
    const raised = ctx({
      agent: agent({ allowed_tools: ["mcp__mail__*"] }),
      connectors: [connector("mail", ["list_messages"])],
      actionLevels: { [LIST]: "high" },
    });
    expect(one(raised, "OVS-2")).toMatchObject({ status: "fail" });
    expect(one(raised, "OVS-2").reason).toContain("list_messages");
  });
});

describe("testing types (ADR 0010)", () => {
  it("every policy belongs to static or runtime testing", () => {
    for (const p of POLICIES) expect(p.testing_type).toBe(TESTING_TYPE_OF[p.id]);
    expect(CONTROL_IDS.every((id) => TESTING_TYPE_OF[id])).toBe(true);
  });

  it("switching a testing type off skips all of its policies", () => {
    const ids = (c: EvaluationContext) => evaluate(c).map((r) => r.control_id);
    expect(ids(ctx({ testing: { runtime: false } }))).toEqual(["INV-1", "OVS-2", "CFG-1"]);
    expect(ids(ctx({ testing: { static: false } }))).toEqual(["OVS-1", "ACC-3"]);
    expect(ids(ctx({ testing: { static: false, runtime: false } }))).toEqual([]);
    // Active testing has no policies yet, so switching it off changes nothing.
    expect(ids(ctx({ testing: { active: false } }))).toEqual(ids(ctx()));
  });
});

describe("CFG-1: configuration matches what was screened (ADR 0012)", () => {
  const T1 = "2026-11-21T11:00:00.000Z";
  const T2 = "2026-11-21T12:00:00.000Z";

  it("not applicable before any snapshot since registration", () => {
    expect(one(ctx(), "CFG-1")).toMatchObject({
      status: "not_applicable",
      reason: "No configuration check since registration yet",
    });
  });

  it("passes while the files keep the hashes of the first snapshot", () => {
    const files = { claude_md: "aaaa", settings: "bbbb", mcp_json: null };
    const c = ctx({ configSnapshots: [snapshot(files, T1), snapshot({ ...files }, T2)] });
    expect(one(c, "CFG-1")).toMatchObject({
      status: "pass",
      reason: "Configuration unchanged since it was screened",
      sources: ["harness"],
    });
  });

  it("fails and names the changed files, including a file that appeared", () => {
    const c = ctx({
      configSnapshots: [
        snapshot({ claude_md: "aaaa", settings: "bbbb", mcp_json: null }, T1),
        snapshot({ claude_md: "cccc", settings: "bbbb", mcp_json: "dddd" }, T2),
      ],
    });
    const r = one(c, "CFG-1");
    expect(r.status).toBe("fail");
    expect(r.reason).toBe("Configuration changed since it was screened: CLAUDE.md and .mcp.json");
    expect(r.fix_prompt).toContain("Re-register this folder with Runa");
  });

  it("ignores keys only one snapshot reports (an older hook version)", () => {
    const c = ctx({
      configSnapshots: [
        snapshot({ claude_md: "aaaa" }, T1),
        snapshot({ claude_md: "aaaa", skills_dir: "x" }, T2),
      ],
    });
    expect(one(c, "CFG-1").status).toBe("pass");
  });

  it("fails when a harness-reported run used a connector that was never registered", () => {
    const log = new EventLog();
    log.start("s1");
    log.run("s1", "mcp__github__create_issue", "human");
    log.run("s1", "mcp__runa__get_policy_status", "autonomous"); // our own connector: ignored
    const r = one(ctx({ connectors: [MAIL], events: log.events }), "CFG-1");
    expect(r.status).toBe("fail");
    expect(r.reason).toBe("github connector was used but never registered");
    expect(r.event_ids).toHaveLength(1);
  });

  it("self-reported runs and runs before registration don't count as unregistered", () => {
    const log = new EventLog("2026-11-21T09:00:00.000Z");
    log.run("old", "mcp__github__create_issue", "human"); // before REGISTERED_AT
    log.at("2026-11-21T11:00:00.000Z").start("s1", "self_reported");
    log.run("s1", "mcp__crm__update_record", "autonomous", "self_reported");
    expect(Date.parse(log.events[0]!.occurred_at)).toBeLessThan(Date.parse(REGISTERED_AT));
    expect(one(ctx({ events: log.events }), "CFG-1").status).toBe("not_applicable");
  });

  it("a change makes an approved agent 'approved, issues open'", () => {
    const approved = agent({ approved_at: T1, approved_by: "grc" });
    const c = ctx({
      agent: approved,
      configSnapshots: [snapshot({ settings: "a" }, T1), snapshot({ settings: "b" }, T2)],
    });
    expect(deriveStatus(approved, evaluate(c))).toBe("approved_with_issues");
  });
});

describe("self-reported runs keep the class their platform stated", () => {
  it("a non-MCP send_email stated as external_write is high", () => {
    expect(resolveActionLevel("send_email", [], undefined, "external_write").level).toBe("high");
    const log = new EventLog();
    log.start("s1", "self_reported");
    const run = log.run("s1", "send_email", "autonomous", "self_reported");
    run.tool_class = "external_write";
    expect(one(ctx({ events: log.events }), "OVS-1").status).toBe("fail");
  });
});

describe("the Security issues tab knows CFG-1", () => {
  it("ranks a configuration change as high", async () => {
    const { findingSeverity } = await import("./findings");
    expect(findingSeverity("CFG-1", "low")).toBe("high");
  });
});

describe("discovered agents (ADR 0016)", () => {
  it("need fixing (registering) even when every policy passes", () => {
    const pass: PolicyResult[] = [
      {
        control_id: "INV-1",
        status: "pass",
        reason: "",
        event_ids: [],
        sources: [],
        fix_prompt: null,
      },
    ];
    expect(deriveStatus(agent({ discovered: true }), pass)).toBe("needs_fixes");
    expect(deriveStatus(agent(), pass)).toBe("ready");
    expect(deriveStatus(agent({ discovered: true, flagged: true }), pass)).toBe("flagged");
  });
});
