/**
 * The Lifecycle tab's three breakdowns (ADR 0025): how often each agent runs, when it last ran, and
 * what to do about it. Pure, so the tab and its tests agree on every bucket.
 */
import type { AgentListItem } from "@trappetarn/controls";

const DAY_MS = 86_400_000;

/** No session for this many days makes an agent a decommission candidate (same as the Idle finding). */
export const DECOMMISSION_AFTER_DAYS = 30;

export type Bucket<K extends string> = {
  key: K;
  label: string;
  /** A short qualifier shown next to the label, e.g. the range. */
  hint?: string;
  color: string;
};

// ---------- How often it runs (sessions in the last 30 days) ----------

export type Frequency = "daily" | "weekly" | "rarely" | "none";

export const FREQUENCY: Bucket<Frequency>[] = [
  { key: "daily", label: "Daily", hint: "20+ runs", color: "var(--g1)" },
  { key: "weekly", label: "Weekly", hint: "4–19 runs", color: "var(--g2)" },
  { key: "rarely", label: "Rarely", hint: "1–3 runs", color: "var(--g4)" },
  { key: "none", label: "Not at all", hint: "0 runs", color: "var(--warn)" },
];

export function frequencyOf(a: Pick<AgentListItem, "sessions_30d">): Frequency {
  const n = a.sessions_30d;
  if (n >= 20) return "daily";
  if (n >= 4) return "weekly";
  if (n >= 1) return "rarely";
  return "none";
}

// ---------- When it last ran ----------

export type Recency = "today" | "week" | "month" | "quarter" | "older" | "never";

export const RECENCY: Bucket<Recency>[] = [
  { key: "today", label: "Today", hint: "last 24 hours", color: "var(--g1)" },
  { key: "week", label: "This week", hint: "1–7 days", color: "var(--g2)" },
  { key: "month", label: "This month", hint: "7–30 days", color: "var(--g4)" },
  { key: "quarter", label: "30–90 days ago", color: "var(--warn)" },
  { key: "older", label: "Over 90 days ago", color: "var(--risk)" },
  { key: "never", label: "Never", color: "var(--faint)" },
];

export function daysSinceRun(a: Pick<AgentListItem, "last_seen_at">, now: number): number | null {
  if (!a.last_seen_at) return null;
  const t = Date.parse(a.last_seen_at);
  return Number.isNaN(t) ? null : Math.max(0, (now - t) / DAY_MS);
}

export function recencyOf(a: Pick<AgentListItem, "last_seen_at">, now: number): Recency {
  const d = daysSinceRun(a, now);
  if (d === null) return "never";
  if (d < 1) return "today";
  if (d < 7) return "week";
  if (d < DECOMMISSION_AFTER_DAYS) return "month";
  if (d < 90) return "quarter";
  return "older";
}

// ---------- What to do ----------

export type Verdict = "decommission" | "reassign" | "fix" | "new" | "fine";

/** Worst first: the order the table sorts by and the breakdown lists. */
export const VERDICT: Bucket<Verdict>[] = [
  { key: "decommission", label: "Decommission", color: "var(--risk)" },
  { key: "reassign", label: "Reassign owner", color: "var(--warn)" },
  { key: "fix", label: "Fix issues", color: "var(--warning)" },
  { key: "new", label: "Too new to tell", color: "var(--faint)" },
  { key: "fine", label: "Fine", color: "var(--success)" },
];

export type VerdictResult = { verdict: Verdict; reason: string };

/**
 * One verdict per agent, the first that applies: not run in 30+ days → decommission; no owner, or the
 * owner has left → reassign; a failing policy or flagged → fix; no run yet or waiting for data → too
 * new to tell; else fine.
 */
export function verdictOf(
  a: Pick<
    AgentListItem,
    | "last_seen_at"
    | "owner_name"
    | "owner_directory"
    | "status"
    | "failing_controls"
    | "connectors_configured"
  >,
  now: number,
): VerdictResult {
  const d = daysSinceRun(a, now);
  if (d !== null && d >= DECOMMISSION_AFTER_DAYS) {
    const access =
      a.connectors_configured > 0
        ? `, still holds ${a.connectors_configured} connector${a.connectors_configured === 1 ? "" : "s"}`
        : "";
    return { verdict: "decommission", reason: `No run in ${Math.floor(d)} days${access}` };
  }
  if (!a.owner_name) return { verdict: "reassign", reason: "No accountable owner" };
  if (a.owner_directory?.employment_status === "left")
    return { verdict: "reassign", reason: "Owner has left the company" };
  if (a.status === "flagged") return { verdict: "fix", reason: "Flagged by the governance team" };
  if (a.failing_controls.length > 0) {
    const n = a.failing_controls.length;
    return { verdict: "fix", reason: `${n} polic${n === 1 ? "y" : "ies"} failing` };
  }
  if (d === null) return { verdict: "new", reason: "Has not run yet" };
  if (a.status === "waiting_for_data")
    return { verdict: "new", reason: "Waiting for a run to check" };
  return { verdict: "fine", reason: "Runs, has an owner, every policy passes" };
}

/** Counts per bucket, in the bucket order. */
export function countBy<K extends string>(
  buckets: Bucket<K>[],
  agents: AgentListItem[],
  keyOf: (a: AgentListItem) => K,
): (Bucket<K> & { n: number })[] {
  const counts = new Map<K, number>();
  for (const a of agents) counts.set(keyOf(a), (counts.get(keyOf(a)) ?? 0) + 1);
  return buckets.map((b) => ({ ...b, n: counts.get(b.key) ?? 0 }));
}
