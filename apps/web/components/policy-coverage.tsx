"use client";

import Link from "next/link";
import {
  CONTROL_IDS,
  FRAMEWORK_REQUIREMENTS,
  enabledByDefault,
  type AgentListItem,
  type ControlId,
  type PolicyListResponse,
} from "@trappetarn/controls";
import { listPolicies } from "@/lib/api-client";
import { POLICY_TITLE, frameworkLabel } from "./format";
import { cx } from "./ui";
import { usePolling } from "./use-polling";

/** Which policies are on (F28), so switched-off ones drop out of "Findings by policy". */
export function useOnPolicies(): ControlId[] {
  const policies = usePolling<PolicyListResponse>("policies", (signal) =>
    listPolicies(true, signal),
  );
  return policies.data
    ? policies.data.policies.filter((p) => p.enabled).map((p) => p.control_id)
    : CONTROL_IDS.filter(enabledByDefault);
}

function pct(n: number, total: number) {
  return total > 0 ? Math.round((n / total) * 100) : 0;
}

/** Per policy: how many agents fail it right now. Counted from each agent's failing controls. */
export function PolicyBlock({
  agents,
  onPolicies,
}: {
  agents: AgentListItem[];
  onPolicies: ControlId[];
}) {
  const total = agents.length;
  // Keep the engine's order; policies that are switched off are left out (F28).
  const shownIds = CONTROL_IDS.filter((id) => onPolicies.includes(id));
  const off = CONTROL_IDS.length - shownIds.length;
  const rows = shownIds.map((id) => ({
    id,
    failing: agents.filter((a) => a.failing_controls.includes(id)).length,
  }));
  return (
    <section className="block">
      <div className="bh">
        <h2>Findings by policy</h2>
        <span>
          {off > 0 ? `agents failing · ${off} switched off` : "agents failing each policy"}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Every policy is switched off, so no agent is screened.
        </p>
      ) : (
        <div className="cov wide">
          {rows.map(({ id, failing }) => (
            <div key={id}>
              <span className="truncate" title={POLICY_TITLE[id]}>
                <span className="mr-2 font-mono text-[11px] text-muted-foreground">{id}</span>
                {POLICY_TITLE[id]}
              </span>
              <span className="hline">
                <span className="x" style={{ width: `${(failing / Math.max(1, total)) * 100}%` }} />
              </span>
              <span className={cx("n", failing > 0 && "text-destructive-ink")}>
                {failing}/{total}
              </span>
            </div>
          ))}
        </div>
      )}
      <Link href="/policies" className="textlink">
        Agent standards
      </Link>
    </section>
  );
}

/**
 * Coverage is real (static requirement data): the share of each framework's requirements that a
 * policy gives evidence for. Per-requirement pass/fail across agents (F29) isn't built yet.
 */
export function FrameworkBlock({ onPolicies }: { onPolicies: ControlId[] }) {
  const frameworks = [...new Set(FRAMEWORK_REQUIREMENTS.map((r) => r.framework))];
  return (
    <section className="block">
      <div className="bh">
        <h2>Frameworks</h2>
      </div>
      <div className="cov wide">
        {frameworks.map((fw) => {
          const reqs = FRAMEWORK_REQUIREMENTS.filter((r) => r.framework === fw);
          const covered = reqs.filter((r) =>
            r.linked_controls.some((c) => onPolicies.includes(c)),
          ).length;
          const share = pct(covered, reqs.length);
          return (
            <div key={fw}>
              <span>{frameworkLabel(fw)}</span>
              <span className="hline">
                <span className={share < 75 ? "w" : undefined} style={{ width: `${share}%` }} />
              </span>
              <span className="n">
                {covered}/{reqs.length}
              </span>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Shows which requirements we hold evidence for, not that you comply.
      </p>
    </section>
  );
}
