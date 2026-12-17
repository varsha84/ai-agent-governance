"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { AgentListItem, AgentListResponse, AgentStatus } from "@trappetarn/controls";
import { listAgents } from "@/lib/api-client";
import {
  AGENT_STATUS_LABEL,
  IDLE_DAYS,
  PLATFORM_LABEL,
  daysSince,
  fullDate,
  relativeTime,
} from "./format";
import { ErrorState, NoAgentsState } from "./states";
import { AgentStatusBadge, LiveIndicator, RiskBadge, Skeleton, cx } from "./ui";
import { PageHead } from "./page-head";
import { usePolling } from "./use-polling";

/**
 * The table's column filters, each picked from the column label's menu. Empty strings mean "any".
 */
interface Filters {
  /** An owner name, or NO_OWNER. */
  owner: string;
  /** A team name. A team is the department (ADR 0033). */
  team: string;
  status: AgentStatus | "";
  risk: "high" | "low" | "";
  lastUsed: LastUsed | "";
}

type LastUsed = "week" | "month" | "idle" | "never";

const NO_OWNER = "No owner";

const NO_FILTERS: Filters = {
  owner: "",
  team: "",
  status: "",
  risk: "",
  lastUsed: "",
};

const LAST_USED_LABEL: Record<LastUsed, string> = {
  week: "Last 7 days",
  month: "Last 30 days",
  idle: `Idle ${IDLE_DAYS}+ days`,
  never: "Never",
};

function lastUsedMatches(a: AgentListItem, v: LastUsed, now: number) {
  const days = daysSince(a.last_seen_at, now);
  if (v === "never") return days === null;
  if (days === null) return false;
  if (v === "week") return days < 7;
  if (v === "month") return days < 30;
  return days >= IDLE_DAYS;
}

function matchesFilters(a: AgentListItem, f: Filters, now: number) {
  return (
    (!f.owner || (a.owner_name ?? NO_OWNER) === f.owner) &&
    (!f.team || a.team_label === f.team) &&
    (!f.status || a.status === f.status) &&
    (!f.risk || a.risk_tier === f.risk) &&
    (!f.lastUsed || lastUsedMatches(a, f.lastUsed, now))
  );
}

function sortAgents(agents: AgentListItem[]) {
  return [...agents].sort(
    (a, b) =>
      (a.risk_tier === b.risk_tier ? 0 : a.risk_tier === "high" ? -1 : 1) ||
      b.failing_controls.length - a.failing_controls.length ||
      a.name.localeCompare(b.name),
  );
}

/** The search box beside the table: match it on name, owner, team, purpose and platform. */
function matchesQuery(a: AgentListItem, q: string) {
  if (!q) return true;
  const needle = q.toLowerCase();
  return [
    a.name,
    a.owner_name ?? "",
    a.team_label,
    a.purpose ?? "",
    PLATFORM_LABEL[a.platform],
  ].some((f) => f.toLowerCase().includes(needle));
}

const PAGE_SIZE = 100;

export function InventoryView() {
  const [query, setQuery] = useState("");
  const q = query.trim();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // A large company has well over a thousand agents: show them a page at a time, riskiest first.
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { data, error, fetchedAt, loading, refresh } = usePolling<AgentListResponse>(
    "agents",
    (signal) => listAgents(true, signal),
  );

  const agents = data ? sortAgents(data.agents) : [];
  const visible = agents.filter((a) => matchesFilters(a, filters, fetchedAt) && matchesQuery(a, q));
  const filtered = Boolean(q) || Object.values(filters).some(Boolean);

  return (
    <div className="view">
      <PageHead
        title="Agent portfolio"
        info="Every agent in your company, who owns it, what it can reach and whether it passes your policies."
        live={data && <LiveIndicator stale={Boolean(error)} />}
      />

      {loading ? (
        <InventorySkeleton />
      ) : !data ? (
        <ErrorState error={error} onRetry={refresh} />
      ) : data.agents.length === 0 ? (
        <NoAgentsState />
      ) : (
        <>
          <section className="block">
            <div className="bh">
              <h2>Agents</h2>
              <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-5 gap-y-2 max-md:contents">
                <form
                  className="find !ml-0 max-md:order-last max-md:!w-full"
                  role="search"
                  onSubmit={(e) => e.preventDefault()}
                >
                  <svg
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    aria-hidden
                  >
                    <circle cx="7" cy="7" r="4.5" />
                    <path d="m10.5 10.5 3 3" />
                  </svg>
                  <label htmlFor="find-agents" className="sr-only">
                    Search agents
                  </label>
                  <input
                    id="find-agents"
                    type="search"
                    placeholder="Search agents, owners, teams"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </form>
                <span className="bh-note whitespace-nowrap">
                  {visible.length === agents.length
                    ? "riskiest first"
                    : `${visible.length} of ${agents.length} shown`}
                  {filtered && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilters(NO_FILTERS);
                        setQuery("");
                      }}
                      className="textlink ml-3"
                    >
                      Clear filters
                    </button>
                  )}
                </span>
              </div>
            </div>
            <AgentTable
              agents={visible.slice(0, limit)}
              all={agents}
              now={fetchedAt}
              filters={filters}
              onFilters={setFilters}
            />
            <MobileFilters all={agents} filters={filters} onFilters={setFilters} now={fetchedAt} />
            <AgentCards agents={visible.slice(0, limit)} now={fetchedAt} />
            {visible.length > limit && (
              <button
                type="button"
                onClick={() => setLimit((n) => n + PAGE_SIZE)}
                className="w-full border-b border-line py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Show {Math.min(PAGE_SIZE, visible.length - limit)} more of {visible.length - limit}
              </button>
            )}
          </section>

          {data.retired.length > 0 && <RetiredList retired={data.retired} />}
        </>
      )}
    </div>
  );
}

/** ADR 0021: retired agents are kept out of every count, but stay findable for their evidence. */
function RetiredList({ retired }: { retired: AgentListResponse["retired"] }) {
  return (
    <section className="block">
      <div className="bh">
        <h2>Retired</h2>
      </div>
      <div className="overflow-x-auto">
        <table className="htable min-w-[480px]">
          <thead>
            <tr>
              <th>Agent</th>
              <th>Owner</th>
              <th className="r">Retired</th>
            </tr>
          </thead>
          <tbody>
            {retired.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/agents/${r.id}`} className="font-semibold hover:text-primary">
                    {r.name}
                  </Link>
                </td>
                <td>{r.owner_name ?? <span className="text-muted-foreground">No owner</span>}</td>
                <td className="r font-mono text-[12px] text-muted-foreground">
                  {fullDate(r.decommissioned_at)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------- Table (md and up) ----------

function LastSeen({ at, now }: { at: string | null; now: number }) {
  const days = daysSince(at, now);
  const idle = days !== null && days >= IDLE_DAYS;
  return (
    <div className="font-mono text-[12px] whitespace-nowrap text-muted-foreground">
      {relativeTime(at, now)}
      {idle && <span className="ml-1.5 font-sans font-semibold text-destructive-ink">Idle</span>}
    </div>
  );
}

type SetFilters = (f: Filters) => void;

interface FilterOption {
  value: string;
  label: string;
  count: number;
}

interface FilterMenu {
  options: FilterOption[];
  value: string;
  onPick: (v: string) => void;
}

/** Lists longer than this get a search box at the top of the menu. */
const SEARCH_FROM = 8;
const MENU_WIDTH = 272;

/**
 * A column label you click to open a menu and pick a filter. The menu is fixed-positioned, so the
 * table's horizontal scroll box doesn't clip it.
 */
function ColumnFilter({
  label,
  menu,
  align = "left",
  chip = false,
}: {
  label: string;
  menu: FilterMenu;
  align?: "left" | "right";
  /** Bordered button, for the phone filter row where there is no table header. */
  chip?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [pos, setPos] = useState<{
    left: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const active = menu.options.find((o) => o.value === menu.value)?.label ?? null;

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = buttonRef.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(MENU_WIDTH, window.innerWidth - 16);
      const wanted = align === "right" ? r.right - width : r.left;
      const left = Math.max(8, Math.min(wanted, window.innerWidth - width - 8));
      // Open downwards unless there is clearly more room above (a filter near the bottom of a phone).
      const below = window.innerHeight - r.bottom - 14;
      const above = r.top - 14;
      setPos(
        below >= 240 || below >= above
          ? { left, top: r.bottom + 6, maxHeight: below }
          : { left, bottom: window.innerHeight - r.top + 6, maxHeight: above },
      );
    };
    place();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, align]);

  // Focus the search box (or the first option) once the menu is placed.
  useEffect(() => {
    if (open && pos) panelRef.current?.querySelector<HTMLElement>("input, button")?.focus();
  }, [open, pos]);

  const close = () => {
    setOpen(false);
    setSearch("");
    buttonRef.current?.focus();
  };

  const needle = search.trim().toLowerCase();
  const shown = menu.options.filter((o) => !needle || o.label.toLowerCase().includes(needle));

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        className={cx(
          "inline-flex max-w-full items-center gap-1 rounded text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          chip && "border border-line px-2.5 py-1.5 text-[12.5px]",
          active || open ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          active && chip && "border-primary",
        )}
      >
        <span className={cx("whitespace-nowrap", active && "font-semibold")}>{label}</span>
        {active && <span className="min-w-0 truncate font-normal text-primary">: {active}</span>}
        <svg
          aria-hidden
          viewBox="0 0 12 12"
          className={cx("h-3 w-3 shrink-0 transition-transform", open && "rotate-180")}
        >
          <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
      {open && pos && (
        <div
          ref={panelRef}
          id={menuId}
          role="dialog"
          aria-label={`Filter by ${label.toLowerCase()}`}
          style={{
            top: pos.top,
            bottom: pos.bottom,
            left: pos.left,
            maxHeight: pos.maxHeight,
            width: Math.min(MENU_WIDTH, window.innerWidth - 16),
          }}
          className="fixed z-50 flex flex-col rounded-md border border-line bg-background p-1.5 text-left text-[13px] font-normal text-foreground shadow-lg"
        >
          {menu.options.length > SEARCH_FROM && (
            <input
              type="search"
              aria-label={`Search ${label.toLowerCase()}`}
              placeholder="Search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="mb-1 w-full shrink-0 rounded border border-input bg-background px-2 py-1.5 text-[13px] placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
            />
          )}
          <ul className="max-h-72 min-h-0 overflow-y-auto">
            {!needle && (
              <MenuItem
                label="All"
                selected={menu.value === ""}
                onPick={() => {
                  menu.onPick("");
                  close();
                }}
              />
            )}
            {shown.map((o) => (
              <MenuItem
                key={o.value}
                label={o.label}
                count={o.count}
                selected={menu.value === o.value}
                onPick={() => {
                  menu.onPick(o.value);
                  close();
                }}
              />
            ))}
            {shown.length === 0 && (
              <li className="px-2 py-1.5 text-muted-foreground">No matches</li>
            )}
          </ul>
        </div>
      )}
    </>
  );
}

function MenuItem({
  label,
  count,
  selected,
  onPick,
}: {
  label: string;
  count?: number;
  selected: boolean;
  onPick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onPick}
        className={cx(
          "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
          selected && "font-semibold",
        )}
      >
        <span className="w-3 shrink-0 text-primary" aria-hidden>
          {selected ? "✓" : ""}
        </span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count !== undefined && (
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{count}</span>
        )}
      </button>
    </li>
  );
}

/** Values that occur, with how many agents have each, sorted by label. */
function countOptions(values: (string | null)[], labelOf: (v: string) => string = (v) => v) {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts]
    .map(([value, count]) => ({ value, label: labelOf(value), count }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The menus for every column, built from the agents on the page. */
function useFilterMenus(
  all: AgentListItem[],
  filters: Filters,
  onFilters: SetFilters,
  now: number,
) {
  const set =
    <K extends keyof Filters>(key: K) =>
    (v: string) =>
      onFilters({ ...filters, [key]: v as Filters[K] });

  const owners = countOptions(all.map((a) => a.owner_name ?? NO_OWNER));
  const noOwner = owners.findIndex((o) => o.value === NO_OWNER);
  if (noOwner > 0) owners.unshift(...owners.splice(noOwner, 1));

  const statusOrder = Object.keys(AGENT_STATUS_LABEL);
  const lastUsed = (Object.keys(LAST_USED_LABEL) as LastUsed[]).map((v) => ({
    value: v,
    label: LAST_USED_LABEL[v],
    count: all.filter((a) => lastUsedMatches(a, v, now)).length,
  }));

  return {
    owner: { options: owners, value: filters.owner, onPick: set("owner") },
    team: {
      options: countOptions(all.map((a) => a.team_label)),
      value: filters.team,
      onPick: set("team"),
    },
    status: {
      options: countOptions(
        all.map((a) => a.status),
        (s) => AGENT_STATUS_LABEL[s as AgentStatus],
      ).sort((a, b) => statusOrder.indexOf(a.value) - statusOrder.indexOf(b.value)),
      value: filters.status,
      onPick: set("status"),
    },
    risk: {
      options: countOptions(
        all.map((a) => a.risk_tier),
        (r) => (r === "high" ? "Can write" : "Read only"),
      ),
      value: filters.risk,
      onPick: set("risk"),
    },
    lastUsed: {
      options: lastUsed.filter((o) => o.count > 0),
      value: filters.lastUsed,
      onPick: set("lastUsed"),
    },
  } satisfies Record<keyof Filters, FilterMenu>;
}

function AgentTable({
  agents,
  all,
  now,
  filters,
  onFilters,
}: {
  agents: AgentListItem[];
  all: AgentListItem[];
  now: number;
  filters: Filters;
  onFilters: SetFilters;
}) {
  const router = useRouter();
  const menus = useFilterMenus(all, filters, onFilters, now);
  return (
    <div className="hidden overflow-x-auto md:block">
      <table className="htable min-w-[820px]">
        <thead>
          <tr>
            <th className="w-[24%]">Agent name</th>
            <th className="w-[18%]">
              <ColumnFilter label="Owner" menu={menus.owner} />
            </th>
            <th className="w-[20%]">
              <ColumnFilter label="Team" menu={menus.team} />
            </th>
            <th className="w-[13%]">
              <ColumnFilter label="Status" menu={menus.status} />
            </th>
            <th className="w-[10%]">
              <ColumnFilter label="Risk" menu={menus.risk} />
            </th>
            <th className="r w-[11%]">
              <ColumnFilter label="Last used" menu={menus.lastUsed} align="right" />
            </th>
          </tr>
        </thead>
        <tbody>
          {agents.map((a) => (
            <tr
              key={a.id}
              onClick={() => router.push(`/agents/${a.id}`)}
              className="cursor-pointer transition-colors hover:bg-tint"
            >
              <td>
                <Link
                  href={`/agents/${a.id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="font-semibold text-foreground hover:text-primary hover:underline"
                >
                  {a.name}
                </Link>
              </td>
              <td className="whitespace-nowrap">
                {a.owner_name ?? <span className="st bad">No owner</span>}
              </td>
              <td>
                <span className="whitespace-nowrap">{a.team_label}</span>
              </td>
              <td>
                <AgentStatusBadge status={a.status} />
              </td>
              <td>
                <RiskBadge tier={a.risk_tier} />
              </td>
              <td className="r">
                <LastSeen at={a.last_seen_at} now={now} />
              </td>
            </tr>
          ))}
          {agents.length === 0 && (
            <tr>
              <td colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                No agents match.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Phones have no table header, so the same column menus sit above the cards as buttons. */
function MobileFilters({
  all,
  filters,
  onFilters,
  now,
}: {
  all: AgentListItem[];
  filters: Filters;
  onFilters: SetFilters;
  now: number;
}) {
  const menus = useFilterMenus(all, filters, onFilters, now);
  return (
    <div className="flex flex-wrap gap-2 md:hidden">
      <ColumnFilter chip label="Status" menu={menus.status} />
      <ColumnFilter chip label="Risk" menu={menus.risk} />
      <ColumnFilter chip label="Last used" menu={menus.lastUsed} />
      <ColumnFilter chip label="Owner" menu={menus.owner} />
      <ColumnFilter chip label="Team" menu={menus.team} />
    </div>
  );
}

// ---------- Cards (phones) ----------

function AgentCards({ agents, now }: { agents: AgentListItem[]; now: number }) {
  return (
    <ul className="border-b border-line md:hidden">
      {agents.map((a) => (
        <li key={a.id}>
          <Link href={`/agents/${a.id}`} className="block border-t border-line py-4 active:bg-tint">
            <div className="font-semibold text-foreground">{a.name}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {a.owner_name ?? <span className="font-semibold text-destructive-ink">No owner</span>}{" "}
              · {a.team_label}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <AgentStatusBadge status={a.status} />
              <span className="text-muted-foreground">·</span>
              <RiskBadge tier={a.risk_tier} />
              <span className="text-muted-foreground">·</span>
              <LastSeen at={a.last_seen_at} now={now} />
            </div>
          </Link>
        </li>
      ))}
      {agents.length === 0 && (
        <li className="border-t border-line py-6 text-center text-sm text-muted-foreground">
          No agents match.
        </li>
      )}
    </ul>
  );
}

function InventorySkeleton() {
  return (
    <div className="view" aria-busy="true" aria-label="Loading agents">
      <div className="space-y-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
      </div>
    </div>
  );
}
