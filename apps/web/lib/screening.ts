/**
 * Runs the policy engine for one agent and appends evidence (architecture.md, "Control engine").
 * The engine is pure; this module does the I/O around it.
 */
import {
  evaluate,
  shouldWriteEvidence,
  toScreeningResults,
  type ActionLevel,
  type Agent,
  type ControlId,
  type EvaluationContext,
  type PolicyResult,
  type PolicySetting,
  type ScreeningResult,
  type TestingType,
} from "@trappetarn/controls";
import { substituteHost } from "./config";
import { askOwnerAboutNewFailures } from "./requests";
import {
  actionLevelSettings,
  configSnapshotsSince,
  connectorsFor,
  currentPolicySettings,
  overridesFrom,
  testingFrom,
  testingSettings,
  eventsFor,
  exceptionsFor,
  insertEvidence,
  latestEvidence,
  latestInstructionReview,
} from "./repository";

/** The governance team's settings that apply to every agent: loaded once for a re-screen of all. */
export interface GovernanceSettings {
  settings: EvaluationContext["settings"];
  actionLevels: Record<string, ActionLevel>;
  testing: Partial<Record<TestingType, boolean>>;
}

export async function loadGovernance(): Promise<GovernanceSettings> {
  const [settings, levels, testing] = await Promise.all([
    currentPolicySettings(),
    actionLevelSettings(),
    testingSettings(),
  ]);
  return { settings, actionLevels: overridesFrom(levels), testing: testingFrom(testing) };
}

export async function buildContext(
  agent: Agent,
  now = new Date(),
  /** Settings already loaded by the caller (one query set for a re-screen of every agent). */
  known?: GovernanceSettings,
): Promise<EvaluationContext> {
  const [connectors, exceptions, events, instructionReview, governance, configSnapshots] =
    await Promise.all([
      connectorsFor([agent.id]),
      exceptionsFor([agent.id]),
      eventsFor(agent.id),
      latestInstructionReview(agent.id),
      known ?? loadGovernance(),
      configSnapshotsSince(agent.id, agent.registered_at),
    ]);
  return {
    agent,
    connectors,
    exceptions,
    events,
    instructionReview,
    settings: governance.settings,
    actionLevels: governance.actionLevels,
    testing: governance.testing,
    configSnapshots,
    now: now.toISOString(),
  };
}

/**
 * Evaluates every enabled policy for the agent and appends an evidence row where the status or
 * reason changed (or always, on a re-check). Returns the fresh results.
 */
export async function screenAgent(
  agent: Agent,
  isRecheck = false,
  /** Evaluation time. Only the seed passes one, to replay history; live calls use now. */
  at: Date | null = null,
): Promise<PolicyResult[]> {
  const [ctx, latest] = await Promise.all([
    buildContext(agent, at ?? new Date()),
    latestEvidence([agent.id]),
  ]);
  const results = evaluate(ctx);
  const previous = new Map(latest.map((e) => [e.control_id, e]));
  const toWrite = results
    .filter((r) => shouldWriteEvidence(previous.get(r.control_id), r, isRecheck))
    .map((result) => ({ result, params: evidenceParams(ctx, result.control_id) }));
  if (toWrite.length) {
    await insertEvidence(agent.id, toWrite, at);
    // F33: a policy that just started failing is a request to the owner, sent by Runa itself.
    await askOwnerAboutNewFailures(
      agent,
      toWrite
        .map((w) => w.result)
        .filter((r) => r.status === "fail" && previous.get(r.control_id)?.status !== "fail"),
      at,
    );
  }
  return results;
}

/**
 * Registration's screening, tried twice. The agent row is already saved when this runs, so a failed
 * screening used to leave an agent with no evidence at all (it then showed 0/0). A failed write drops
 * the database pool (lib/db.ts), so the second try runs on fresh connections. Retrying can't duplicate
 * evidence: screenAgent only writes results that differ from the latest row.
 */
export async function screenNewRegistration(agent: Agent): Promise<PolicyResult[]> {
  try {
    return await screenAgent(agent);
  } catch (err) {
    console.warn(`[screening] first screening of ${agent.id} failed, retrying once`, err);
    return screenAgent(agent);
  }
}

/**
 * The settings a result was evaluated under, stored on its evidence row so history stays explainable
 * after a change (F28). OVS-1 and OVS-2 also store the action level overrides in force (ADR 0011).
 */
function evidenceParams(
  ctx: EvaluationContext,
  id: ControlId,
): Record<string, string | number | boolean> {
  const params = { ...(ctx.settings[id]?.params ?? {}) };
  const levels = ctx.actionLevels ?? {};
  if ((id === "OVS-1" || id === "OVS-2") && Object.keys(levels).length > 0) {
    params.action_levels = JSON.stringify(levels);
  }
  return params;
}

/** A governance-team change that applies to every agent (a policy, an action level, a testing type). */
export interface GovernanceChange {
  /** Policies the change touches: each gets a `grc` row with its new result. */
  controls: ControlId[];
  /** Policies the change switched off: each gets a "switched off" row instead. */
  switchedOff: ControlId[];
  /** The reason on those rows, e.g. "Switched off by Lisa". */
  offReason: string;
}

/**
 * F28, ADRs 0010–0011: re-screens one agent after the governance team changed a rule. Results that
 * changed get a row as usual. Each policy the change touches always gets a row, marked `grc`: its new
 * result, or a "switched off" row. Every row stores the settings it was evaluated under.
 */
export async function rescreenAfterGovernanceChange(
  agent: Agent,
  change: GovernanceChange,
  governance: GovernanceSettings,
): Promise<void> {
  const [ctx, latest] = await Promise.all([
    buildContext(agent, new Date(), governance),
    latestEvidence([agent.id]),
  ]);
  const previous = new Map(latest.map((e) => [e.control_id, e]));
  const rows: PolicyResult[] = [];
  for (const r of evaluate(ctx)) {
    if (change.controls.includes(r.control_id)) {
      rows.push({ ...r, sources: [...new Set([...r.sources, "grc" as const])] });
    } else if (shouldWriteEvidence(previous.get(r.control_id), r, false)) {
      rows.push(r);
    }
  }
  for (const id of change.switchedOff) {
    rows.push({
      control_id: id,
      status: "not_applicable",
      reason: change.offReason,
      fix_prompt: null,
      event_ids: [],
      sources: ["grc"],
    });
  }
  if (!rows.length) return;
  await insertEvidence(
    agent.id,
    rows.map((result) => ({ result, params: evidenceParams(ctx, result.control_id) })),
  );
  await askOwnerAboutNewFailures(
    agent,
    rows.filter((r) => r.status === "fail" && previous.get(r.control_id)?.status !== "fail"),
    null,
  );
}

/** F28: a policy was switched on or off, or its setting changed. */
export async function rescreenAfterPolicyChange(
  agent: Agent,
  change: PolicySetting,
  governance: GovernanceSettings,
): Promise<void> {
  await rescreenAfterGovernanceChange(
    agent,
    {
      controls: [change.control_id],
      switchedOff: change.enabled ? [] : [change.control_id],
      offReason: `Switched off by ${change.changed_by}`,
    },
    governance,
  );
}

/** Results as returned to the user's Claude (F22), with our host filled into fix prompts. */
export function screeningResults(results: PolicyResult[]): ScreeningResult[] {
  return toScreeningResults(results).map((r) => ({
    ...r,
    reason: substituteHost(r.reason),
    fix_prompt: r.fix_prompt === null ? null : substituteHost(r.fix_prompt),
  }));
}
