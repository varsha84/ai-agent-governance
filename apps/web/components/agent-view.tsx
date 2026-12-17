"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import type {
  ActionView,
  AgentDetail,
  AiActLevel,
  ControlId,
  DecisionRequest,
  EvidenceSource,
  EvidenceView,
  PolicyResultView,
  PolicyStatus,
  ToolClass,
  ToolRunView,
} from "@trappetarn/controls";
import {
  classifyAiAct,
  decideAgent,
  getAgent,
  getEvidence,
  getRuns,
  recheckAgent,
} from "@/lib/api-client";
import { AiActLevelLabel } from "./ai-act-level-label";
import { CopyButton } from "./copy-button";
import { LEVEL_RULE, LevelBadge, SignedButton } from "./governance-controls";
import {
  PLATFORM_LABEL,
  POLICY_STATUS_LABEL,
  POLICY_TITLE,
  frameworkLabel,
  fullDate,
  relativeTime,
  shortTime,
  shortToolName,
} from "./format";
import { PageCrumb } from "./app-sidebar";
import { ErrorState } from "./states";
import {
  AgentStatusBadge,
  ArrowRightIcon,
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  Card,
  ChevronLeftIcon,
  LiveIndicator,
  POLICY_TONE,
  PolicyStatusBadge,
  PolicyStatusDot,
  RefreshIcon,
  RiskBadge,
  DiscoveredBadge,
  Skeleton,
  cx,
} from "./ui";
import { usePolling } from "./use-polling";

export function AgentView({ id }: { id: string }) {
  const agent = usePolling<AgentDetail>(`agent:${id}`, (s) => getAgent(id, s));
  const runs = usePolling(`runs:${id}`, (s) => getRuns(id, 50, s));
  const evidence = usePolling(`evidence:${id}`, (s) => getEvidence(id, s));

  if (agent.loading) return <AgentSkeleton />;
  if (!agent.data) {
    return (
      <div className="view">
        <BackLink />
        <ErrorState error={agent.error} onRetry={agent.refresh} />
      </div>
    );
  }

  const a = agent.data;
  const now = Math.max(agent.fetchedAt, runs.fetchedAt);
  const refreshAll = () => {
    agent.refresh();
    runs.refresh();
    evidence.refresh();
  };

  return (
    <div className="view agent-page">
      <PageCrumb name={a.name} />
      <AgentHeader agent={a} now={now} stale={Boolean(agent.error)} onRechecked={refreshAll} />
      <OwnerBlock agent={a} now={now} />

      <div className="cols3">
        <CanDo agent={a} />
        <ChecksSummary agent={a} />
        <History agent={a} evidence={evidence.data?.evidence} now={now} />
      </div>

      <div className="two">
        <DecisionCard agent={a} now={now} onChanged={refreshAll} />
        <AiActCard agent={a} now={now} onChanged={refreshAll} />
      </div>

      <div className="agent-main">
        <div className="view min-w-0 content-start">
          <InstructionsCard agent={a} />
          <PoliciesCard agent={a} now={now} />
          <div id="actions" className="scroll-mt-20">
            <ActionsCard actions={a.actions} />
          </div>
          <RunsCard runs={runs.data?.runs} now={now} loading={runs.loading} />
          <div id="evidence" className="scroll-mt-20">
            <EvidenceCard
              evidence={evidence.data?.evidence}
              policies={a.policies}
              now={now}
              loading={evidence.loading}
            />
          </div>
        </div>
        <div className="view min-w-0 content-start">
          <UsageCard agent={a} runs={runs.data?.runs} now={now} />
          {/* Both come from Claude Code's own settings and hooks; other platforms don't report them. */}
          {a.platform === "claude_code" && <ConfigCheckCard agent={a} now={now} />}
          <ConnectorsCard agent={a} />
          {a.platform === "claude_code" && <AllowedToolsCard agent={a} />}
          <ScheduledTasksCard agent={a} />
        </div>
      </div>
    </div>
  );
}

function BackLink() {
  return (
    <Link
      href="/agents"
      className="inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-foreground"
    >
      <ChevronLeftIcon className="size-4" />
      Agents
    </Link>
  );
}

// ---------- Header ----------

function AgentHeader({
  agent: a,
  now,
  stale,
  onRechecked,
}: {
  agent: AgentDetail;
  now: number;
  stale: boolean;
  onRechecked: () => void;
}) {
  const live = a.source === "hooks" || a.source === "api";
  return (
    <div className="phead">
      <div className="agent-head min-w-0">
        <p className="kicker">
          Agent · {a.team_label}
          {a.business_process ? ` · ${a.business_process}` : ""}
        </p>
        <h1>
          {a.name}
          {live && <span className="live-tag text-[11px]">Live</span>}
        </h1>
        <div className="meta">
          <span>
            Platform <b>{PLATFORM_LABEL[a.platform]}</b>
          </span>
          {a.folder_name && (
            <span>
              Folder <b className="font-mono text-[12.5px]">{a.folder_name}</b>
            </span>
          )}
          <RiskBadge tier={a.risk_tier} />
          <AgentStatusBadge status={a.status} />
          {a.approved_at && (
            <span title={fullDate(a.approved_at)}>
              Approved <b>{shortTime(a.approved_at, now)}</b>
              {a.approved_by ? ` by ${a.approved_by}` : ""}
            </span>
          )}
          {a.discovered && <DiscoveredBadge />}
        </div>
        {a.purpose ? (
          <>
            <p className="desc">{a.purpose}</p>
            <p className="src">Purpose given at connect · registered {fullDate(a.registered_at)}</p>
          </>
        ) : (
          <p className="src">
            No purpose given at connect · registered {fullDate(a.registered_at)}
          </p>
        )}
        {a.discovered && (
          <p className="max-w-2xl text-sm text-muted-foreground">
            Found by the Runa plugin: this folder reports activity, but nobody has registered it
            yet. Its owner registers it by running{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[13px] text-foreground">
              /runa:connect
            </code>{" "}
            in the folder.
          </p>
        )}
      </div>
      <div className="flex flex-col items-start gap-3 sm:items-end">
        <Link href={`/report?agent=${a.id}`} className={BUTTON_PRIMARY}>
          Export evidence
          <span className="-mr-3 grid size-[22px] place-items-center rounded-full bg-primary-foreground text-primary">
            <ArrowRightIcon className="size-3" />
          </span>
        </Link>
        {a.status !== "retired" && (
          <div className="flex items-center gap-3">
            <LiveIndicator stale={stale} />
            <RecheckButton id={a.id} onDone={onRechecked} />
          </div>
        )}
      </div>
    </div>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

/**
 * The owner, as in the product mockups. Email, department and manager come from the customer's
 * employee directory (ADR 0017, loaded by CSV import); without one we show what Runa knows.
 */
function OwnerBlock({ agent: a, now }: { agent: AgentDetail; now: number }) {
  return (
    <section className="owner" aria-label="Owner">
      <div className="avatar" aria-hidden>
        {a.owner_name ? initials(a.owner_name) : "?"}
      </div>
      <div className="owner-main">
        <p className="kicker">Owner</p>
        {a.owner_name ? (
          <p className="owner-name">{a.owner_name}</p>
        ) : (
          <p className="owner-name text-destructive-ink">No owner recorded</p>
        )}
        <p className="owner-role">
          {a.owner_directory?.department ?? a.team_label}
          {a.owner_directory?.employment_status === "left" && (
            <span className="ml-2 font-semibold text-destructive-ink">Has left</span>
          )}
        </p>
      </div>
      <dl className="owner-facts">
        <div>
          <dt>Team</dt>
          <dd>{a.team_label}</dd>
        </div>
        <div>
          <dt>Registered</dt>
          <dd title={fullDate(a.registered_at)}>{relativeTime(a.registered_at, now)}</dd>
        </div>
        <div>
          <dt>Last seen</dt>
          <dd title={a.last_seen_at ? fullDate(a.last_seen_at) : undefined}>
            {a.last_seen_at ? relativeTime(a.last_seen_at, now) : "Never"}
          </dd>
        </div>
        <div>
          <dt>Business process</dt>
          <dd>{a.business_process ?? <span className="text-muted-foreground">Not given</span>}</dd>
        </div>
      </dl>
      <OwnerDirectory agent={a} />
    </section>
  );
}

// ---------- Can do / checks / history ----------

/** One line per action: what the agent did with it, from its runs and its pre-allowed tools. */
function actionVerdict(x: ActionView, allowed: string[]): { text: string; tone?: string } {
  if (allowed.includes(x.name))
    return {
      text: "Without asking",
      tone: x.level === "high" ? "text-destructive-ink" : undefined,
    };
  if (x.runs === 0) return { text: "Registered, not used", tone: "text-muted-foreground" };
  if (x.autonomous_runs === 0) return { text: "Asked first" };
  return {
    text: `${x.autonomous_runs} of ${x.runs} on its own`,
    tone: x.level === "high" ? "text-destructive-ink" : undefined,
  };
}

function CanDo({ agent: a }: { agent: AgentDetail }) {
  const order = { high: 0, medium: 1, low: 2 } as const;
  const top = [...a.actions]
    .sort((x, y) => order[x.level] - order[y.level] || y.runs - x.runs)
    .slice(0, 5);
  const schedule = a.scheduled_tasks[0];
  return (
    <section className="block">
      <div className="bh">
        <h2>Can do</h2>
        <span>
          {a.actions.length > 0
            ? `${a.actions.length} ${a.actions.length === 1 ? "action" : "actions"}`
            : `${a.connectors.length} ${a.connectors.length === 1 ? "connector" : "connectors"}`}
        </span>
      </div>
      <dl className="dl">
        {top.length === 0 &&
          (a.connectors.length === 0 ? (
            <div>
              <dt>Actions</dt>
              <dd className="text-muted-foreground">None yet</dd>
            </div>
          ) : (
            // No action has a level yet: show the registered connectors and what ACC-3 found.
            a.connectors.map((c) => (
              <div key={c.server}>
                <dt className="min-w-0">
                  <span className="font-mono text-[12.5px] text-foreground">{c.server}</span> ·{" "}
                  {c.tools.length} {c.tools.length === 1 ? "tool" : "tools"}
                </dt>
                <dd
                  className={
                    a.connectors_unused?.includes(c.server)
                      ? "text-destructive-ink"
                      : c.used
                        ? undefined
                        : "text-muted-foreground"
                  }
                >
                  {a.connectors_unused?.includes(c.server)
                    ? "Never used"
                    : c.used
                      ? "Used"
                      : "Not used yet"}
                </dd>
              </div>
            ))
          ))}
        {top.map((x) => {
          const v = actionVerdict(x, a.allowed_tools);
          return (
            <div key={x.name}>
              <dt className="min-w-0 truncate font-mono text-[12.5px]" title={x.name}>
                {actionLabel(x.name)}
              </dt>
              <dd className={v.tone}>{v.text}</dd>
            </div>
          );
        })}
        {a.platform === "claude_code" && (
          <div>
            <dt>Pre-allowed tools</dt>
            <dd className={a.allowed_tools.length > 0 ? "text-destructive-ink" : undefined}>
              {a.allowed_tools.length === 0 ? "None: asks first" : a.allowed_tools.length}
            </dd>
          </div>
        )}
        <div>
          <dt>Runs</dt>
          <dd>
            {schedule
              ? `${schedule.schedule}${a.scheduled_tasks.length > 1 ? ` +${a.scheduled_tasks.length - 1}` : ""}`
              : "When asked"}
          </dd>
        </div>
      </dl>
      {a.actions.length > top.length && (
        <a href="#actions" className="textlink">
          All {a.actions.length} actions
        </a>
      )}
    </section>
  );
}

const ST_CLASS: Record<PolicyStatus, string> = {
  pass: "ok",
  fail: "bad",
  no_data: "mut",
  not_applicable: "mut",
};

function ChecksSummary({ agent: a }: { agent: AgentDetail }) {
  return (
    <section className="block">
      <div className="bh">
        <h2>Checks</h2>
        <span>
          {a.policies_passing} of {a.policies_total} pass
        </span>
      </div>
      {a.policies.length === 0 ? (
        <p className="text-sm text-muted-foreground">Not screened yet.</p>
      ) : (
        <dl className="dl">
          {a.policies.map((p) => {
            const off = !p.enabled;
            const refs = p.supports.map((x) => `${frameworkLabel(x.framework)} ${x.ref}`);
            return (
              <div key={p.control_id}>
                <dt className="min-w-0">
                  <span className="block text-foreground">{p.title}</span>
                  <span className="block font-mono text-[11px]">{p.control_id}</span>
                  {refs.length > 0 && (
                    <span className="block text-[11.5px]">{refs.join(" · ")}</span>
                  )}
                </dt>
                <dd className={cx("st", off ? "mut" : ST_CLASS[p.status])}>
                  {off ? "Off" : POLICY_STATUS_LABEL[p.status]}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}

type HistoryItem = { at: string; text: string; tone?: "f" | "p" };

/** Append-only: registration, every decision, and every change of a policy's result. */
function History({
  agent: a,
  evidence,
  now,
}: {
  agent: AgentDetail;
  evidence: EvidenceView[] | undefined;
  now: number;
}) {
  const items: HistoryItem[] = [{ at: a.registered_at, text: "Registered at connect" }];
  for (const d of a.decisions) {
    items.push({
      at: d.decided_at,
      text: `${DECISION_LABEL[d.decision]} by ${d.decided_by}`,
      tone: d.decision === "approved" ? "p" : d.decision === "flagged" ? "f" : undefined,
    });
  }
  // Only status changes per policy: repeated re-checks with the same result are one step.
  const last = new Map<ControlId, PolicyStatus>();
  for (const e of [...(evidence ?? [])].sort((x, y) =>
    x.evaluated_at.localeCompare(y.evaluated_at),
  )) {
    if (last.get(e.control_id) === e.status) continue;
    last.set(e.control_id, e.status);
    if (e.status !== "pass" && e.status !== "fail") continue;
    items.push({
      at: e.evaluated_at,
      text: `${e.control_id} ${STATUS_VERB[e.status]}: ${e.reason}`,
      tone: e.status === "fail" ? "f" : "p",
    });
  }
  items.sort((x, y) => x.at.localeCompare(y.at));
  const shown = items.slice(-7);
  return (
    <section className="block">
      <div className="bh">
        <h2>History</h2>
      </div>
      <ol className="tl">
        {shown.map((h, i) => (
          <li key={`${h.at}-${i}`} className={h.tone}>
            <time dateTime={h.at} title={fullDate(h.at)}>
              {shortTime(h.at, now)}
            </time>
            <span className="line-clamp-2">{h.text}</span>
          </li>
        ))}
      </ol>
      {items.length > shown.length && (
        <a href="#evidence" className="textlink">
          All {items.length} events
        </a>
      )}
    </section>
  );
}

// ---------- Instructions (ADR 0018) ----------

/**
 * ADR 0018: instruction text is stored only when the company switches it on and the owner consents.
 * That setting isn't built, so the text is never stored: show the review result (INS-1) instead.
 */
function InstructionsCard({ agent: a }: { agent: AgentDetail }) {
  const ins = a.policies.find((p) => p.control_id === "INS-1");
  return (
    <section className="block">
      <div className="bh">
        <h2>Instructions</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        Runa keeps metadata, not content. Instructions are shown only when your company switches it
        on and the owner agrees; until then you see the review&apos;s findings.
      </p>
      {ins && ins.enabled ? (
        <div className="note">
          <b
            className={cx(
              ins.status === "pass" && "ok",
              ins.status !== "fail" && ins.status !== "pass" && "mut",
            )}
          >
            {ins.status === "pass" ? "✓" : ins.status === "fail" ? "!" : "·"}
          </b>
          <p className="text-sm">
            <strong className="font-semibold">Review · {POLICY_STATUS_LABEL[ins.status]}.</strong>{" "}
            {ins.reason}
          </p>
        </div>
      ) : (
        <p className="src">Instruction review (INS-1) is off for this company.</p>
      )}
    </section>
  );
}

/**
 * The owner as the employee directory knows them (ADR 0020, directory CSV import), or why that isn't
 * known. Rendered inside the owner block, under its facts.
 */
function OwnerDirectory({ agent: a }: { agent: AgentDetail }) {
  if (!a.owner_name) return null;
  if (!a.directory_loaded)
    return (
      <p className="src owner-src">
        Email, department and manager come from your employee directory, not loaded yet ·{" "}
        <Link href="/connect#directory" className="text-primary hover:underline">
          Load directory
        </Link>
      </p>
    );
  const p = a.owner_directory;
  if (!p)
    return (
      <p className="owner-src text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">{a.owner_name}</span> is not in the employee
        directory, so Runa has no contact details or department for them.{" "}
        <Link href="/connect#directory" className="font-semibold text-primary hover:underline">
          Check the directory
        </Link>
      </p>
    );
  return (
    <div className="owner-src grid gap-3">
      <dl className="owner-facts">
        <div>
          <dt>Department</dt>
          <dd>{p.department ?? "—"}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>
            {p.email ? (
              <a
                href={`mailto:${p.email}`}
                title={p.email}
                className="text-primary hover:underline"
              >
                {p.email}
              </a>
            ) : (
              "—"
            )}
          </dd>
        </div>
        <div>
          <dt>Chat</dt>
          <dd>{p.chat_handle ?? "—"}</dd>
        </div>
        <div>
          <dt>Manager</dt>
          <dd>{p.manager_name ?? "—"}</dd>
        </div>
      </dl>
      {p.employment_status === "left" && (
        <p className="text-sm font-semibold text-destructive-ink">
          {a.owner_name} has left the company. Reassign this agent
          {p.manager_name ? ` (their manager was ${p.manager_name})` : ""} or retire it.
        </p>
      )}
      <p className="src">
        From the employee directory{p.team ? ` · directory team ${p.team}` : ""}
      </p>
    </div>
  );
}

function RecheckButton({ id, onDone }: { id: string; onDone: () => void }) {
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const run = async () => {
    setState("running");
    try {
      await recheckAgent(id);
      setState("done");
      onDone();
    } catch {
      setState("error");
    }
  };
  return (
    <div className="flex items-center gap-2">
      {state === "done" && (
        <span className="text-xs font-semibold text-success-ink">Evidence recorded</span>
      )}
      {state === "error" && (
        <span className="text-xs font-semibold text-destructive-ink">Re-check failed</span>
      )}
      <button
        type="button"
        onClick={run}
        disabled={state === "running"}
        className={BUTTON_SECONDARY}
      >
        <RefreshIcon className={cx("size-4", state === "running" && "animate-spin")} />
        {state === "running" ? "Re-checking…" : "Re-check"}
      </button>
    </div>
  );
}

// ---------- Decision (F26) ----------

const DECISION_LABEL: Record<AgentDetail["decisions"][number]["decision"], string> = {
  approved: "Approved",
  approval_revoked: "Approval revoked",
  flagged: "Flagged",
  unflagged: "Unflagged",
  retired: "Retired",
};

const LINK_BUTTON = "text-xs font-semibold text-muted-foreground hover:text-foreground";

function DecisionCard({
  agent: a,
  now,
  onChanged,
}: {
  agent: AgentDetail;
  now: number;
  onChanged: () => void;
}) {
  const decide = (decision: DecisionRequest["decision"]) => async (name: string) => {
    await decideAgent(a.id, { decision, decided_by: name });
    onChanged();
  };
  const when = (t: string | null) => (t ? relativeTime(t, now).toLowerCase() : "");

  let text: ReactNode;
  let main: ReactNode = null;
  if (a.status === "retired") {
    text = `Retired ${when(a.decommissioned_at)}${a.decommissioned_by ? ` by ${a.decommissioned_by}` : ""}. It can no longer connect; its evidence is kept in the report.`;
  } else if (a.flagged) {
    text = "Flagged: pulled back for review.";
    main = (
      <SignedButton
        label="Unflag"
        busyLabel="Saving…"
        className={BUTTON_SECONDARY}
        onRun={decide("unflag")}
      />
    );
  } else if (a.approved_at) {
    text = `Approved for production ${when(a.approved_at)}${a.approved_by ? ` by ${a.approved_by}` : ""}.`;
  } else if (a.status === "ready") {
    text = "Every policy passes. Ready to approve.";
    main = (
      <SignedButton
        label="Approve for production"
        busyLabel="Approving…"
        className={BUTTON_PRIMARY}
        onRun={decide("approve")}
      />
    );
  } else if (a.status === "needs_fixes") {
    text = (
      <>
        Fix the failing policies before approval.{" "}
        <Link href="/requests" className="font-semibold text-primary hover:underline">
          Open employee tasks
        </Link>
      </>
    );
  } else {
    text = "Waiting for the agent to run once before it can be approved.";
  }

  return (
    <Card
      title="Decision"
      description="Approve, flag or retire. Every decision is signed and kept."
    >
      <p className="text-sm text-foreground">{text}</p>
      {a.status !== "retired" && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {main}
          {a.approved_at && !a.flagged && (
            <SignedButton
              label="Revoke approval"
              busyLabel="Saving…"
              confirm="Revoke the approval? The agent goes back to needing a decision."
              className={LINK_BUTTON}
              onRun={decide("revoke_approval")}
            />
          )}
          {!a.flagged && (
            <SignedButton
              label="Flag"
              busyLabel="Saving…"
              confirm="Flag this agent for review? It shows as Flagged everywhere until you unflag it."
              className={LINK_BUTTON}
              onRun={decide("flag")}
            />
          )}
          <SignedButton
            label="Retire"
            busyLabel="Retiring…"
            confirm="Retire this agent? It can no longer connect and leaves every list. Its evidence is kept in the report."
            className={LINK_BUTTON}
            onRun={decide("retire")}
          />
        </div>
      )}
      {/* The sentence above already states the latest decision; the log adds the earlier ones. */}
      {a.decisions.length > 1 && (
        <ul className="mt-3 space-y-1 border-t border-line pt-2.5 text-xs text-muted-foreground">
          {a.decisions.slice(0, 3).map((d) => (
            <li key={`${d.decision}-${d.decided_at}`} title={fullDate(d.decided_at)}>
              {DECISION_LABEL[d.decision]} by {d.decided_by}, {when(d.decided_at)}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------- EU AI Act level (ADR 0029) ----------

const AI_ACT_NAME: Record<AiActLevel, string> = {
  unacceptable: "Unacceptable",
  high: "High",
  limited: "Limited",
  minimal: "Minimal",
};

/**
 * The agent's EU AI Act level: Runa's suggestion until a person confirms it, or sets another level
 * with a reason. Every decision is signed and kept, so the auditor sees who classified the agent and why.
 */
function AiActCard({
  agent: a,
  now,
  onChanged,
}: {
  agent: AgentDetail;
  now: number;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [level, setLevel] = useState<AiActLevel>(a.ai_act_level);
  const [reason, setReason] = useState("");
  const c = a.ai_act_confirmed;
  const when = (t: string) => relativeTime(t, now).toLowerCase();
  const save = (chosen: AiActLevel, why: string) => async (name: string) => {
    await classifyAiAct(a.id, { level: chosen, reason: why, decided_by: name });
    setEditing(false);
    setReason("");
    onChanged();
  };
  const changing = level !== a.ai_act_suggested;
  const retired = a.status === "retired";

  return (
    <Card
      title="EU AI Act level"
      description="Runa suggests a level from the purpose and tools. A person confirms it."
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <AiActLevelLabel level={a.ai_act_level} />
        <span className="text-xs text-muted-foreground">
          {c ? `Confirmed by ${c.decided_by}, ${when(c.decided_at)}` : "Suggested by Runa"}
        </span>
      </div>
      <p className="mt-2 text-sm text-foreground">{c ? c.reason : a.ai_act_basis}</p>
      {c && c.level !== a.ai_act_suggested && !a.ai_act_review && (
        <p className="mt-1 text-xs text-muted-foreground">
          Runa suggests {AI_ACT_NAME[a.ai_act_suggested]}: {a.ai_act_basis}
        </p>
      )}
      {a.ai_act_review && (
        <p className="mt-2 text-sm font-semibold text-warning-ink">
          Runa&apos;s suggestion changed to {AI_ACT_NAME[a.ai_act_suggested]} since this was
          confirmed: {a.ai_act_basis} Review the level (AI Act Art 25(1)(c)).
        </p>
      )}

      {!retired && !editing && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {(!c || a.ai_act_review) && (
            <SignedButton
              label={`Confirm ${AI_ACT_NAME[a.ai_act_suggested]}`}
              busyLabel="Saving…"
              className={BUTTON_SECONDARY}
              onRun={save(a.ai_act_suggested, "")}
            />
          )}
          <button
            type="button"
            className={LINK_BUTTON}
            onClick={() => {
              setLevel(a.ai_act_level);
              setEditing(true);
            }}
          >
            Change level
          </button>
        </div>
      )}

      {!retired && editing && (
        <div className="mt-3 grid gap-2.5 border-t border-line pt-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Level
            <select
              className="setup-select max-w-48 text-sm text-foreground"
              value={level}
              onChange={(e) => setLevel(e.target.value as AiActLevel)}
            >
              {(Object.keys(AI_ACT_NAME) as AiActLevel[]).map((l) => (
                <option key={l} value={l}>
                  {AI_ACT_NAME[l]}
                  {l === a.ai_act_suggested ? " (Runa's suggestion)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            {changing ? "Why (kept as evidence)" : "Note (optional)"}
            <textarea
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                changing
                  ? "e.g. Only drafts a shortlist; a recruiter decides (Art 6(3))."
                  : "Confirmed Runa's suggestion."
              }
              className="w-full resize-y border-0 border-b border-line bg-transparent py-1 text-sm text-foreground outline-none focus:border-primary"
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <SignedButton
              label="Save level"
              busyLabel="Saving…"
              disabled={changing && reason.trim() === ""}
              title={changing && reason.trim() === "" ? "Add a reason first" : undefined}
              className={BUTTON_PRIMARY}
              onRun={save(level, reason.trim())}
            />
            <button type="button" className={LINK_BUTTON} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            An Annex III agent that only does a narrow or preparatory task, and doesn&apos;t profile
            people, may not be high-risk (Art 6(3)). Write that down as the reason.
          </p>
        </div>
      )}

      {a.ai_act_history.length > 1 && (
        <ul className="mt-3 space-y-1 border-t border-line pt-2.5 text-xs text-muted-foreground">
          {a.ai_act_history.slice(1, 4).map((h) => (
            <li key={h.decided_at} title={fullDate(h.decided_at)}>
              {AI_ACT_NAME[h.level]} by {h.decided_by}, {when(h.decided_at)}: {h.reason}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------- Policies ----------

function PoliciesCard({ agent: a, now }: { agent: AgentDetail; now: number }) {
  return (
    <Card
      title="Policies"
      description={
        `${a.policies_passing} of ${a.policies_total} that apply passing` +
        (a.policies_waiting > 0 ? ` · ${a.policies_waiting} waiting for a run` : "")
      }
      bodyClassName=""
    >
      {a.policies.length === 0 ? (
        <p className="text-sm text-muted-foreground">This agent hasn&apos;t been screened yet.</p>
      ) : (
        <ul className="border-b border-line">
          {a.policies.map((p) => (
            <PolicyRow key={p.control_id} policy={p} now={now} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function PolicyRow({ policy: p, now }: { policy: PolicyResultView; now: number }) {
  // F28: a switched-off policy shows its last row as "Off". It doesn't count and needs no fix.
  const off = !p.enabled;
  return (
    <li
      className={cx(
        "flex gap-3 border-t border-line py-4 first:border-t-0",
        !off && p.status === "fail" && "policy-fail",
        off && "opacity-70",
      )}
    >
      <PolicyStatusDot status={off ? "not_applicable" : p.status} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h3 className="text-[15px] font-semibold text-foreground">{p.title}</h3>
            <span className="font-mono text-xs text-muted-foreground">{p.control_id}</span>
          </div>
          <PolicyStatusBadge
            status={off ? "not_applicable" : p.status}
            label={off ? "Off" : undefined}
          />
        </div>
        <p className="mt-1 text-sm text-foreground">
          {off
            ? `${p.reason.startsWith("Switched off") ? p.reason : "Switched off"} in Agent standards. It doesn't count towards status.`
            : p.reason}
        </p>

        {!off && p.fix_prompt && (
          <div className="mt-3 grid gap-1.5 border-l-2 border-primary py-1 pl-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="kicker">
                Fix prompt · paste into Claude in the agent&apos;s folder
              </span>
              <CopyButton text={p.fix_prompt} />
            </div>
            <p className="font-mono text-[12.5px] leading-relaxed break-words text-primary">
              {p.fix_prompt}
            </p>
          </div>
        )}

        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {p.supports.length > 0 && (
            <span>
              Supports{" "}
              {p.supports.map((s, i) => (
                <span key={`${s.framework}-${s.ref}`}>
                  {i > 0 && ", "}
                  <span className="font-semibold text-foreground">
                    {frameworkLabel(s.framework)} {s.ref}
                  </span>
                </span>
              ))}
            </span>
          )}
          {p.evaluated_at && (
            <span title={fullDate(p.evaluated_at)}>
              Checked {relativeTime(p.evaluated_at, now)}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

// ---------- Evidence ----------

const STATUS_VERB: Record<PolicyStatus, string> = {
  pass: "passed",
  fail: "failed",
  not_applicable: "not applicable",
  no_data: "no data",
};

const SOURCE_LABEL: Record<EvidenceSource, string> = {
  harness: "Claude Code",
  self_reported: "self-reported",
  grc: "governance team",
  ai_review: "AI review",
};

function EvidenceCard({
  evidence,
  policies,
  now,
  loading,
}: {
  evidence: EvidenceView[] | undefined;
  policies: PolicyResultView[];
  now: number;
  loading: boolean;
}) {
  const rows = evidence ?? [];
  const order: ControlId[] = [
    ...policies.map((p) => p.control_id),
    ...rows.map((e) => e.control_id).filter((c) => !policies.some((p) => p.control_id === c)),
  ].filter((c, i, arr) => arr.indexOf(c) === i);
  const titles = new Map(policies.map((p) => [p.control_id, p.title]));

  return (
    <Card
      title="Evidence history"
      description="Status changes over time. Append-only, newest on the right."
    >
      {loading ? (
        <div className="space-y-2">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-3/4" />
        </div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No evidence recorded yet.</p>
      ) : (
        <>
          <ul className="space-y-3">
            {order.map((control) => {
              const chain = rows
                .filter((e) => e.control_id === control)
                .sort((x, y) => x.evaluated_at.localeCompare(y.evaluated_at));
              // Collapse consecutive records with the same status (e.g. re-checks) into one step.
              const steps: { e: EvidenceView; count: number }[] = [];
              for (const e of chain) {
                const last = steps[steps.length - 1];
                if (last && last.e.status === e.status) last.count++;
                else steps.push({ e, count: 1 });
              }
              return (
                <li key={control} className="grid gap-1.5 sm:grid-cols-[13rem_1fr] sm:gap-3">
                  <div className="min-w-0 text-sm">
                    <span className="font-mono text-xs text-muted-foreground">{control}</span>{" "}
                    <span className="text-foreground">
                      {titles.get(control) ?? POLICY_TITLE[control]}
                    </span>
                  </div>
                  <ol className="flex flex-wrap items-center gap-1.5">
                    {steps.map(({ e, count }, i) => (
                      <li key={e.id} className="flex items-center gap-1.5">
                        {i > 0 && <ArrowRightIcon className="size-3.5 text-muted-foreground" />}
                        <span
                          className={cx(
                            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ring-1 ring-inset",
                            POLICY_TONE[e.status],
                          )}
                          title={`${POLICY_STATUS_LABEL[e.status]} · ${fullDate(e.evaluated_at)} · ${e.reason}`}
                        >
                          <span className="font-semibold">{STATUS_VERB[e.status]}</span>
                          <span className="tabular-nums opacity-80">
                            {shortTime(e.evaluated_at, now)}
                          </span>
                          {count > 1 && <span className="opacity-70">×{count}</span>}
                        </span>
                      </li>
                    ))}
                  </ol>
                </li>
              );
            })}
          </ul>
          <details className="group mt-4 border-t border-line pt-3">
            <summary className="cursor-pointer text-xs font-semibold text-muted-foreground hover:text-foreground">
              All {rows.length} evidence records
            </summary>
            <div className="mt-2 max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="font-mono text-[10.5px] tracking-wider text-muted-foreground uppercase">
                  <tr>
                    <th className="py-1 pr-3 font-normal">Time</th>
                    <th className="py-1 pr-3 font-normal">Policy</th>
                    <th className="py-1 pr-3 font-normal">Result</th>
                    <th className="py-1 pr-3 font-normal">Reason</th>
                    <th className="py-1 font-normal">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((e) => (
                    <tr key={e.id} className="align-top">
                      <td className="py-1.5 pr-3 whitespace-nowrap text-muted-foreground tabular-nums">
                        {shortTime(e.evaluated_at, now)}
                      </td>
                      <td className="py-1.5 pr-3 font-mono whitespace-nowrap">{e.control_id}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{STATUS_VERB[e.status]}</td>
                      <td className="py-1.5 pr-3 text-foreground">{e.reason}</td>
                      <td className="py-1.5 whitespace-nowrap text-muted-foreground">
                        {e.sources.map((s) => SOURCE_LABEL[s]).join(", ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </Card>
  );
}

// ---------- Tool runs ----------

const CLASS_LABEL: Record<ToolClass, string> = {
  external_write: "External write",
  external_read: "External read",
  local_write: "Local write",
  internal: "Internal",
};

function ApprovalBadge({ run }: { run: ToolRunView }) {
  if (run.covered_by_exception) return <span className="st mut">Covered by exception</span>;
  if (run.approval === "human") return <span className="st ok">Human-approved</span>;
  if (run.tool_class === "external_write") return <span className="st bad">Autonomous</span>;
  return <span className="st mut font-normal">Autonomous</span>;
}

function RunsCard({
  runs,
  now,
  loading,
}: {
  runs: ToolRunView[] | undefined;
  now: number;
  loading: boolean;
}) {
  return (
    <Card
      title="Tool runs"
      description="Last 50, newest first. We keep tool names and approvals; content is discarded on arrival."
      bodyClassName=""
    >
      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-7 w-full" />
          ))}
        </div>
      ) : !runs || runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No tool runs yet. They appear here within seconds of the agent&apos;s next session.
        </p>
      ) : (
        <ol
          className="max-h-[560px] divide-y divide-line overflow-y-auto border-b border-line"
          tabIndex={0}
          aria-label="Tool runs"
        >
          {runs.map((r) => (
            <li
              key={r.id}
              className="run-row grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-1 py-2.5 sm:grid-cols-[7.75rem_1fr_auto] sm:items-center"
            >
              <time
                dateTime={r.occurred_at}
                title={fullDate(r.occurred_at)}
                className="font-mono text-xs text-muted-foreground tabular-nums"
              >
                {shortTime(r.occurred_at, now, true)}
              </time>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-mono text-[13px] text-foreground" title={r.tool_name}>
                  {shortToolName(r.tool_name)}
                  {r.programs.length > 0 && (
                    <span className="text-muted-foreground"> · {r.programs.join(", ")}</span>
                  )}
                </span>
                <LevelBadge level={r.level} />
                {r.connector && (
                  <span className="rounded-full bg-secondary px-2 py-px font-mono text-[11px] text-secondary-foreground">
                    {r.connector}
                  </span>
                )}
                <span
                  className={cx(
                    "text-xs",
                    r.tool_class === "external_write"
                      ? "font-semibold text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {CLASS_LABEL[r.tool_class]}
                </span>
              </div>
              <div className="col-start-2 flex flex-wrap items-center gap-1.5 sm:col-start-auto sm:justify-end">
                <ApprovalBadge run={r} />
                {r.reported_by === "self_reported" && (
                  <span
                    className="inline-flex items-center rounded-full border border-dashed border-muted-foreground/50 px-2 py-px text-[11px] text-muted-foreground"
                    title="Reported by the platform or agent itself, not by the Claude Code harness"
                  >
                    Self-reported
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

// ---------- Actions (ADR 0011) ----------

function actionLabel(name: string): string {
  return name.startsWith("Bash:") ? `Bash · ${name.slice(5)}` : shortToolName(name);
}

/**
 * What the agent can do and did, by action: its level, and how often it acted without a human.
 * "Ran on its own" for a high action is what OVS-1 fails on; for a medium one, what gets reviewed.
 */
function ActionsCard({ actions }: { actions: ActionView[] }) {
  const order = { high: 0, medium: 1, low: 2 } as const;
  const sorted = [...actions].sort(
    (x, y) => order[x.level] - order[y.level] || y.runs - x.runs || x.name.localeCompare(y.name),
  );
  return (
    <Card
      title="Actions"
      description="What it can do and what it did. Bash shows the programs a command ran, never its arguments."
      bodyClassName=""
    >
      {sorted.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No actions yet: no connector tools are registered and nothing has run.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="htable min-w-[520px]">
            <thead>
              <tr>
                <th>Action</th>
                <th>Level</th>
                <th className="r">Runs</th>
                <th className="r">Ran on its own</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((x) => {
                const flagged = x.level === "high" && x.autonomous_runs > 0;
                return (
                  <tr key={x.name}>
                    <td>
                      <span className="font-mono text-[13px] text-foreground" title={x.name}>
                        {actionLabel(x.name)}
                      </span>
                      {x.connector && (
                        <span className="ml-2 rounded-full bg-secondary px-2 py-px font-mono text-[11px] text-secondary-foreground">
                          {x.connector}
                        </span>
                      )}
                      {!x.configured && x.connector && (
                        <span
                          className="ml-2 text-xs font-semibold text-destructive-ink"
                          title="Used, but its connector wasn't in the registration"
                        >
                          not registered
                        </span>
                      )}
                    </td>
                    <td>
                      <span
                        title={`${LEVEL_RULE[x.level]}${x.level_set_by === "governance" ? " · set by the governance team" : ""}`}
                      >
                        <LevelBadge level={x.level} />
                      </span>
                    </td>
                    <td className="r text-muted-foreground">{x.runs}</td>
                    <td
                      className={cx(
                        "r",
                        flagged ? "font-semibold text-destructive-ink" : "text-muted-foreground",
                      )}
                    >
                      {x.runs === 0 ? "—" : `${x.autonomous_runs} of ${x.runs}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------- Side panels ----------

/** ADR 0012: when the agent's configuration was last checked, and what CFG-1 found. */
function ConfigCheckCard({ agent: a, now }: { agent: AgentDetail; now: number }) {
  const cfg = a.policies.find((p) => p.control_id === "CFG-1");
  return (
    <Card title="Configuration check" description="File hashes sent at every session start">
      <p className="text-sm text-foreground">
        {a.config_checked_at ? (
          <>
            Last checked{" "}
            <span title={fullDate(a.config_checked_at)}>
              {relativeTime(a.config_checked_at, now).toLowerCase()}
            </span>
          </>
        ) : a.platform === "claude_code" && a.source !== "fixture" ? (
          "Not checked yet: the next session start sends it"
        ) : (
          "Only available through the Claude Code hooks"
        )}
      </p>
      {cfg && cfg.enabled && (
        <p className="mt-2 flex items-start gap-2 text-sm text-muted-foreground">
          <PolicyStatusBadge status={cfg.status} />
          <span>{cfg.reason}</span>
        </p>
      )}
    </Card>
  );
}

// ---------- Side panels (continued) ----------

const DAY = 86_400_000;

function UsageCard({
  agent: a,
  runs,
  now,
}: {
  agent: AgentDetail;
  runs: ToolRunView[] | undefined;
  now: number;
}) {
  const list = runs ?? [];
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 7 }, (_, i) => {
    const start = startOfToday.getTime() - (6 - i) * DAY;
    const count = list.filter((r) => {
      const t = new Date(r.occurred_at).getTime();
      return t >= start && t < start + DAY;
    }).length;
    return { start, count };
  });
  const max = Math.max(1, ...days.map((d) => d.count));
  const sessions = new Set(list.map((r) => r.session_id)).size;
  const writes = list.filter((r) => r.tool_class === "external_write");
  const approvedWrites = writes.filter((r) => r.approval === "human" || r.covered_by_exception);
  const share = writes.length ? Math.round((approvedWrites.length / writes.length) * 100) : null;

  return (
    <Card title="Usage" description="From the last 50 tool runs">
      <div
        className="flex h-16 items-end gap-1.5"
        role="img"
        aria-label="Tool runs per day, last 7 days"
      >
        {days.map((d) => (
          <div key={d.start} className="flex flex-1 flex-col items-center gap-1">
            <div className="flex h-12 w-full items-end">
              <div
                className={cx("w-full rounded-[3px]", d.count ? "bg-primary" : "bg-border")}
                style={{ height: d.count ? `${Math.max(8, (d.count / max) * 100)}%` : "2px" }}
                title={`${d.count} tool runs`}
              />
            </div>
            <span className="font-mono text-[10px] text-muted-foreground">
              {new Date(d.start).toLocaleDateString("en-GB", { weekday: "narrow" })}
            </span>
          </div>
        ))}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Sessions</dt>
          <dd className="font-semibold text-foreground tabular-nums">{sessions}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Connectors used</dt>
          <dd className="font-semibold text-foreground tabular-nums">
            {a.connectors_used} of {a.connectors_configured}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="text-xs text-muted-foreground">
            External writes approved by a human or exception
          </dt>
          <dd
            className={cx(
              "font-semibold tabular-nums",
              share === null
                ? "text-muted-foreground"
                : share < 100
                  ? "text-destructive-ink"
                  : "text-success-ink",
            )}
          >
            {share === null
              ? "No external writes"
              : `${share}% (${approvedWrites.length} of ${writes.length})`}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

/** Each connector's state follows ACC-3's verdict, so the card and the policy always agree. */
function ConnectorsCard({ agent: a }: { agent: AgentDetail }) {
  const unused = a.connectors_unused;
  return (
    <Card
      title="Connectors"
      description={
        unused === null
          ? "Unused connectors are judged after a finished session"
          : unused.length > 0
            ? `${unused.length} of ${a.connectors_configured} unused`
            : "All used"
      }
    >
      {a.connectors.length === 0 ? (
        <p className="text-sm text-muted-foreground">No connectors registered.</p>
      ) : (
        <ul className="space-y-3">
          {a.connectors.map((c) => (
            <li key={c.server}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm text-foreground">{c.server}</span>
                {unused?.includes(c.server) ? (
                  <span className="st bad">Unused</span>
                ) : c.used ? (
                  <PolicyStatusBadge status="pass" label="Used" />
                ) : (
                  <PolicyStatusBadge status="no_data" label="Not checked yet" />
                )}
              </div>
              {c.tools.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {c.tools.map((t) => (
                    <span
                      key={t}
                      className="rounded-full bg-muted px-2 py-px font-mono text-[11px] text-muted-foreground ring-1 ring-border ring-inset"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AllowedToolsCard({ agent: a }: { agent: AgentDetail }) {
  return (
    <Card title="Pre-allowed tools" description="Tools the agent may use without asking">
      {a.allowed_tools.length === 0 ? (
        <p className="text-sm text-muted-foreground">None: it asks before every tool call.</p>
      ) : (
        <ul className="space-y-1">
          {a.allowed_tools.map((t) => (
            <li key={t} className="font-mono text-[12.5px] break-all text-foreground">
              {t}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ScheduledTasksCard({ agent: a }: { agent: AgentDetail }) {
  return (
    <Card title="Scheduled tasks">
      {a.scheduled_tasks.length === 0 ? (
        <p className="text-sm text-muted-foreground">None registered.</p>
      ) : (
        <ul className="space-y-1.5">
          {a.scheduled_tasks.map((t) => (
            <li key={t.name} className="flex items-center justify-between gap-3 text-sm">
              <span className="font-mono text-[12.5px] text-foreground">{t.name}</span>
              <span className="text-xs text-muted-foreground">{t.schedule}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AgentSkeleton() {
  return (
    <div className="view" aria-busy="true" aria-label="Loading agent">
      <div>
        <Skeleton className="h-3 w-40" />
        <Skeleton className="mt-4 h-12 w-80" />
        <Skeleton className="mt-4 h-5 w-full max-w-xl" />
      </div>
      <Skeleton className="h-24 w-full" />
      <div className="cols3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-40 w-full" />
        ))}
      </div>
    </div>
  );
}
