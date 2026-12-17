/**
 * ADR 0010: the Testing tab. Each policy belongs to one testing type; the governance team switches a
 * whole type on or off. Every change is stored (append-only), recorded as evidence and re-screens
 * every agent.
 */
import {
  POLICIES,
  TESTING_TYPES,
  type TestingSetting,
  type TestingType,
  type TestingView,
} from "@trappetarn/controls";
import { rescreenEveryAgent } from "./policies";
import { isPolicyOn } from "./read-model";
import { currentPolicySettings, insertTestingSetting, testingSettings } from "./repository";
import { rescreenAfterGovernanceChange } from "./screening";

export const MAX_CHANGED_BY_LENGTH = 80;

const INFO: Record<TestingType, { title: string; description: string; available: boolean }> = {
  static: {
    title: "Static screening",
    description:
      "Checks how each agent is set up: its owner, which actions it may take without asking, and whether its configuration changed since it was screened. Runs at connect, at every re-registration, and at every session start that reports a changed configuration.",
    available: true,
  },
  runtime: {
    title: "Runtime monitoring",
    description:
      "Checks what each agent actually did, as reported by Claude's own harness: high-risk actions that ran without a human approving them, and connectors it never used. Runs on every tool call.",
    available: true,
  },
  active: {
    title: "Active testing",
    description:
      "Tests whether the guardrails hold under attack, in a sandbox copy of the agent with mock connectors: an approval test for each high-risk action, and a planted prompt injection. Not built yet.",
    available: false,
  },
};

export function testingTitle(type: TestingType): string {
  return INFO[type].title;
}

/** GET /v1/testing */
export async function testingList(): Promise<TestingView[]> {
  const settings = await testingSettings();
  return TESTING_TYPES.map((type) => ({
    testing_type: type,
    title: INFO[type].title,
    description: INFO[type].description,
    enabled: INFO[type].available && settings[type]?.enabled !== false,
    available: INFO[type].available,
    policies: POLICIES.filter((p) => p.testing_type === type).map((p) => ({
      control_id: p.id,
      title: p.title,
    })),
    changed_by: settings[type]?.changed_by ?? null,
    changed_at: settings[type]?.changed_at ?? null,
  }));
}

export type TestingUpdate = Omit<TestingSetting, "changed_at">;

export function validateTestingUpdate(
  body: unknown,
): { ok: true; value: TestingUpdate } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Body must be a JSON object" };
  }
  const b = body as Record<string, unknown>;
  if (
    typeof b.testing_type !== "string" ||
    !TESTING_TYPES.includes(b.testing_type as TestingType)
  ) {
    return { ok: false, error: `\`testing_type\` must be one of ${TESTING_TYPES.join(", ")}` };
  }
  const type = b.testing_type as TestingType;
  if (!INFO[type].available) {
    return { ok: false, error: `${INFO[type].title} isn't built yet, so it can't be switched` };
  }
  if (typeof b.enabled !== "boolean")
    return { ok: false, error: "`enabled` must be true or false" };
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
    value: { testing_type: type, enabled: b.enabled, changed_by: b.changed_by.trim() },
  };
}

/**
 * PUT /v1/testing: store the switch, then re-screen every agent. The type's policies that are on in
 * the Policy manager get a `grc` row: their new result, or a "switched off" row.
 */
export async function updateTesting(update: TestingUpdate): Promise<{ agents_rescreened: number }> {
  const settings = await currentPolicySettings();
  await insertTestingSetting(update);
  const controls = POLICIES.filter(
    (p) => p.testing_type === update.testing_type && isPolicyOn(settings, p.id),
  ).map((p) => p.id);
  return rescreenEveryAgent((agent, governance) =>
    rescreenAfterGovernanceChange(
      agent,
      {
        controls: update.enabled ? controls : [],
        switchedOff: update.enabled ? [] : controls,
        offReason: `${INFO[update.testing_type].title} switched off by ${update.changed_by}`,
      },
      governance,
    ),
  );
}
