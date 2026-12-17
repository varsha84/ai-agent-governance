/**
 * The framework switch on the Frameworks page. A framework has no stored on/off of its own: its
 * switch is on when every policy linked to it (that can run) is on, and flipping it switches those
 * policies. A policy shared with another framework that is still on is left on when switching off,
 * because one check counts for every framework that asks for it.
 */

type PolicyState = {
  control_id: string;
  enabled: boolean;
  supports: { framework: string }[];
};

/** Policies that can't be switched on yet. INS-1's AI review (F30) isn't built; the API refuses it. */
export const CANNOT_SWITCH_ON: ReadonlySet<string> = new Set(["INS-1"]);

export function linkedPolicies<P extends PolicyState>(framework: string, policies: P[]): P[] {
  return policies.filter((p) => p.supports.some((s) => s.framework === framework));
}

/** Linked policies the switch acts on: everything except an off policy that can't be switched on. */
function switchable<P extends PolicyState>(framework: string, policies: P[]): P[] {
  return linkedPolicies(framework, policies).filter(
    (p) => p.enabled || !CANNOT_SWITCH_ON.has(p.control_id),
  );
}

export function frameworkOn(framework: string, policies: PolicyState[]): boolean {
  const sw = switchable(framework, policies);
  return sw.length > 0 && sw.every((p) => p.enabled);
}

export type FrameworkPlan = {
  /** The state the switch moves to. */
  enable: boolean;
  /** Policies to change, by control id. Empty means the switch can't do anything. */
  change: string[];
  /** When switching off: policies left on because another framework that is on needs them. */
  kept: { id: string; for: string[] }[];
  /** Linked policies that can't be switched on yet, when switching on. */
  unavailable: string[];
};

/** What flipping a framework's switch would change, given the current policy states. */
export function frameworkPlan(
  framework: string,
  policies: PolicyState[],
  frameworks: string[],
): FrameworkPlan {
  const linked = linkedPolicies(framework, policies);
  if (!frameworkOn(framework, policies)) {
    return {
      enable: true,
      change: linked
        .filter((p) => !p.enabled && !CANNOT_SWITCH_ON.has(p.control_id))
        .map((p) => p.control_id),
      kept: [],
      unavailable: linked
        .filter((p) => !p.enabled && CANNOT_SWITCH_ON.has(p.control_id))
        .map((p) => p.control_id),
    };
  }
  const othersOn = frameworks.filter((f) => f !== framework && frameworkOn(f, policies));
  const change: string[] = [];
  const kept: FrameworkPlan["kept"] = [];
  for (const p of linked.filter((q) => q.enabled)) {
    const needed = othersOn.filter((f) => p.supports.some((s) => s.framework === f));
    if (needed.length > 0) kept.push({ id: p.control_id, for: needed });
    else change.push(p.control_id);
  }
  return { enable: false, change, kept, unavailable: [] };
}
