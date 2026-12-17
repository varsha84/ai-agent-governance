/**
 * ADR 0011: the governance team's action levels. Low actions run freely, medium ones run on their own
 * and are reviewed afterwards, high ones need a human to approve each run (OVS-1, OVS-2). Every change
 * is stored (append-only), recorded as evidence and re-screens every agent.
 */
import { SharedResult } from "./shared-result";
import {
  ACTION_LEVELS,
  classifyTool,
  defaultActionLevel,
  isValidActionPattern,
  parseActionName,
  resolveActionLevel,
  type ActionLevel,
  type ActionLevelSetting,
  type ActionLevelView,
} from "@trappetarn/controls";
import { rescreenEveryAgent } from "./policies";
import {
  actionLevelSettings,
  insertActionLevel,
  knownActions,
  listAgents,
  overridesFrom,
} from "./repository";
import { rescreenAfterGovernanceChange } from "./screening";

export const MAX_CHANGED_BY_LENGTH = 80;

const RANK: Record<ActionLevel, number> = { high: 0, medium: 1, low: 2 };

function view(
  pattern: string,
  agents: number,
  settings: Map<string, ActionLevelSetting>,
  overrides: Record<string, ActionLevel>,
): ActionLevelView {
  const { tool, programs } = parseActionName(pattern);
  const wildcard = pattern.endsWith("__*");
  const resolved = wildcard
    ? { level: overrides[pattern] ?? "high", pattern: overrides[pattern] ? pattern : null }
    : resolveActionLevel(tool, programs, overrides);
  const own = settings.get(pattern);
  return {
    pattern,
    connector: classifyTool(tool).connector,
    default_level: wildcard ? null : defaultActionLevel(classifyTool(tool).tool_class),
    level: resolved.level as ActionLevel,
    overridden: own !== undefined && own.level !== "default",
    set_by: resolved.pattern,
    agents,
    changed_by: own?.changed_by ?? null,
    changed_at: own?.changed_at ?? null,
  };
}

/** Like the inventory's usage summaries: the page polls, so large companies share one run for 10 s. */
const knownCache = new SharedResult<Awaited<ReturnType<typeof knownActions>>>(10_000);

function cachedKnownActions(ids: string[]) {
  if (ids.length <= 50) return knownActions(ids);
  return knownCache.get(ids, () => knownActions(ids));
}

/** GET /v1/action-levels: every action an agent registered or used, plus every override in force. */
export async function actionLevelList(includeFixtures: boolean): Promise<ActionLevelView[]> {
  const [agents, settingRows] = await Promise.all([
    listAgents(includeFixtures),
    actionLevelSettings(),
  ]);
  const known = await cachedKnownActions(agents.map((a) => a.id));
  const settings = new Map(settingRows.map((s) => [s.pattern, s]));
  const overrides = overridesFrom(settingRows);

  const agentsBy = new Map<string, number>(known.map((k) => [k.name, k.agents]));
  for (const s of settingRows) {
    if (s.level !== "default" && !agentsBy.has(s.pattern)) agentsBy.set(s.pattern, 0);
  }
  return [...agentsBy]
    .map(([pattern, count]) => view(pattern, count, settings, overrides))
    .sort((a, b) => RANK[a.level] - RANK[b.level] || a.pattern.localeCompare(b.pattern));
}

export type ActionLevelUpdate = Omit<ActionLevelSetting, "changed_at">;

export function validateActionLevelUpdate(
  body: unknown,
): { ok: true; value: ActionLevelUpdate } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Body must be a JSON object" };
  }
  const b = body as Record<string, unknown>;
  if (typeof b.pattern !== "string" || !isValidActionPattern(b.pattern)) {
    return {
      ok: false,
      error: "`pattern` must be a tool name, `mcp__<server>__*` or `Bash:<program>`",
    };
  }
  const levels: string[] = [...ACTION_LEVELS, "default"];
  if (typeof b.level !== "string" || !levels.includes(b.level)) {
    return { ok: false, error: `\`level\` must be one of ${levels.join(", ")}` };
  }
  if (typeof b.changed_by !== "string" || b.changed_by.trim() === "") {
    return { ok: false, error: "`changed_by` must name who made the change" };
  }
  if (b.changed_by.trim().length > MAX_CHANGED_BY_LENGTH) {
    return {
      ok: false,
      error: `\`changed_by\` must be at most ${MAX_CHANGED_BY_LENGTH} characters`,
    };
  }
  return {
    ok: true,
    value: {
      pattern: b.pattern,
      level: b.level as ActionLevelUpdate["level"],
      changed_by: b.changed_by.trim(),
    },
  };
}

/** PUT /v1/action-levels: store the level, then re-screen every agent on OVS-1 and OVS-2. */
export async function updateActionLevel(
  update: ActionLevelUpdate,
): Promise<{ agents_rescreened: number }> {
  await insertActionLevel(update);
  return rescreenEveryAgent((agent, governance) =>
    rescreenAfterGovernanceChange(
      agent,
      { controls: ["OVS-1", "OVS-2"], switchedOff: [], offReason: "" },
      governance,
    ),
  );
}
