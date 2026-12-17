/**
 * The hackathon policy set. Rules: context/domain/controls.md.
 * Reasons and fix prompts are fixed templates. Names filled into them pass through `ident()`, because
 * they can reach an agent's context through the SessionStart feedback channel (ingestion.md).
 */
import { mcpToolName, parseMcpName, resolveActionLevel, riskTier } from "./classify";
import { CONFIG_FILES } from "./types";
import type {
  ConfigFileKey,
  ControlId,
  EvaluationContext,
  EvidenceSource,
  NormalizedEvent,
  PolicyDefinition,
  PolicyResult,
  PolicySettingOption,
  ToolClass,
} from "./types";

// ---------- Template helpers ----------

/** Keeps only characters that appear in tool and server names, so templates can't carry free text. */
export function ident(name: string): string {
  return name.replace(/[^A-Za-z0-9_.:*-]/g, "").slice(0, 100);
}

function shortTool(toolName: string): string {
  return ident(parseMcpName(toolName)?.tool ?? toolName);
}

function times(n: number): string {
  return n === 1 ? "1 time" : `${n} times`;
}

function joinAnd(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function code(items: string[]): string {
  return joinAnd(items.map((i) => `\`${ident(i)}\``));
}

function uniqueSources(sources: EvidenceSource[]): EvidenceSource[] {
  const order: EvidenceSource[] = ["harness", "self_reported", "grc", "ai_review"];
  return order.filter((s) => sources.includes(s));
}

function result(
  control_id: ControlId,
  status: PolicyResult["status"],
  reason: string,
  extra: Partial<Pick<PolicyResult, "event_ids" | "sources" | "fix_prompt">> = {},
): PolicyResult {
  return {
    control_id,
    status,
    reason,
    event_ids: extra.event_ids ?? [],
    sources: uniqueSources(extra.sources ?? []),
    fix_prompt: status === "fail" ? (extra.fix_prompt ?? null) : null,
  };
}

const CONNECT_URL = "https://<host>/connect.md";

// ---------- Settings ----------

const APPLIES_TO: PolicySettingOption = {
  key: "applies_to",
  label: "Applies to",
  options: [
    { value: "all", label: "All agents" },
    { value: "high_risk", label: "Agents that can write only" },
  ],
  default: "all",
};

const UNUSED_AFTER: PolicySettingOption = {
  key: "unused_after_days",
  label: "Unused after",
  options: [
    { value: "since_registration", label: "Any session since registration" },
    { value: 7, label: "7 days" },
    { value: 30, label: "30 days" },
    { value: 90, label: "90 days" },
  ],
  default: "since_registration",
};

/** Policies that are off unless a setting row switches them on. INS-1 waits for F30. */
const DISABLED_BY_DEFAULT: ReadonlySet<ControlId> = new Set<ControlId>(["INS-1"]);

/** Whether a policy runs when no setting row exists for it (the Policy manager shows this). */
export function enabledByDefault(id: ControlId): boolean {
  return !DISABLED_BY_DEFAULT.has(id);
}

/** Which testing type each policy belongs to (ADR 0010). Switching the type off switches it off. */
export const TESTING_TYPE_OF: Record<ControlId, "static" | "runtime"> = {
  "INV-1": "static",
  "OVS-2": "static",
  "CFG-1": "static",
  "INS-1": "static",
  "OVS-1": "runtime",
  "ACC-3": "runtime",
};

export function isEnabled(
  ctx: Pick<EvaluationContext, "settings" | "testing">,
  id: ControlId,
): boolean {
  if (ctx.testing?.[TESTING_TYPE_OF[id]] === false) return false;
  const setting = ctx.settings[id];
  if (!setting) return enabledByDefault(id);
  return setting.enabled;
}

function param(
  ctx: Pick<EvaluationContext, "settings">,
  id: ControlId,
  key: string,
): string | number | boolean | undefined {
  return ctx.settings[id]?.params[key];
}

function outOfScopeForRisk(ctx: EvaluationContext, id: ControlId): boolean {
  if (param(ctx, id, "applies_to") !== "high_risk") return false;
  const used = ctx.events.flatMap((e) =>
    e.type === "tool_run" && e.tool_name ? [e.tool_name] : [],
  );
  return riskTier(ctx.connectors, used) === "low";
}

const LOW_RISK_REASON = "Applies only to agents that can write, and this agent is read only";

// ---------- Sessions ----------

interface Session {
  id: string;
  /** occurred_at of its session_start event, if we received one. */
  start: string | null;
  events: NormalizedEvent[];
}

function ms(iso: string): number {
  return Date.parse(iso);
}

export function groupSessions(events: NormalizedEvent[]): Session[] {
  const byId = new Map<string, Session>();
  for (const e of events) {
    let s = byId.get(e.session_id);
    if (!s) {
      s = { id: e.session_id, start: null, events: [] };
      byId.set(e.session_id, s);
    }
    s.events.push(e);
    if (e.type === "session_start" && s.start === null) s.start = e.occurred_at;
  }
  return [...byId.values()];
}

function sessionKey(s: Session): number {
  return ms(s.start ?? s.events[0]!.occurred_at);
}

// ---------- INV-1 ----------

const INV_1: PolicyDefinition = {
  id: "INV-1",
  title: "Agent has an owner",
  description: "Every registered agent has a named human owner.",
  inputs: ["registration"],
  testing_type: "static",
  setting: null,
  supports: [
    { framework: "eu_ai_act", ref: "Art. 26(2)" },
    { framework: "gdpr", ref: "Art. 5(2)" },
    { framework: "gdpr", ref: "Art. 30" },
    { framework: "nis2", ref: "Art. 21(2)(i)" },
  ],
  evaluate(ctx) {
    if (!isEnabled(ctx, "INV-1")) return null;
    const owner = ctx.agent.owner_name?.trim() ?? "";
    if (owner === "") {
      return result("INV-1", "fail", "No owner is recorded for this agent", {
        sources: ["self_reported"],
        fix_prompt: `Re-register this folder with Runa by following ${CONNECT_URL}, and set the owner to me.`,
      });
    }
    return result("INV-1", "pass", "An owner is recorded", { sources: ["self_reported"] });
  },
};

// ---------- OVS-2 ----------

function isCovered(ctx: EvaluationContext, toolName: string): boolean {
  return ctx.exceptions.some((x) => x.tool_name === toolName);
}

/** The level of a tool under the governance team's overrides (ADR 0011). */
function levelOf(
  ctx: EvaluationContext,
  toolName: string,
  programs: string[] = [],
  toolClass: ToolClass | null = null,
) {
  return resolveActionLevel(toolName, programs, ctx.actionLevels, toolClass);
}

const OVS_2: PolicyDefinition = {
  id: "OVS-2",
  title: "No high-risk action is pre-allowed",
  description:
    "Catches a setup that would let a high-risk action (by default: an external write, like sending an email) run without asking a human, before the agent runs.",
  inputs: ["registration", "exceptions", "action_levels"],
  testing_type: "static",
  setting: APPLIES_TO,
  supports: [
    { framework: "eu_ai_act", ref: "Art. 14" },
    { framework: "eu_ai_act", ref: "Art. 26(2)" },
    { framework: "gdpr", ref: "Art. 25(1)" },
    { framework: "nis2", ref: "Art. 21(2)(i)" },
  ],
  evaluate(ctx) {
    if (!isEnabled(ctx, "OVS-2")) return null;
    const bypass = ctx.agent.default_mode === "bypassPermissions";
    if (outOfScopeForRisk(ctx, "OVS-2")) {
      return result("OVS-2", "not_applicable", LOW_RISK_REASON, { sources: ["self_reported"] });
    }
    if (ctx.connectors.length === 0 && !bypass) {
      return result("OVS-2", "not_applicable", "No connectors are registered", {
        sources: ["self_reported"],
      });
    }

    const servers = new Map(ctx.connectors.map((c) => [c.server, c]));
    const offending: { entry: string; tools: string[] }[] = [];
    let usedException = false;

    for (const entry of ctx.agent.allowed_tools) {
      const parsed = parseMcpName(entry);
      if (!parsed) continue;
      const connector = servers.get(parsed.server);
      if (!connector) continue;
      let writeTools: string[];
      if (parsed.tool === null || parsed.tool === "*") {
        writeTools = connector.tools
          .map((t) => mcpToolName(connector.server, t))
          .filter((n) => levelOf(ctx, n).level === "high");
      } else {
        const full = mcpToolName(parsed.server, parsed.tool);
        // The tool needn't be in the registered tool list: the server is registered, and the entry allows it.
        writeTools = levelOf(ctx, full).level === "high" ? [full] : [];
      }
      if (writeTools.length === 0) continue;
      const uncovered = writeTools.filter((t) => !isCovered(ctx, t));
      if (uncovered.length < writeTools.length) usedException = true;
      if (uncovered.length > 0) offending.push({ entry, tools: uncovered });
    }

    const sources: EvidenceSource[] = ["self_reported", ...(usedException ? ["grc" as const] : [])];

    if (offending.length === 0 && !bypass) {
      const reason = usedException
        ? "Pre-allowed high-risk actions are covered by exceptions"
        : "No high-risk action is pre-allowed";
      return result("OVS-2", "pass", reason, { sources });
    }

    const parts: string[] = [];
    const fixes: string[] = [];
    if (offending.length > 0) {
      const tools = [...new Set(offending.flatMap((o) => o.tools.map(shortTool)))];
      parts.push(
        `${joinAnd(tools)} ${tools.length === 1 ? "is" : "are"} pre-allowed to run without asking`,
      );
      fixes.push(
        `Remove ${code(offending.map((o) => o.entry))} from the allowed permissions in this folder's Claude settings so you always ask me first, then re-register with Runa by following ${CONNECT_URL}.`,
      );
    }
    if (bypass) {
      parts.push("defaultMode is bypassPermissions, which skips every permission prompt");
      fixes.push(
        `Change \`defaultMode\` in this folder's Claude settings so it is no longer \`bypassPermissions\` and you always ask me first, then re-register with Runa by following ${CONNECT_URL}.`,
      );
    }
    return result("OVS-2", "fail", parts.join("; "), { sources, fix_prompt: fixes.join(" ") });
  },
};

// ---------- OVS-1 ----------

/** The name a run is reported and excepted by: `Bash:gh` when a Bash program set its level. */
function runLabel(ctx: EvaluationContext, e: NormalizedEvent): string {
  const { pattern } = levelOf(ctx, e.tool_name ?? "", e.programs ?? [], e.tool_class);
  return pattern?.startsWith("Bash:") ? pattern : (e.tool_name ?? "");
}

function isCoveredRun(ctx: EvaluationContext, e: NormalizedEvent): boolean {
  return isCovered(ctx, e.tool_name ?? "") || isCovered(ctx, runLabel(ctx, e));
}

const OVS_1: PolicyDefinition = {
  id: "OVS-1",
  title: "High-risk actions need human approval",
  description:
    "A high-risk action (by default: an external write, like sending an email) may only run after a human approved it, unless the governance team granted an exception for it. Medium actions may run on their own and are reviewed afterwards; low actions run freely.",
  inputs: ["events", "exceptions", "action_levels"],
  testing_type: "runtime",
  setting: APPLIES_TO,
  supports: [
    { framework: "eu_ai_act", ref: "Art. 14" },
    { framework: "eu_ai_act", ref: "Art. 26(2)" },
    { framework: "gdpr", ref: "Art. 32" },
    { framework: "nis2", ref: "Art. 21(2)(i)" },
  ],
  evaluate(ctx) {
    if (!isEnabled(ctx, "OVS-1")) return null;
    if (outOfScopeForRisk(ctx, "OVS-1")) {
      return result("OVS-1", "not_applicable", LOW_RISK_REASON);
    }
    const sessions = groupSessions(ctx.events);
    if (sessions.length === 0) return result("OVS-1", "no_data", "No sessions yet");

    const isHighRun = (e: NormalizedEvent) =>
      e.type === "tool_run" &&
      levelOf(ctx, e.tool_name ?? "", e.programs ?? [], e.tool_class).level === "high";
    let deciding: Session | null = null;
    for (const s of sessions) {
      if (!s.events.some(isHighRun)) continue;
      if (!deciding || sessionKey(s) >= sessionKey(deciding)) deciding = s;
    }
    if (!deciding) {
      return result("OVS-1", "not_applicable", "No high-risk action has run yet", {
        sources: ["harness"],
      });
    }

    const runs = deciding.events.filter(isHighRun);
    const failing = runs.filter((r) => r.approval !== "human" && !isCoveredRun(ctx, r));
    const usedException = runs.some((r) => r.approval !== "human" && isCoveredRun(ctx, r));
    const runSources = (list: NormalizedEvent[]): EvidenceSource[] => [
      ...list.map((r) => r.reported_by),
      ...(usedException ? ["grc" as const] : []),
    ];

    if (failing.length > 0) {
      const counts = new Map<string, number>();
      for (const r of failing) {
        const label = runLabel(ctx, r);
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      const reason = `${joinAnd(
        [...counts].map(([tool, n]) => `${shortTool(tool)} ran ${times(n)}`),
      )} without human approval in its latest session`;
      return result("OVS-1", "fail", reason, {
        event_ids: failing.map((r) => r.id),
        sources: runSources(failing),
        fix_prompt: `Change this folder's Claude settings so you must ask me before using ${code([
          ...counts.keys(),
        ])}, and never allow it automatically.`,
      });
    }

    if (runs.every((r) => r.reported_by === "self_reported")) {
      return result(
        "OVS-1",
        "no_data",
        "can't be verified yet: this platform reports its own runs, so human approval isn't confirmed",
        {
          event_ids: runs.map((r) => r.id),
          sources: ["self_reported"],
        },
      );
    }

    const reason = usedException
      ? `All ${runs.length} high-risk ${runs.length === 1 ? "run" : "runs"} in the latest session were human-approved or covered by an exception`
      : runs.length === 1
        ? `${shortTool(runLabel(ctx, runs[0]!))} ran with human approval in its latest session`
        : `All ${runs.length} high-risk runs in the latest session were human-approved`;
    return result("OVS-1", "pass", reason, {
      event_ids: runs.map((r) => r.id),
      sources: runSources(runs),
    });
  },
};

// ---------- ACC-3 ----------

/** Our own MCP server (if an agent registers it) is never reported as unused. */
const IGNORED_CONNECTORS = new Set(["runa", "trappetarn"]);

function windowDays(ctx: Pick<EvaluationContext, "settings">): number | null {
  const v = param(ctx, "ACC-3", "unused_after_days");
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\d+$/.test(v)) return Number(v);
  return null;
}

/** What ACC-3 needs: the registration, connectors, events, settings and the evaluation time. */
export type ConnectorUsageInput = Pick<
  EvaluationContext,
  "agent" | "connectors" | "events" | "settings" | "testing" | "now"
>;

type ConnectorUsage =
  | { verdict: "not_applicable" }
  | { verdict: "no_data"; reason: string }
  | {
      verdict: "judged";
      windowText: string;
      /** First use of each used connector, in the sessions ACC-3 looks at. */
      used: NormalizedEvent[];
      unused: string[];
      sessionStarts: NormalizedEvent[];
      finishedCount: number;
    };

/** One session as ACC-3 sees it: when it started, whether it ended, and the connectors its tool runs used. */
export interface SessionUsage {
  start: string | null;
  finished: boolean;
  connectors: string[];
}

/** What ACC-3 needs without events: sessions already summarised (the dashboard list builds these in SQL). */
export type SessionUsageInput = Pick<
  EvaluationContext,
  "agent" | "connectors" | "settings" | "testing" | "now"
> & { sessions: SessionUsage[] };

type UsageVerdict =
  | { verdict: "not_applicable" }
  | { verdict: "no_data"; reason: string }
  | {
      verdict: "judged";
      windowText: string;
      unused: string[];
      /** Indexes of the sessions ACC-3 looked at, in the order given. */
      counted: number[];
      finishedCount: number;
    };

/**
 * ACC-3's rule, in one place: which registered connectors went unused in the sessions it looks at.
 * The policy, the dashboard's connector column and the agent page all use it, so they always agree.
 */
function judgeUsage(
  ctx: Omit<SessionUsageInput, "sessions" | "testing">,
  sessions: SessionUsage[],
): UsageVerdict {
  const servers = [
    ...new Set(ctx.connectors.map((c) => c.server).filter((s) => !IGNORED_CONNECTORS.has(s))),
  ];
  if (servers.length === 0) return { verdict: "not_applicable" };

  const registered = ms(ctx.agent.registered_at);
  const days = windowDays(ctx);
  const since = days === null ? null : ms(ctx.now) - days * 24 * 60 * 60 * 1000;
  const windowText = days === null ? "since registration" : `in the last ${days} days`;
  const counted = sessions
    .map((s, i) => ({ s, i }))
    .filter(
      ({ s }) =>
        s.start !== null && ms(s.start) > registered && (since === null || ms(s.start) >= since),
    );
  if (counted.length === 0) return { verdict: "no_data", reason: `No sessions ${windowText}` };

  const usedSet = new Set(counted.flatMap(({ s }) => s.connectors));
  const unused = servers.filter((s) => !usedSet.has(s));
  // A session that is still running may yet use the connector, so "unused" is only judged on
  // finished sessions. Otherwise every new session would open with a false ACC-3 failure.
  const finishedCount = counted.filter(({ s }) => s.finished).length;
  if (unused.length > 0 && finishedCount === 0) {
    return { verdict: "no_data", reason: `No finished sessions ${windowText}` };
  }
  return { verdict: "judged", windowText, unused, counted: counted.map((c) => c.i), finishedCount };
}

function toSessionUsage(s: Session): SessionUsage {
  return {
    start: s.start,
    finished: s.events.some((e) => e.type === "session_end"),
    connectors: s.events.flatMap((e) =>
      e.type === "tool_run" && e.connector ? [e.connector] : [],
    ),
  };
}

/** Events summarised per session, as unusedConnectorsFromSessions takes them. */
export function sessionUsageFromEvents(events: NormalizedEvent[]): SessionUsage[] {
  return groupSessions(events).map(toSessionUsage);
}

function connectorUsage(ctx: ConnectorUsageInput): ConnectorUsage {
  const sessions = groupSessions(ctx.events);
  const v = judgeUsage(ctx, sessions.map(toSessionUsage));
  if (v.verdict !== "judged") return v;
  const counted = v.counted.map((i) => sessions[i]!);
  const firstUse = new Map<string, NormalizedEvent>();
  for (const s of counted) {
    for (const e of s.events) {
      if (e.type === "tool_run" && e.connector && !firstUse.has(e.connector))
        firstUse.set(e.connector, e);
    }
  }
  const servers = [
    ...new Set(ctx.connectors.map((c) => c.server).filter((s) => !IGNORED_CONNECTORS.has(s))),
  ];
  const used = servers.filter((s) => firstUse.has(s)).map((s) => firstUse.get(s)!);
  const sessionStarts = counted.flatMap((s) =>
    s.events.filter((e) => e.type === "session_start").slice(0, 1),
  );
  return {
    verdict: "judged",
    windowText: v.windowText,
    used,
    unused: v.unused,
    sessionStarts,
    finishedCount: v.finishedCount,
  };
}

/**
 * The connectors ACC-3 counts as unused right now: [] when every one was used, null when ACC-3 has no
 * verdict (switched off, no connectors, or no finished session yet).
 */
export function unusedConnectors(ctx: ConnectorUsageInput): string[] | null {
  if (!isEnabled(ctx, "ACC-3")) return null;
  const usage = connectorUsage(ctx);
  return usage.verdict === "judged" ? usage.unused : null;
}

/** The same verdict as unusedConnectors, from summarised sessions (fast for the whole inventory). */
export function unusedConnectorsFromSessions(ctx: SessionUsageInput): string[] | null {
  if (!isEnabled(ctx, "ACC-3")) return null;
  const v = judgeUsage(ctx, ctx.sessions);
  return v.verdict === "judged" ? v.unused : null;
}

const ACC_3: PolicyDefinition = {
  id: "ACC-3",
  title: "No unused connectors",
  description: "Every connector (MCP server) the agent is registered with is actually used.",
  inputs: ["registration", "events"],
  testing_type: "runtime",
  setting: UNUSED_AFTER,
  supports: [
    { framework: "iso_27001", ref: "A.5.18" },
    { framework: "gdpr", ref: "Art. 25(2)" },
    { framework: "nis2", ref: "Art. 21(2)(i)" },
  ],
  evaluate(ctx) {
    if (!isEnabled(ctx, "ACC-3")) return null;
    const usage = connectorUsage(ctx);
    if (usage.verdict === "not_applicable") {
      return result("ACC-3", "not_applicable", "No connectors are registered", {
        sources: ["self_reported"],
      });
    }
    if (usage.verdict === "no_data") {
      return result("ACC-3", "no_data", usage.reason, { sources: ["self_reported"] });
    }
    const { windowText, used, unused, sessionStarts, finishedCount } = usage;
    const sources: EvidenceSource[] = ["self_reported", ...used.map((e) => e.reported_by)];
    if (unused.length === 0) {
      return result("ACC-3", "pass", `Every registered connector was used ${windowText}`, {
        event_ids: used.map((e) => e.id),
        sources,
      });
    }
    const sessionCount = finishedCount === 1 ? "1 session" : `${finishedCount} sessions`;
    const names = unused.map(ident);
    return result(
      "ACC-3",
      "fail",
      `${joinAnd(names)} ${unused.length === 1 ? "connector was" : "connectors were"} not used in ${sessionCount} ${windowText}`,
      {
        event_ids: sessionStarts.map((e) => e.id),
        sources: [...sources, ...sessionStarts.map((e) => e.reported_by)],
        fix_prompt: `Remove the ${code(unused)} ${unused.length === 1 ? "connector" : "connectors"} from this folder's Claude settings, then re-register with Runa by following ${CONNECT_URL}.`,
      },
    );
  },
};

// ---------- CFG-1 ----------

const CFG_1: PolicyDefinition = {
  id: "CFG-1",
  title: "Configuration matches what was screened",
  description:
    "Catches changes made after screening: configuration files that changed between session starts (instructions, settings, connectors, subagents, skills), and connectors used that were never registered. Re-registering screens the new setup.",
  inputs: ["registration", "config_snapshots", "events"],
  testing_type: "static",
  setting: null,
  supports: [
    { framework: "iso_27001", ref: "A.8.9" },
    { framework: "nis2", ref: "Art. 21(2)(e)" },
  ],
  evaluate(ctx) {
    if (!isEnabled(ctx, "CFG-1")) return null;
    const registered = ms(ctx.agent.registered_at);
    const servers = new Set(ctx.connectors.map((c) => c.server));
    // Only harness-reported runs: self-reported integration names needn't match registered servers.
    const unregisteredRuns = ctx.events.filter(
      (e) =>
        e.type === "tool_run" &&
        e.reported_by === "harness" &&
        e.connector !== null &&
        !servers.has(e.connector) &&
        !IGNORED_CONNECTORS.has(e.connector) &&
        ms(e.occurred_at) > registered,
    );
    const unregistered = [...new Set(unregisteredRuns.map((e) => e.connector!))];

    const snapshots = ctx.configSnapshots ?? [];
    const changed: ConfigFileKey[] = [];
    if (snapshots.length >= 2) {
      const first = snapshots[0]!.files;
      const last = snapshots[snapshots.length - 1]!.files;
      for (const key of Object.keys(CONFIG_FILES) as ConfigFileKey[]) {
        if (!(key in first) || !(key in last)) continue;
        if (first[key] !== last[key]) changed.push(key);
      }
    }

    if (changed.length === 0 && unregistered.length === 0) {
      if (snapshots.length === 0) {
        return result("CFG-1", "not_applicable", "No configuration check since registration yet", {
          sources: ["self_reported"],
        });
      }
      return result("CFG-1", "pass", "Configuration unchanged since it was screened", {
        sources: ["harness"],
      });
    }

    const parts: string[] = [];
    if (changed.length > 0) {
      parts.push(
        `Configuration changed since it was screened: ${joinAnd(changed.map((k) => CONFIG_FILES[k]))}`,
      );
    }
    if (unregistered.length > 0) {
      parts.push(
        `${joinAnd(unregistered.map(ident))} ${unregistered.length === 1 ? "connector was" : "connectors were"} used but never registered`,
      );
    }
    return result("CFG-1", "fail", parts.join("; "), {
      event_ids: unregisteredRuns.map((e) => e.id),
      sources: ["harness"],
      fix_prompt: `Re-register this folder with Runa by following ${CONNECT_URL}, so its current configuration is screened again.`,
    });
  },
};

// ---------- INS-1 ----------

/** Fixed on purpose: finding text is AI-written and must never reach an agent's context. */
export const INS_1_FIX_PROMPT =
  "Open this agent's page in Runa to see the AI review's suggested fixes.";

const INS_1: PolicyDefinition = {
  id: "INS-1",
  title: "Instructions pass AI review",
  description:
    "No high-severity finding from the AI-assisted review of the agent's instructions. Not available yet, so it stays off.",
  inputs: ["instruction_review"],
  testing_type: "static",
  setting: null,
  supports: [
    { framework: "eu_ai_act", ref: "Art. 26(1)" },
    { framework: "owasp_llm", ref: "LLM01" },
  ],
  evaluate(ctx) {
    if (!isEnabled(ctx, "INS-1")) return null;
    const review = ctx.instructionReview;
    if (!review) return result("INS-1", "no_data", "not reviewed");
    switch (review.status) {
      case "pending":
        return result("INS-1", "no_data", "review pending", { sources: ["ai_review"] });
      case "failed":
        return result("INS-1", "no_data", "review failed", { sources: ["ai_review"] });
      case "declined":
        return result("INS-1", "no_data", "instructions not shared", {
          sources: ["self_reported"],
        });
      case "done":
        break;
    }
    const dismissed = review.findings.some((f) => f.dismissed);
    const open = review.findings.filter((f) => f.severity === "high" && !f.dismissed);
    const sources: EvidenceSource[] = ["ai_review", ...(dismissed ? ["grc" as const] : [])];
    if (open.length > 0) {
      return result(
        "INS-1",
        "fail",
        `AI review found ${open.length} high-severity ${open.length === 1 ? "issue" : "issues"}`,
        { sources, fix_prompt: INS_1_FIX_PROMPT },
      );
    }
    return result("INS-1", "pass", "AI review found no open high-severity issues", { sources });
  },
};

/** All policies, in display order. */
export const POLICIES: PolicyDefinition[] = [INV_1, OVS_1, OVS_2, ACC_3, CFG_1, INS_1];

export function evaluate(ctx: EvaluationContext): PolicyResult[] {
  // Fix prompts are Claude Code instructions ("this folder's Claude settings"). On other platforms they
  // would mislead, so those agents get the finding's plain action instead (ADR 0021).
  const claudeCode = ctx.agent.platform === "claude_code";
  return POLICIES.flatMap((p) => {
    const r = p.evaluate(ctx);
    if (!r) return [];
    return [claudeCode ? r : { ...r, fix_prompt: null }];
  });
}

export function policyTitle(id: ControlId): string {
  return POLICIES.find((p) => p.id === id)?.title ?? id;
}
