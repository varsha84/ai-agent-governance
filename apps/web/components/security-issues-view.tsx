"use client";

import Link from "next/link";
import { useState } from "react";
import {
  AI_ACT_LEVELS,
  findingRefs,
  frameworkScope,
  refApplies,
  type AgentListResponse,
  type AiActLevel,
  type FindingKind,
  type FindingListResponse,
  type FindingSeverity,
  type FindingView,
  type FrameworkId,
  type FrameworkRef,
  type FrameworkScope,
  type OrganisationProfile,
} from "@trappetarn/controls";
import { askOwners, listAgents, listFindings } from "@/lib/api-client";
import { RUNA } from "@/lib/runa";
import { SignedButton } from "./governance-controls";
import { CopyButton } from "./copy-button";
import { PLATFORM_LABEL, frameworkLabel, fullDate, relativeTime } from "./format";
import { ErrorState, StateBox } from "./states";
import { CheckIcon, LiveIndicator, Skeleton, cx } from "./ui";
import { PageHead } from "./page-head";
import { FrameworkBlock, PolicyBlock, useOnPolicies } from "./policy-coverage";
import { usePolling } from "./use-polling";

const SEVERITIES: FindingSeverity[] = ["critical", "high", "medium", "low"];

const SEVERITY_LABEL: Record<FindingSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

/** Severity as a dot and a label: rose for critical and high, muted below. */
const SEVERITY_ST: Record<FindingSeverity, string> = {
  critical: "bad",
  high: "bad",
  medium: "wait",
  low: "mut",
};

type Filter = FindingSeverity | "all";

/** The framework the page is viewed through (ADR 0028), or every finding. */
type Lens = FrameworkId | "all";

const AI_ACT_LABEL: Record<AiActLevel, string> = {
  unacceptable: "Unacceptable",
  high: "High",
  limited: "Limited",
  minimal: "Minimal",
};

/** What each framework grades, in one line under the lens. */
const LENS_NOTE: Partial<Record<FrameworkId, string>> = {
  eu_ai_act:
    "The AI Act grades agents by what they are used for. Art 4 and Art 50 apply now; duties for high-risk agents (Art 9–15, 26) apply from 2 Dec 2027.",
  gdpr: "Evidence about access and behaviour on agents that can reach personal data. Whether the content is lawful stays with your DPO.",
  nis2: "NIS2 grades your organisation and its incidents, not single agents, so findings keep Runa's security severity. Agents count as ICT assets and identities (Art 21).",
  iso_27001: "A voluntary standard your team switched on. Findings keep Runa's security severity.",
  owasp_llm: "Security guidance, not law. Findings keep Runa's security severity.",
};

/** Groups references by framework: "EU AI Act Art. 14, Art. 26(2) · GDPR Art. 32". */
function refsText(refs: FrameworkRef[], lens: Lens): string {
  const shown = lens === "all" ? refs : refs.filter((r) => r.framework === lens);
  const by = new Map<string, string[]>();
  for (const r of shown) by.set(r.framework, [...(by.get(r.framework) ?? []), r.ref]);
  return [...by.entries()]
    .map(([fw, list]) =>
      lens === "all" ? `${frameworkLabel(fw)} ${list.join(", ")}` : list.join(", "),
    )
    .join(" · ");
}

/** How binding a root cause is under the lens: a status label, or null in the "All" view. */
function weightOf(
  refs: FrameworkRef[],
  lens: Lens,
  scope: FrameworkScope | undefined,
): { label: string; st: string } | null {
  if (lens === "all") return null;
  if (scope === "voluntary") return { label: "Voluntary", st: "mut" };
  const mine = refs.filter((r) => r.framework === lens);
  if (mine.length > 0 && mine.every((r) => refApplies(r) === "if_high_risk"))
    return { label: "Required if high-risk, from 2 Dec 2027", st: "wait" };
  return { label: "Required now", st: "bad" };
}

const PAGE_SIZE = 50;

/** One root cause: every finding of one kind, so one fix closes the whole group. */
interface Cause {
  kind: FindingKind;
  title: string;
  action: string;
  worst: FindingSeverity;
  findings: FindingView[];
  refs: FrameworkRef[];
}

function groupCauses(findings: FindingView[]): Cause[] {
  const byKind = new Map<FindingKind, FindingView[]>();
  for (const f of findings) byKind.set(f.kind, [...(byKind.get(f.kind) ?? []), f]);
  const causes: Cause[] = [...byKind.entries()].map(([kind, list]) => ({
    kind,
    title: list[0].title,
    action: list[0].action,
    worst: SEVERITIES.find((s) => list.some((f) => f.severity === s)) ?? "low",
    findings: list,
    refs: findingRefs(kind),
  }));
  const rank = (s: FindingSeverity) => SEVERITIES.indexOf(s);
  return causes.sort(
    (a, b) => rank(a.worst) - rank(b.worst) || b.findings.length - a.findings.length,
  );
}

/**
 * The Security tab (ADR 0008, mockup "Security"): findings grouped by root cause, so one fix closes
 * the whole group. Every number is counted from GET /v1/findings and GET /v1/agents.
 */
export function SecurityIssuesView({ profile }: { profile: OrganisationProfile }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [lens, setLens] = useState<Lens>("all");
  const { data, error, fetchedAt, loading, refresh } = usePolling<FindingListResponse>(
    "findings",
    (signal) => listFindings(true, signal),
  );
  const agents = usePolling<AgentListResponse>("agents", (signal) => listAgents(true, signal));
  const onPolicies = useOnPolicies();

  // Lenses: every framework the profile requires, then voluntary ones that any finding counts for.
  const scopes = frameworkScope(profile);
  const scopeOf = (fw: Lens) => scopes.find((s) => s.framework === fw)?.scope;
  const counted = new Set(
    data?.findings.flatMap((f) => findingRefs(f.kind).map((r) => r.framework)),
  );
  const lenses: FrameworkId[] = [
    ...scopes.filter((s) => s.scope === "required").map((s) => s.framework),
    ...scopes.filter((s) => s.scope === "voluntary").map((s) => s.framework),
  ].filter(
    (fw): fw is FrameworkId => fw !== "dora" && (scopeOf(fw) === "required" || counted.has(fw)),
  );
  const activeLens: Lens = lens !== "all" && !lenses.includes(lens) ? "all" : lens;
  const inLens = data
    ? data.findings.filter(
        (f) => activeLens === "all" || findingRefs(f.kind).some((r) => r.framework === activeLens),
      )
    : [];
  const summary = { critical: 0, high: 0, medium: 0, low: 0 } as Record<FindingSeverity, number>;
  for (const f of inLens) summary[f.severity]++;

  const effective: Filter = filter !== "all" && summary[filter] === 0 ? "all" : filter;
  const shown = inLens.filter((f) => effective === "all" || f.severity === effective);
  const causes = groupCauses(shown);
  const lensName = activeLens === "all" ? "" : frameworkLabel(activeLens);

  return (
    <div className="view secv">
      <PageHead
        title="Compliance Check"
        info="Security issues across your agents, grouped by what causes them, so fixing one cause clears it on every agent it affects."
        live={data && <LiveIndicator stale={Boolean(error)} />}
      />

      {loading ? (
        <div className="grid gap-6">
          <Skeleton className="h-20" />
          <Skeleton className="h-64" />
        </div>
      ) : !data ? (
        <ErrorState error={error} onRetry={refresh} />
      ) : (
        <>
          {lenses.length > 0 && (
            <div className="lens">
              <div className="lens-row">
                <span className="lens-label" id="lens-label">
                  View through
                </span>
                <div className="tabs" role="group" aria-labelledby="lens-label">
                  <button
                    type="button"
                    aria-pressed={activeLens === "all"}
                    onClick={() => setLens("all")}
                  >
                    All frameworks
                  </button>
                  {lenses.map((fw) => (
                    <button
                      key={fw}
                      type="button"
                      aria-pressed={activeLens === fw}
                      onClick={() => setLens(fw)}
                    >
                      {frameworkLabel(fw)}
                    </button>
                  ))}
                </div>
              </div>
              {activeLens !== "all" && (
                <p className="lens-note">
                  {LENS_NOTE[activeLens]}
                  {scopeOf(activeLens) === "required" && profile.source === "runa" && (
                    <> Required for you: set by Runa in your organisation profile.</>
                  )}{" "}
                  <Link href="/settings" className="textlink">
                    Organisation profile
                  </Link>
                  {activeLens !== "owasp_llm" && (
                    <>
                      {" "}
                      <Link href={`/report?framework=${activeLens}`} className="textlink ml-4">
                        Export {lensName} evidence pack
                      </Link>
                    </>
                  )}
                </p>
              )}
            </div>
          )}

          {activeLens !== "all" && (
            <div className="two">
              <BlastRadius findings={inLens} aiAct={activeLens === "eu_ai_act"} />
              <Unregistered data={agents.data} />
            </div>
          )}

          {agents.data && agents.data.agents.length > 0 && (
            <>
              <PolicyBlock agents={agents.data.agents} onPolicies={onPolicies} />
              <FrameworkBlock onPolicies={onPolicies} />
            </>
          )}

          {inLens.length === 0 ? (
            <StateBox title="Nothing needs action" icon={<CheckIcon className="size-5" />}>
              Every agent passes the policies that are on, has an owner and uses the access it
              holds.
            </StateBox>
          ) : (
            <section className="block" aria-label="Root causes">
              <div className="bh">
                <h2>Root causes</h2>
              </div>
              <div className="tabs" role="group" aria-label="Filter by severity">
                <button
                  type="button"
                  aria-pressed={effective === "all"}
                  onClick={() => setFilter("all")}
                >
                  All {inLens.length}
                </button>
                {SEVERITIES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={effective === s}
                    disabled={summary[s] === 0}
                    onClick={() => setFilter(effective === s ? "all" : s)}
                  >
                    {SEVERITY_LABEL[s]} {summary[s]}
                  </button>
                ))}
              </div>
              <div className="causes">
                {causes.map((c) => (
                  <CauseRow
                    key={c.kind}
                    cause={c}
                    lens={activeLens}
                    weight={weightOf(c.refs, activeLens, scopeOf(activeLens))}
                    now={fetchedAt}
                    onChanged={refresh}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/**
 * What the affected agents can do × how bad the finding is. Dot size is the number of findings.
 * Honest stand-in for the mockup's blast radius: Runa knows write access, not data sensitivity, yet.
 */
function BlastRadius({ findings, aiAct }: { findings: FindingView[]; aiAct: boolean }) {
  // Through the AI Act, rows are the suggested AI Act level; otherwise what the agent can do.
  const rows: { key: string; label: string; hot: boolean; match: (f: FindingView) => boolean }[] =
    aiAct
      ? AI_ACT_LEVELS.filter(
          (l) => l !== "unacceptable" || findings.some((f) => f.agent.ai_act_level === l),
        ).map((l) => ({
          key: l,
          label: AI_ACT_LABEL[l],
          hot: l === "unacceptable" || l === "high",
          match: (f) => f.agent.ai_act_level === l,
        }))
      : [
          { key: "w", label: "Can write", hot: true, match: (f) => f.agent.risk_tier === "high" },
          { key: "r", label: "Read only", hot: false, match: (f) => f.agent.risk_tier === "low" },
        ];
  const counts = new Map(
    rows.map((r) => [
      r.key,
      Object.fromEntries(
        SEVERITIES.map((s) => [s, findings.filter((f) => r.match(f) && f.severity === s).length]),
      ) as Record<FindingSeverity, number>,
    ]),
  );
  const count = (key: string, s: FindingSeverity) => counts.get(key)![s];
  const max = Math.max(1, ...rows.flatMap((r) => SEVERITIES.map((s) => count(r.key, s))));
  const writers = new Set(
    findings.filter((f) => f.agent.risk_tier === "high").map((f) => f.agent.id),
  ).size;
  return (
    <section className="block">
      <div className="bh">
        <h2>Blast radius</h2>
        <span>{aiAct ? "AI Act level × severity" : "dot size is the number of findings"}</span>
      </div>
      <div
        className="matrix"
        role="table"
        aria-label="Findings by what the agent can do and severity"
      >
        <div role="row" className="contents">
          <span role="columnheader" />
          {SEVERITIES.map((s) => (
            <span key={s} role="columnheader" className="ch">
              {SEVERITY_LABEL[s]}
            </span>
          ))}
        </div>
        {rows.map((r) => (
          <div role="row" key={r.key} className="contents">
            <span role="rowheader" className="rh">
              {r.label}
            </span>
            {SEVERITIES.map((s) => {
              const n = count(r.key, s);
              const size = n === 0 ? 0 : Math.round(8 + 36 * Math.sqrt(n / max));
              const tone =
                r.hot && (s === "critical" || s === "high")
                  ? "c-hot"
                  : s === "low"
                    ? "c-calm"
                    : "c-soft";
              return (
                <span key={s} role="cell" className={cx("cell", tone)}>
                  {n > 0 && <b style={{ width: size, height: size }} />}
                  <em>{n}</em>
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <p className="sub" style={{ marginTop: 4, fontSize: 13 }}>
        {aiAct ? (
          <>
            Red dots: serious findings on agents whose purpose looks high-risk under the AI Act. Dot
            size is the number of findings.
          </>
        ) : (
          <>
            Red dots: findings on agents that can write, where one mistake reaches production.{" "}
            {writers} agent{writers === 1 ? "" : "s"}.
          </>
        )}
      </p>
    </section>
  );
}

/** ADR 0016: agents the Runa plugin found that nobody registered (the mockup's "What IT couldn't see"). */
function Unregistered({ data }: { data: AgentListResponse | undefined }) {
  const found = data ? data.agents.filter((a) => a.discovered) : [];
  const byPlatform = new Map<string, number>();
  for (const a of found)
    byPlatform.set(
      PLATFORM_LABEL[a.platform],
      (byPlatform.get(PLATFORM_LABEL[a.platform]) ?? 0) + 1,
    );
  return (
    <section className="block">
      <div className="bh">
        <h2>What IT couldn&apos;t see</h2>
      </div>
      {!data ? (
        <Skeleton className="h-24" />
      ) : (
        <>
          <p className="fraction" style={{ fontSize: "clamp(2.8rem,6vw,4.6rem)" }}>
            {found.length}
          </p>
          {found.length === 0 ? (
            <p className="sub" style={{ marginTop: 0, fontSize: 13 }}>
              Every folder that reports to Runa is registered. Unregistered agents appear here when
              the Runa plugin finds one.
            </p>
          ) : (
            <>
              <div className="cov">
                {[...byPlatform.entries()].map(([platform, n]) => (
                  <div key={platform}>
                    <span>{platform}</span>
                    <span className="hline">
                      <span className="p" style={{ width: `${(n / found.length) * 100}%` }} />
                    </span>
                    <span className="n">{n}</span>
                  </div>
                ))}
              </div>
              <ul className="grid gap-1 text-[13px]">
                {found.slice(0, 5).map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-2">
                    <Link href={`/agents/${a.id}`} className="font-semibold hover:underline">
                      {a.name}
                    </Link>
                    <span className="text-muted-foreground">
                      · {a.owner_name ?? "No owner"} · {a.team_label}
                    </span>
                  </li>
                ))}
              </ul>
              <Link href="/agents" className="textlink justify-self-start">
                See them in Agents
              </Link>
            </>
          )}
        </>
      )}
    </section>
  );
}

function CauseRow({
  cause: c,
  lens,
  weight,
  now,
  onChanged,
}: {
  cause: Cause;
  lens: Lens;
  weight: { label: string; st: string } | null;
  now: number;
  onChanged: () => void;
}) {
  const refs = refsText(c.refs, lens);
  const [open, setOpen] = useState(false);
  // Large companies have thousands of findings per cause: list them a page at a time.
  const [limit, setLimit] = useState(PAGE_SIZE);
  const n = c.findings.length;
  const agents = new Set(c.findings.map((f) => f.agent.id)).size;
  const askable = c.findings.filter((f) => !f.request && f.agent.owner_name);
  const asked = c.findings.filter((f) => f.request).length;
  const severe = c.worst === "critical" || c.worst === "high";
  return (
    <div className={cx("cause", severe && "crit")}>
      <span className="cause-cnt">
        {agents}
        <small>
          agent{agents === 1 ? "" : "s"}
          {n !== agents && ` · ${n} findings`}
        </small>
      </span>
      <div className="min-w-0">
        <h3>
          {c.title}
          {c.kind !== "flagged" && c.kind !== "idle" && (
            <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">
              {c.kind}
            </span>
          )}
        </h3>
        <p className="cause-desc">
          <span className={cx("st", SEVERITY_ST[c.worst])}>{SEVERITY_LABEL[c.worst]}</span>
          {refs && <> · {refs}</>}
        </p>
        {weight && <p className={cx("st cause-weight", weight.st)}>{weight.label}</p>}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="mt-2 text-xs font-semibold text-primary hover:underline"
        >
          {open ? "Hide agents" : `Show ${n === 1 ? "the agent" : `all ${n}`}`}
        </button>
      </div>
      <span className="cause-fx">
        <b>{c.action}</b>
        {c.kind === "flagged"
          ? "The governance team's call"
          : asked > 0
            ? `${asked} of ${n} owner${n === 1 ? "" : "s"} asked`
            : "No owner asked yet"}
      </span>
      <div className="cause-go">
        {c.kind === "flagged" ? (
          <span className="st wait">Review</span>
        ) : askable.length > 0 ? (
          <SignedButton
            label={askable.length === 1 ? "Ask the owner →" : `Ask ${askable.length} owners →`}
            busyLabel="Sending…"
            className="act"
            onRun={async (name) => {
              for (const f of askable) await askOwners({ finding_id: f.id, requested_by: name });
              onChanged();
            }}
          />
        ) : asked > 0 ? (
          <Link href="/requests" className="st wait hover:underline">
            Owners asked
          </Link>
        ) : (
          <span className="st mut">Name an owner first</span>
        )}
      </div>
      {open && (
        <div className="cause-agents relative min-w-0 overflow-x-auto">
          <table className="htable" style={{ minWidth: 640 }}>
            <thead>
              <tr>
                <th>Agent</th>
                <th>Owner</th>
                <th>Severity</th>
                <th>What&apos;s wrong</th>
                <th className="r">Action</th>
              </tr>
            </thead>
            <tbody>
              {c.findings.slice(0, limit).map((f) => (
                <FindingRow
                  key={f.id}
                  finding={f}
                  aiAct={lens === "eu_ai_act"}
                  now={now}
                  onChanged={onChanged}
                />
              ))}
            </tbody>
          </table>
          {n > limit && (
            <button
              type="button"
              onClick={() => setLimit((k) => k + PAGE_SIZE)}
              className="w-full border-b border-line py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
            >
              Show {Math.min(PAGE_SIZE, n - limit)} more of {n - limit}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function FindingRow({
  finding: f,
  aiAct,
  now,
  onChanged,
}: {
  finding: FindingView;
  aiAct: boolean;
  now: number;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <tr>
      <td className="align-top">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/agents/${f.agent.id}`} className="font-semibold hover:underline">
            {f.agent.name}
          </Link>
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {f.agent.team_label} · {PLATFORM_LABEL[f.agent.platform]}
          {f.agent.risk_tier === "high" && (
            <span className="font-semibold text-destructive-ink"> · Can write</span>
          )}
          {aiAct && <> · AI Act: {AI_ACT_LABEL[f.agent.ai_act_level]} (suggested)</>}
        </div>
      </td>
      <td className={cx("align-top", !f.agent.owner_name && "font-semibold text-destructive-ink")}>
        {f.agent.owner_name ?? "No owner"}
      </td>
      <td className="align-top">
        <span className={cx("st", SEVERITY_ST[f.severity])}>{SEVERITY_LABEL[f.severity]}</span>
      </td>
      <td className="align-top">
        <p className="max-w-[46ch]">{f.reason}</p>
        {f.detected_at && (
          <p className="mt-0.5 text-xs text-muted-foreground" title={fullDate(f.detected_at)}>
            {f.kind === "idle" ? "Last seen" : "Checked"}{" "}
            {relativeTime(f.detected_at, now).toLowerCase()}
          </p>
        )}
        {f.fix_prompt && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="mt-1 text-xs font-semibold text-primary hover:underline"
          >
            {open ? "Hide fix prompt" : "Show fix prompt"}
          </button>
        )}
        {open && f.fix_prompt && (
          <div className="fixprompt">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="kicker">Paste into Claude in the agent&apos;s folder</span>
              <CopyButton text={f.fix_prompt} />
            </div>
            <p>{f.fix_prompt}</p>
          </div>
        )}
      </td>
      <td className="r align-top">
        <div className="flex flex-col items-end gap-1.5">
          <Link href={`/agents/${f.agent.id}`} className="textlink">
            Open agent
          </Link>
          <AskOwner finding={f} now={now} onSent={onChanged} />
        </div>
      </td>
    </tr>
  );
}

/** F33: who was asked, and when; or a button to ask. Flagged agents are the governance team's own call. */
function AskOwner({
  finding: f,
  now,
  onSent,
}: {
  finding: FindingView;
  now: number;
  onSent: () => void;
}) {
  if (f.kind === "flagged") return null;
  if (f.request)
    return (
      <Link
        href="/requests"
        title={fullDate(f.request.requested_at)}
        className="text-xs text-muted-foreground hover:text-foreground hover:underline"
      >
        {f.request.requested_by === RUNA
          ? "Runa asked the owner"
          : `Asked by ${f.request.requested_by}`}{" "}
        {relativeTime(f.request.requested_at, now).toLowerCase()}
      </Link>
    );
  if (!f.agent.owner_name) return null;
  return (
    <SignedButton
      label={f.kind === "idle" ? "Ask to retire" : "Ask the owner"}
      busyLabel="Sending…"
      className="text-xs font-semibold text-primary hover:underline disabled:opacity-60"
      onRun={async (name) => {
        await askOwners({ finding_id: f.id, requested_by: name });
        onSent();
      }}
    />
  );
}
