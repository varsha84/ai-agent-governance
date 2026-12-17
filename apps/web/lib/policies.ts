/**
 * F28: the Policy manager's read and write paths. The company decides which policies apply and how
 * strict they are; every change is stored (append-only), recorded as evidence and re-screens every agent.
 */
import {
  POLICIES,
  CONTROL_IDS,
  type Agent,
  type ControlId,
  type PolicyDefinition,
  type PolicySetting,
  type PolicyView,
} from "@trappetarn/controls";
import { isPolicyOn } from "./read-model";
import {
  currentPolicySettings,
  insertPolicySetting,
  latestEvidence,
  listAgents,
  testingFrom,
  testingSettings,
} from "./repository";
import { loadGovernance, rescreenAfterPolicyChange, type GovernanceSettings } from "./screening";

type Settings = Partial<Record<ControlId, PolicySetting>>;

export const MAX_CHANGED_BY_LENGTH = 80;

/** How many agents are re-screened at once: keeps the database pool and the request time small. */
const RESCREEN_CONCURRENCY = 8;

export function findPolicy(id: string): PolicyDefinition | null {
  return (CONTROL_IDS as readonly string[]).includes(id)
    ? (POLICIES.find((p) => p.id === id) ?? null)
    : null;
}

function settingValue(policy: PolicyDefinition, settings: Settings): string | number | null {
  if (!policy.setting) return null;
  const stored = settings[policy.id]?.params[policy.setting.key];
  const valid = policy.setting.options.some((o) => o.value === stored);
  return valid ? (stored as string | number) : policy.setting.default;
}

export type PolicyUpdate = {
  control_id: ControlId;
  enabled: boolean;
  params: Record<string, string | number>;
  changed_by: string;
};

/**
 * Validates a PUT body against the policy's one setting. Omitted params keep the value in force, so
 * switching a policy off and on again doesn't reset its setting.
 */
export function validatePolicyUpdate(
  policy: PolicyDefinition,
  body: unknown,
  settings: Settings,
): { ok: true; value: PolicyUpdate } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Body must be a JSON object" };
  }
  const b = body as Record<string, unknown>;
  if (typeof b.enabled !== "boolean")
    return { ok: false, error: "`enabled` must be true or false" };
  // The AI review behind INS-1 (F30) isn't built: switched on, every agent would wait for it forever.
  if (policy.id === "INS-1" && b.enabled)
    return {
      ok: false,
      error: "The AI review of instructions isn't available yet, so this policy stays off.",
    };
  if (typeof b.changed_by !== "string" || b.changed_by.trim() === "") {
    return { ok: false, error: "`changed_by` must name who made the change" };
  }
  const changedBy = b.changed_by.trim();
  if (changedBy.length > MAX_CHANGED_BY_LENGTH) {
    return {
      ok: false,
      error: `\`changed_by\` must be at most ${MAX_CHANGED_BY_LENGTH} characters`,
    };
  }

  const params: Record<string, string | number> = {};
  const raw = b.params ?? {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "`params` must be an object" };
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  const setting = policy.setting;
  if (!setting) {
    if (entries.length > 0) return { ok: false, error: `${policy.id} has no setting, only on/off` };
  } else {
    for (const [key, value] of entries) {
      if (key !== setting.key) {
        return { ok: false, error: `${policy.id} has one setting: \`${setting.key}\`` };
      }
      if (!setting.options.some((o) => o.value === value)) {
        const allowed = setting.options.map((o) => JSON.stringify(o.value)).join(", ");
        return { ok: false, error: `\`${setting.key}\` must be one of ${allowed}` };
      }
    }
    params[setting.key] =
      entries.length > 0
        ? (entries[0][1] as string | number)
        : (settingValue(policy, settings) ?? setting.default);
  }
  return {
    ok: true,
    value: { control_id: policy.id, enabled: b.enabled, params, changed_by: changedBy },
  };
}

/** GET /v1/policies: every policy with its setting in force and pass/fail counts across agents. */
export async function policyList(includeFixtures: boolean): Promise<PolicyView[]> {
  const [settings, agents, testingRows] = await Promise.all([
    currentPolicySettings(),
    listAgents(includeFixtures),
    testingSettings(),
  ]);
  const testing = testingFrom(testingRows);
  const evidence = await latestEvidence(agents.map((a) => a.id));
  return POLICIES.map((p) => {
    const running = isPolicyOn(settings, p.id, testing);
    const rows = running ? evidence.filter((e) => e.control_id === p.id) : [];
    const value = settingValue(p, settings);
    return {
      control_id: p.id,
      title: p.title,
      description: p.description,
      enabled: isPolicyOn(settings, p.id),
      testing_type: p.testing_type,
      testing_enabled: testing[p.testing_type] !== false,
      setting:
        p.setting && value !== null
          ? {
              key: p.setting.key,
              label: p.setting.label,
              options: p.setting.options.map((o) => ({ value: o.value, label: o.label })),
              value,
            }
          : null,
      supports: p.supports.map((s) => ({ framework: s.framework, ref: s.ref })),
      agents_passing: rows.filter((e) => e.status === "pass").length,
      agents_failing: rows.filter((e) => e.status === "fail").length,
      changed_by: settings[p.id]?.changed_by ?? null,
      changed_at: settings[p.id]?.changed_at ?? null,
    };
  });
}

/** PUT /v1/policies/{id}: store the change, then re-screen every agent (sample agents included). */
export async function updatePolicy(update: PolicyUpdate): Promise<{ agents_rescreened: number }> {
  const change = await insertPolicySetting(update);
  return rescreenEveryAgent((agent, governance) =>
    rescreenAfterPolicyChange(agent, change, governance),
  );
}

/** Re-screens every agent (sample agents included) under the settings now in force. */
export async function rescreenEveryAgent(
  rescreen: (agent: Agent, governance: GovernanceSettings) => Promise<void>,
): Promise<{ agents_rescreened: number }> {
  const [governance, agents] = await Promise.all([loadGovernance(), listAgents(true)]);
  for (let i = 0; i < agents.length; i += RESCREEN_CONCURRENCY) {
    await Promise.all(
      agents.slice(i, i + RESCREEN_CONCURRENCY).map((agent) => rescreen(agent, governance)),
    );
  }
  return { agents_rescreened: agents.length };
}
