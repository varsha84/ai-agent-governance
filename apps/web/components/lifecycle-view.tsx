"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { AgentListItem, AgentListResponse, AgentStatus } from "@trappetarn/controls";
import { listAgents } from "@/lib/api-client";
import {
  FREQUENCY,
  RECENCY,
  VERDICT,
  countBy,
  daysSinceRun,
  frequencyOf,
  recencyOf,
  verdictOf,
  type Bucket,
  type Verdict,
} from "@/lib/lifecycle";
import { fullDate, relativeTime } from "./format";
import { ErrorState, NoAgentsState } from "./states";
import { Card, LiveIndicator, Skeleton, cx } from "./ui";
import { PageHead } from "./page-head";
import { usePolling } from "./use-polling";

type Stage = {
  key: string;
  title: string;
  statuses: AgentStatus[];
  /** Band and key colour (CSS colour value). */
  color: string;
};

/**
 * The F26 statuses, in the order an agent moves through them. "Ready for approval" is not a stage of
 * its own until the approval workflow is built (ADR 0025, see Roadmap): those agents stay in
 * Pre-production, tagged "Checks pass".
 */
const STAGES: Stage[] = [
  {
    key: "pre",
    title: "Pre-production",
    statuses: ["needs_fixes", "waiting_for_data", "ready"],
    color: "var(--faint)",
  },
  {
    key: "approved",
    title: "In production",
    statuses: ["approved", "approved_with_issues"],
    color: "var(--success)",
  },
  {
    key: "flagged",
    title: "Flagged",
    statuses: ["flagged"],
    color: "var(--risk)",
  },
];

/** The Lifecycle tab: where each agent is between registration and decommissioning. */
export function LifecycleView() {
  const { data, error, fetchedAt, loading, refresh } = usePolling<AgentListResponse>(
    "agents",
    (signal) => listAgents(true, signal),
  );

  const agents = useMemo(() => data?.agents ?? [], [data]);
  const now = fetchedAt;
  const inStage = (stage: Stage) => agents.filter((a) => stage.statuses.includes(a.status));
  const verdicts = useMemo(
    () => new Map(agents.map((a) => [a.id, verdictOf(a, now)])),
    [agents, now],
  );

  return (
    <div className="view">
      <PageHead
        title="Lifecycle manager"
        info="How often each agent actually runs, so you can spot the ones nobody uses any more and retire them."
        live={data && <LiveIndicator stale={Boolean(error)} />}
      />

      {loading ? (
        <div className="grid gap-6">
          <Skeleton className="h-11" />
          <div className="cols3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-60" />
            ))}
          </div>
        </div>
      ) : !data ? (
        <ErrorState error={error} onRetry={refresh} />
      ) : agents.length === 0 ? (
        <NoAgentsState />
      ) : (
        <>
          <section className="block">
            <header className="bh">
              <h2>Stages</h2>
              <span>
                {agents.length.toLocaleString("en")} active agent{agents.length === 1 ? "" : "s"}
              </span>
            </header>
            <div
              className="stageband"
              role="img"
              aria-label={STAGES.map((st) => `${st.title}: ${inStage(st).length}`).join(", ")}
            >
              {STAGES.map((st) => {
                const n = inStage(st).length;
                return n > 0 ? (
                  <span key={st.key} style={{ flex: n, background: st.color }} />
                ) : null;
              })}
            </div>
            <div className="skey">
              {STAGES.map((st) => (
                <span key={st.key}>
                  <i style={{ background: st.color }} />
                  {st.title} <span className="n">{inStage(st).length.toLocaleString("en")}</span>
                </span>
              ))}
            </div>
          </section>
          <Breakdowns agents={agents} verdicts={verdicts} now={now} />
          <Retired retired={data.retired} now={now} />
        </>
      )}
    </div>
  );
}

type Filter =
  | { kind: "frequency"; key: string; label: string }
  | { kind: "recency"; key: string; label: string }
  | { kind: "verdict"; key: string; label: string };

const NEEDS_DECISION: Verdict[] = ["decommission", "reassign", "fix"];
const SHOWN_ROWS = 25;

/**
 * The three breakdowns (ADR 0025): how often each agent runs, when it last ran, and what to do with
 * it. Clicking a row lists those agents in the table below; by default it lists the ones that need a
 * decision.
 */
function Breakdowns({
  agents,
  verdicts,
  now,
}: {
  agents: AgentListItem[];
  verdicts: Map<string, ReturnType<typeof verdictOf>>;
  now: number;
}) {
  const [filter, setFilter] = useState<Filter | null>(null);
  const verdictKey = (a: AgentListItem) => verdicts.get(a.id)!.verdict;
  const matches = (a: AgentListItem) => {
    if (!filter) return NEEDS_DECISION.includes(verdictKey(a));
    if (filter.kind === "frequency") return frequencyOf(a) === filter.key;
    if (filter.kind === "recency") return recencyOf(a, now) === filter.key;
    return verdictKey(a) === filter.key;
  };
  const order = (v: Verdict) => VERDICT.findIndex((b) => b.key === v);
  const rows = agents
    .filter(matches)
    .sort(
      (a, b) =>
        order(verdictKey(a)) - order(verdictKey(b)) ||
        (daysSinceRun(b, now) ?? -1) - (daysSinceRun(a, now) ?? -1) ||
        a.name.localeCompare(b.name),
    );
  const shown = rows.slice(0, SHOWN_ROWS);

  const toggle = (next: Filter) =>
    setFilter((f) => (f && f.kind === next.kind && f.key === next.key ? null : next));

  return (
    <>
      <div className="cols3">
        <BreakdownCard
          title="How often it runs"
          description="Runs in the last 30 days"
          kind="frequency"
          rows={countBy(FREQUENCY, agents, frequencyOf)}
          filter={filter}
          onPick={toggle}
        />
        <BreakdownCard
          title="When it last ran"
          description="Its most recent run"
          kind="recency"
          rows={countBy(RECENCY, agents, (a) => recencyOf(a, now))}
          filter={filter}
          onPick={toggle}
        />
        <BreakdownCard
          title="What to do"
          description="One verdict per agent, worst first"
          kind="verdict"
          rows={countBy(VERDICT, agents, verdictKey)}
          filter={filter}
          onPick={toggle}
        />
      </div>

      <section className="block" aria-live="polite">
        <header className="bh">
          <h2>{filter ? filter.label : "Needs a decision"}</h2>
          <span className="flex items-center gap-3">
            {rows.length.toLocaleString("en")} agent{rows.length === 1 ? "" : "s"}
            {filter && (
              <button type="button" className="textlink" onClick={() => setFilter(null)}>
                Show agents that need a decision
              </button>
            )}
          </span>
        </header>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {filter
              ? "No agent in this group."
              : "Nothing to decide: every agent runs, has an owner and passes its policies."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="htable min-w-[760px]">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Owner</th>
                  <th className="r">Runs, 30 days</th>
                  <th>Last ran</th>
                  <th>Verdict</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((a) => {
                  const v = verdicts.get(a.id)!;
                  const bucket = VERDICT.find((b) => b.key === v.verdict)!;
                  return (
                    <tr key={a.id}>
                      <td>
                        <span className="inline-flex items-center gap-2">
                          <Link href={`/agents/${a.id}`} className="font-semibold hover:underline">
                            {a.name}
                          </Link>
                        </span>
                      </td>
                      <td>
                        {a.owner_name ?? <span className="text-destructive-ink">No owner</span>}
                        {a.owner_directory?.employment_status === "left" && (
                          <span className="ml-1.5 text-xs text-destructive-ink">left</span>
                        )}
                      </td>
                      <td className="r">{a.sessions_30d.toLocaleString("en")}</td>
                      <td title={a.last_seen_at ? fullDate(a.last_seen_at) : undefined}>
                        {a.last_seen_at ? relativeTime(a.last_seen_at, now) : "Never"}
                      </td>
                      <td>
                        <span className="inline-flex items-center gap-2 font-semibold whitespace-nowrap">
                          <i
                            className="size-2 rounded-full"
                            style={{ background: bucket.color }}
                            aria-hidden
                          />
                          {bucket.label}
                        </span>
                      </td>
                      <td className="text-muted-foreground">{v.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > shown.length && (
          <Link href="/agents" className="textlink">
            {(rows.length - shown.length).toLocaleString("en")} more in Agents
          </Link>
        )}
      </section>
    </>
  );
}

function BreakdownCard({
  title,
  description,
  kind,
  rows,
  filter,
  onPick,
}: {
  title: string;
  description: string;
  kind: Filter["kind"];
  rows: (Bucket<string> & { n: number })[];
  filter: Filter | null;
  onPick: (f: Filter) => void;
}) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <Card title={title} description={description}>
      <div className="bdrows">
        {rows.map((r) => {
          const pressed = filter?.kind === kind && filter.key === r.key;
          return (
            <button
              key={r.key}
              type="button"
              className="bdrow"
              aria-pressed={pressed}
              disabled={r.n === 0}
              onClick={() =>
                onPick({ kind, key: r.key, label: `${title}: ${r.label.toLowerCase()}` } as Filter)
              }
            >
              <span className="truncate">
                {r.label}
                {r.hint && <small>{r.hint}</small>}
              </span>
              <span className="bar" aria-hidden>
                <i style={{ width: `${(r.n / max) * 100}%`, background: r.color }} />
              </span>
              <span className={cx("n", r.n === 0 && "text-muted-foreground")}>
                {r.n.toLocaleString("en")}
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function Retired({ retired, now }: { retired: AgentListResponse["retired"]; now: number }) {
  return (
    <Card
      title="Retired"
      description="No longer monitored. Their evidence is kept and in the report."
      action={<span className="stage-n !text-[1.6rem]">{retired.length.toLocaleString("en")}</span>}
    >
      {retired.length === 0 ? (
        <p className="text-sm text-muted-foreground">No agent has been retired.</p>
      ) : (
        <ul className="lc-list text-sm">
          {retired.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center gap-2 border-t border-line py-2.5"
            >
              <Link href={`/agents/${a.id}`} className="font-semibold hover:underline">
                {a.name}
              </Link>
              <span className="text-xs text-muted-foreground" title={fullDate(a.decommissioned_at)}>
                {relativeTime(a.decommissioned_at, now).toLowerCase()}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
