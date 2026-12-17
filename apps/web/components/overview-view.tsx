"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import {
  AI_ACT_LEVELS,
  PERMISSION_TYPES,
  type AgentListItem,
  type AiActLevel,
  type AgentListResponse,
  type ControlId,
  type DirectoryImportView,
  type PermissionType,
  type Platform,
  type RequestListResponse,
} from "@trappetarn/controls";
import { listAgents, listRequests } from "@/lib/api-client";
import {
  DAY_MS,
  OVERDUE_DAYS,
  PLATFORM_LABEL,
  PLATFORM_ORDER,
  POLICY_TITLE,
  connectorLabel,
} from "./format";
import { AiActLevelLabel } from "./ai-act-level-label";
import { ErrorState, NoAgentsState } from "./states";
import { AgentStatusBadge, Fig, LiveIndicator, RiskBadge, Skeleton, cx } from "./ui";
import { PageHead } from "./page-head";
import { usePolling } from "./use-polling";

/**
 * The Overview tab, laid out as in the product mockups: the estate first, then where agents are
 * built, who is building them, what they can do and reach, and the agents that need you.
 * Findings by policy and framework coverage live on the Compliance Check tab.
 * Every number here is counted from GET /v1/agents; nothing is estimated.
 */
export function OverviewView() {
  const { data, error, loading, refresh } = usePolling<AgentListResponse>("agents", (signal) =>
    listAgents(true, signal),
  );

  if (loading) return <OverviewSkeleton />;
  if (!data)
    return (
      <div className="view">
        <ErrorState error={error} onRetry={refresh} />
      </div>
    );
  if (data.agents.length === 0)
    return (
      <div className="view">
        <PageHead title="Overview" info={OVERVIEW_INFO} />
        <NoAgentsState />
      </div>
    );
  return <OverviewBody data={data} stale={Boolean(error)} />;
}

const OVERVIEW_INFO =
  "A summary of every agent you have connected, what needs attention and how you stand against your frameworks.";

function needsYou(a: AgentListItem) {
  return a.failing_controls.length > 0 || a.status === "flagged";
}

function OverviewBody({ data, stale }: { data: AgentListResponse; stale: boolean }) {
  const { agents, summary } = data;
  const now = useNow();
  // Retired agents no longer run, so they are not part of the estate these figures describe.
  const live = agents.filter((a) => a.status !== "retired");
  const retired = agents.length - live.length;
  const unacceptable = live.filter((a) => a.ai_act_level === "unacceptable").length;
  const high = live.filter((a) => a.ai_act_level === "high").length;

  return (
    <div className="view">
      <PageHead title="Overview" info={OVERVIEW_INFO} live={<LiveIndicator stale={stale} />} />

      <div className="figs" style={{ ["--figs" as string]: 4 }}>
        <Fig
          value={fmt(live.length)}
          label="Agents"
          note={retired > 0 ? `Plus ${fmt(retired)} retired` : "Every agent Runa knows of"}
          href="/agents"
        />
        <Fig
          value={fmt(unacceptable)}
          label="Unacceptable risk"
          note="Must not run. Block and retire"
          noteClassName={unacceptable > 0 ? "up" : undefined}
          href="/agents"
        />
        <Fig value={fmt(high)} label="High risk" note="A person approves first" href="/agents" />
        <OpenTasksFig now={now} />
      </div>

      <PlatformBlock agents={agents} byPlatform={summary.agents_by_platform} />
      <TeamsBlock agents={agents} directories={data.directories} now={now} />
      <PermissionsBlock agents={agents} />
      <ToolsBlock agents={agents} />

      <AttentionBlock agents={agents} />
    </div>
  );
}

const fmt = (n: number) => n.toLocaleString("en-GB");

/** Fix and retire requests still waiting for the agent's owner, from Open employee tasks (GET /v1/requests). */
function OpenTasksFig({ now }: { now: number }) {
  const { data } = usePolling<RequestListResponse>("requests", (signal) =>
    listRequests(true, signal),
  );
  const open = data?.available ? data.requests.filter((r) => r.status === "open") : undefined;
  const overdue =
    open && now > 0
      ? open.filter((r) => now - Date.parse(r.requested_at) > OVERDUE_DAYS * DAY_MS).length
      : 0;
  return (
    <Fig
      value={open ? fmt(open.length) : "–"}
      label="Open employee tasks"
      note={
        !open
          ? "Open employee tasks not available"
          : overdue > 0
            ? `${fmt(overdue)} overdue (${OVERDUE_DAYS}+ days)`
            : "Waiting for agent owners"
      }
      noteClassName={overdue > 0 ? "up" : undefined}
      href="/requests"
    />
  );
}

/** "Now" for idle maths, refreshed each minute; 0 before hydration so server and client agree. */
function useNow() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function SectionLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="textlink">
      {children}
    </Link>
  );
}

const SHADES = ["var(--g1)", "var(--g2)", "var(--g3)", "var(--g4)"];

/** Agents by platform: a single band, then the list. "Live" marks platforms reporting through hooks or the API. */
function PlatformBlock({
  agents,
  byPlatform,
}: {
  agents: AgentListItem[];
  byPlatform: Partial<Record<Platform, number>>;
}) {
  const rows = PLATFORM_ORDER.map((p) => ({
    p,
    n: byPlatform[p] ?? 0,
    live: agents.some((a) => a.platform === p && (a.source === "hooks" || a.source === "api")),
  }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n);
  const liveCount = rows.filter((r) => r.live).length;
  return (
    <section className="block">
      <div className="bh">
        <h2>Where agents are built</h2>
        <span>
          {rows.length} platform{rows.length === 1 ? "" : "s"} · {liveCount} connected live
        </span>
      </div>
      <div
        className="pband"
        role="img"
        aria-label={`Agents by platform: ${rows.map((r) => `${PLATFORM_LABEL[r.p]} ${r.n}`).join(", ")}`}
      >
        {rows.map((r, i) => (
          <span key={r.p} style={{ flex: r.n, background: SHADES[i % SHADES.length] }} />
        ))}
      </div>
      <div className="plist">
        {rows.map((r, i) => (
          <div key={r.p}>
            <i style={{ background: SHADES[i % SHADES.length] }} />
            <span>
              {PLATFORM_LABEL[r.p]}
              {r.live && <span className="live-tag">Live</span>}
            </span>
            <span className="n">{fmt(r.n)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Teams shown before "Show all", so the worst few lead and the rest stay one click away. */
const COLLAPSED_TEAMS = 5;

/** Agents active within this many milliseconds count as "active this week". */
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Teams, as the mockup's business units: sorted by open risk. A team is the `team_label` set at
 * connect and is treated as the department (ADR 0033); the directory only adds "Owner left".
 */
function TeamsBlock({
  agents,
  directories,
  now,
}: {
  agents: AgentListItem[];
  directories: DirectoryImportView[];
  /** "Active this week" counts back from here; 0 until the clock is read on the client. */
  now: number;
}) {
  const [showAll, setShowAll] = useState(false);
  const hasDirectory = directories.length > 0;
  const teams = [...new Set(agents.map((a) => a.team_label))].map((team) => {
    const list = agents.filter((a) => a.team_label === team);
    const counts = new Map<ControlId, number>();
    for (const a of list)
      for (const c of a.failing_controls) counts.set(c, (counts.get(c) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return {
      team,
      total: list.length,
      noOwner: list.filter((a) => !a.owner_name).length,
      ownerLeft: list.filter((a) => a.owner_directory?.employment_status === "left").length,
      needing: list.filter(needsYou).length,
      active: list.filter((a) => a.last_seen_at && now - Date.parse(a.last_seen_at) <= WEEK_MS)
        .length,
      top,
    };
  });
  teams.sort((a, b) => b.needing - a.needing || b.total - a.total);
  return (
    <section className="block">
      <div className="bh">
        <h2>Who is building</h2>
        <span>sorted by open findings</span>
      </div>
      <div className="overflow-x-auto">
        <table className="htable min-w-[640px]">
          <thead>
            <tr>
              <th>Team</th>
              <th className="r">Agents</th>
              <th className="r">No owner</th>
              <th className="r">Owner left</th>
              <th className="r">Need you</th>
              <th className="r">Active this week</th>
              <th>Most common finding</th>
            </tr>
          </thead>
          <tbody>
            {(showAll ? teams : teams.slice(0, COLLAPSED_TEAMS)).map((t) => (
              <tr key={t.team}>
                <td>
                  <b className="font-semibold">{t.team}</b>
                </td>
                <td className="r">{t.total}</td>
                <td className={cx("r", t.noOwner > 0 && "text-destructive-ink")}>{t.noOwner}</td>
                <td
                  className={cx("r", t.ownerLeft > 0 && "text-destructive-ink")}
                  title={hasDirectory ? undefined : "Load your employee directory to see leavers"}
                >
                  {hasDirectory ? t.ownerLeft : "—"}
                </td>
                <td className={cx("r", t.needing > 0 && "font-semibold text-destructive-ink")}>
                  {t.needing}
                </td>
                <td className="r">{now > 0 ? t.active : "—"}</td>
                <td className={t.top ? undefined : "text-muted-foreground"}>
                  {t.top ? POLICY_TITLE[t.top] : "None"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1">
        {teams.length > COLLAPSED_TEAMS && (
          <button
            type="button"
            aria-expanded={showAll}
            onClick={() => setShowAll((v) => !v)}
            className="textlink text-left"
          >
            {showAll ? "Show fewer" : `Show all ${teams.length} teams`}
          </button>
        )}
        {!hasDirectory && <SectionLink href="/connect#directory">Load directory</SectionLink>}
      </div>
    </section>
  );
}

const PERMISSION_LABEL: Record<PermissionType, { name: string; hint: string }> = {
  read: { name: "Read", hint: "Looks things up: get, list, search, query" },
  write: { name: "Write", hint: "Creates or changes records: create, update, upload" },
  send: { name: "Send", hint: "Reaches people: send, post, reply, share" },
  approve: { name: "Approve or pay", hint: "Signs off or moves money: approve, sign, pay" },
  delete: { name: "Delete or disable", hint: "Removes or switches off: delete, remove, disable" },
  full: { name: "Full access", hint: "Every tool a connector offers (*)" },
};

interface RiskRow {
  key: string;
  label: ReactNode;
  title?: string;
  agents: AgentListItem[];
}

/**
 * One row per permission or tool: how many agents have it, then the same agents split by EU AI Act
 * level (ADR 0029: the confirmed level, or Runa's suggestion). Zero is faint; agents at the two top
 * levels are red, since those are the ones that need a person to look.
 */
function RiskSplitTable({ first, rows }: { first: string; rows: RiskRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="htable min-w-[640px]">
        <thead>
          <tr>
            <th>{first}</th>
            <th className="r">Agents</th>
            {AI_ACT_LEVELS.map((l) => (
              <th key={l} className="r">
                <AiActLevelLabel level={l} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const by = countByLevel(r.agents);
            return (
              <tr key={r.key}>
                <td title={r.title}>
                  <b className="font-semibold">{r.label}</b>
                </td>
                <td className={cx("r", r.agents.length === 0 && "text-faint")}>
                  {fmt(r.agents.length)}
                </td>
                {AI_ACT_LEVELS.map((l) => (
                  <td
                    key={l}
                    className={cx(
                      "r",
                      by[l] === 0
                        ? "text-faint"
                        : (l === "unacceptable" || l === "high") && "text-destructive-ink",
                    )}
                  >
                    {fmt(by[l])}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function countByLevel(agents: AgentListItem[]): Record<AiActLevel, number> {
  const by: Record<AiActLevel, number> = { unacceptable: 0, high: 0, limited: 0, minimal: 0 };
  for (const a of agents) by[a.ai_act_level] += 1;
  return by;
}

/** What agents can do through their connectors, from each tool's verb (permissionOf in @trappetarn/controls). */
function PermissionsBlock({ agents }: { agents: AgentListItem[] }) {
  const rows = PERMISSION_TYPES.map((p) => ({
    key: p,
    label: PERMISSION_LABEL[p].name,
    title: PERMISSION_LABEL[p].hint,
    agents: agents.filter((a) => a.permission_types.includes(p)),
  }))
    // "Full access" is rare; show it only when some agent has it.
    .filter((r) => r.key !== "full" || r.agents.length > 0);
  const none = agents.filter((a) => a.permission_types.length === 0).length;
  return (
    <section className="block">
      <div className="bh">
        <h2>What permissions do agents have</h2>
        <span>agents per permission, by risk level</span>
      </div>
      <RiskSplitTable first="Permission" rows={rows} />
      <p className="mt-3 text-xs text-muted-foreground">
        Read from the tools on each agent&apos;s connectors. An agent counts once per permission it
        has.{none > 0 && ` ${fmt(none)} agent${none === 1 ? " has" : "s have"} no connectors.`}
      </p>
    </section>
  );
}

/** Tools shown before "See all tools". */
const COLLAPSED_TOOLS = 5;

/** The connectors agents reach most, by how many agents have each one configured. */
function ToolsBlock({ agents }: { agents: AgentListItem[] }) {
  const [showAll, setShowAll] = useState(false);
  // Grouped by display name, so two servers people know as one tool ("drive", "gdrive") share a row.
  const byTool = new Map<string, AgentListItem[]>();
  for (const a of agents) {
    for (const name of new Set(a.connector_names.map(connectorLabel))) {
      const list = byTool.get(name) ?? [];
      list.push(a);
      byTool.set(name, list);
    }
  }
  const rows: RiskRow[] = [...byTool.entries()]
    .map(([name, list]) => ({ key: name, label: name, agents: list }))
    .sort(
      (a, b) => b.agents.length - a.agents.length || String(a.label).localeCompare(String(b.label)),
    );
  return (
    <section className="block">
      <div className="bh">
        <h2>What tools do your agents have access to</h2>
        <span>
          {rows.length > 0
            ? `${fmt(rows.length)} tool${rows.length === 1 ? "" : "s"} · most used first`
            : "no tools connected"}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No agent has a connector configured yet.</p>
      ) : (
        <RiskSplitTable first="Tool" rows={showAll ? rows : rows.slice(0, COLLAPSED_TOOLS)} />
      )}
      {rows.length > COLLAPSED_TOOLS && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
          className="textlink mt-3 text-left"
        >
          {showAll ? "Show top 5" : `See all ${fmt(rows.length)} tools`}
        </button>
      )}
    </section>
  );
}

const RISK_ORDER = { high: 0, low: 1 } as const;

function AttentionBlock({ agents }: { agents: AgentListItem[] }) {
  const needs = agents
    .filter(needsYou)
    .sort(
      (a, b) =>
        RISK_ORDER[a.risk_tier] - RISK_ORDER[b.risk_tier] ||
        b.failing_controls.length - a.failing_controls.length,
    );
  const shown = needs.slice(0, 8);
  return (
    <section className="block">
      <div className="bh">
        <h2>Agents needing attention</h2>
        <SectionLink href="/agents">
          {needs.length > 0
            ? `${needs.length} with open findings, those that can write first`
            : "All agents"}
        </SectionLink>
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">Every agent passes its policies.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="htable min-w-[640px]">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Owner</th>
                <th>Team</th>
                <th>Failing</th>
                <th>Risk</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => (
                <tr key={a.id}>
                  <td>
                    <Link href={`/agents/${a.id}`} className="font-semibold hover:text-primary">
                      {a.name}
                    </Link>
                    {(a.source === "hooks" || a.source === "api") && (
                      <span className="live-tag">Live</span>
                    )}
                  </td>
                  <td className={a.owner_name ? undefined : "text-destructive-ink"}>
                    {a.owner_name ?? "No owner"}
                  </td>
                  <td>{a.team_label}</td>
                  <td className="text-muted-foreground">
                    {a.failing_controls.map((c) => POLICY_TITLE[c]).join(", ") || "Flagged"}
                  </td>
                  <td>
                    <RiskBadge tier={a.risk_tier} />
                  </td>
                  <td>
                    <AgentStatusBadge status={a.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function OverviewSkeleton() {
  return (
    <div className="view" aria-busy>
      <div>
        <Skeleton className="h-3 w-48" />
        <Skeleton className="mt-4 h-24 w-96 max-w-full" />
      </div>
      <div className="figs">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <Skeleton className="h-11" />
      <Skeleton className="h-56" />
    </div>
  );
}
