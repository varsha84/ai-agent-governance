"use client";

import Link from "next/link";
import { useState } from "react";
import {
  SEVERITY_ORDER,
  type FindingSeverity,
  type OwnerRequestView,
  type RequestListResponse,
} from "@trappetarn/controls";
import { askOwners, listRequests } from "@/lib/api-client";
import { DAY_MS, OVERDUE_DAYS, fullDate } from "./format";
import { SignedButton } from "./governance-controls";
import { ErrorState } from "./states";
import { Card, LiveIndicator, Skeleton, cx } from "./ui";
import { PageHead } from "./page-head";
import { usePolling } from "./use-polling";

/** Criticality: the severity of the finding the request is about, as on Compliance Check. */
const CRITICALITY: Record<FindingSeverity, { label: string; st: string }> = {
  critical: { label: "Critical", st: "bad" },
  high: { label: "High", st: "bad" },
  medium: { label: "Medium", st: "wait" },
  low: { label: "Low", st: "mut" },
};

function isOverdue(r: OwnerRequestView, now: number): boolean {
  return r.status === "open" && now - Date.parse(r.requested_at) > OVERDUE_DAYS * DAY_MS;
}

/**
 * Where a request stands (ADR 0052): sent, then replied, then closed by a fix, a retirement or by hand.
 * An open request with no reply after OVERDUE_DAYS is overdue.
 */
function taskStatus(r: OwnerRequestView, now: number): { label: string; st: string } {
  if (r.status === "resolved") return { label: "Fixed, verified", st: "ok" };
  if (r.status === "retired") return { label: "Agent retired", st: "mut" };
  if (r.status === "withdrawn") return { label: "Withdrawn", st: "mut" };
  if (r.replied_at) return { label: "Owner replied", st: "" };
  if (isOverdue(r, now)) return { label: "No reply, overdue", st: "bad" };
  return { label: "Message sent", st: "wait" };
}

/** Open tasks first, then the most critical, then the one waiting longest. */
function byUrgency(a: OwnerRequestView, b: OwnerRequestView): number {
  return (
    Number(b.status === "open") - Number(a.status === "open") ||
    SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
    Date.parse(a.requested_at) - Date.parse(b.requested_at)
  );
}

/**
 * The Open employee tasks tab (F33, mockup "Campaigns"; renamed in ADR 0052): which employees were
 * asked to fix their agent, and whether they did it. Every number is counted from GET /v1/requests.
 */
export function RequestsView() {
  const [show, setShow] = useState<"open" | "all">("open");
  const { data, error, fetchedAt, loading, refresh } = usePolling<RequestListResponse>(
    "requests",
    (signal) => listRequests(true, signal),
  );

  const requests = data?.requests ?? [];
  const open = requests.filter((r) => r.status === "open");
  const shown = [...(show === "open" ? open : requests)].sort(byUrgency);
  const withOwner = data?.not_asked.filter((f) => f.agent.owner_name) ?? [];

  return (
    <div className="view secv">
      <PageHead
        title="Open employee tasks"
        info="Employees asked to fix or retire their agent. A task closes on its own once the fix passes the next check."
        live={data && <LiveIndicator stale={Boolean(error)} />}
        action={
          <>
            {data?.available && withOwner.length > 0 && (
              <SignedButton
                label={`Ask ${withOwner.length === 1 ? "the owner" : `${withOwner.length} owners`} →`}
                busyLabel="Sending…"
                className="act"
                onRun={async (name) => {
                  await askOwners({ all_not_asked: true, requested_by: name });
                  refresh();
                }}
              />
            )}
          </>
        }
      />

      {loading ? (
        <Skeleton className="h-64" />
      ) : !data ? (
        <ErrorState error={error} onRetry={refresh} />
      ) : !data.available ? (
        <Card title="Open employee tasks are not switched on yet">
          <p className="text-sm text-muted-foreground">
            The database needs migration{" "}
            <span className="font-mono">20261122120000_requests_and_decisions.sql</span>. Ask your
            admin to apply it, then reload.
          </p>
        </Card>
      ) : (
        <>
          <section className="block">
            <div className="bh">
              <h2>
                {show === "open" ? "Employees who need to fix their agent" : "Every task sent"}
              </h2>
              <span>most critical first, then longest waiting</span>
            </div>
            <div className="tabs" role="group" aria-label="Show">
              {(["open", "all"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={show === v} onClick={() => setShow(v)}>
                  {v === "open" ? `Open ${open.length}` : `All ${requests.length}`}
                </button>
              ))}
            </div>
            {shown.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">
                {show === "open"
                  ? "Nothing waiting. Every employee has acted."
                  : "No tasks sent yet."}
              </p>
            ) : (
              <div className="relative min-w-0 overflow-x-auto">
                <table className="htable" style={{ minWidth: 820 }}>
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Agent</th>
                      <th>Criticality</th>
                      <th>Status</th>
                      <th>Sent</th>
                      <th className="r">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => (
                      <TaskRow key={r.id} r={r} now={fetchedAt} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {data.not_asked.length > 0 && <NotAsked data={data} onSent={refresh} />}
        </>
      )}
    </div>
  );
}

function NotAsked({ data, onSent }: { data: RequestListResponse; onSent: () => void }) {
  return (
    <section className="block">
      <div className="bh">
        <h2>Not asked yet</h2>
      </div>
      <ul className="text-sm">
        {data.not_asked.map((f) => (
          <li
            key={f.id}
            className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line py-3 first:border-t-0"
          >
            <Link href={`/agents/${f.agent.id}`} className="font-semibold hover:underline">
              {f.agent.name}
            </Link>
            <span className="text-muted-foreground">· {f.title}</span>
            <span className="ml-auto flex items-center gap-3 text-xs">
              {f.agent.owner_name ? (
                <>
                  <span className="text-muted-foreground">{f.agent.owner_name}</span>
                  <SignedButton
                    label="Ask"
                    busyLabel="Sending…"
                    className="font-semibold text-primary hover:underline"
                    onRun={async (name) => {
                      await askOwners({ finding_id: f.id, requested_by: name });
                      onSent();
                    }}
                  />
                </>
              ) : (
                <span className="font-semibold text-destructive-ink">No owner: name one first</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TaskRow({ r, now }: { r: OwnerRequestView; now: number }) {
  const status = taskStatus(r, now);
  const crit = CRITICALITY[r.severity];
  const overdue = isOverdue(r, now) && !r.replied_at;
  return (
    <tr>
      <td className="align-top font-semibold">{r.agent.owner_name ?? "No owner"}</td>
      <td className="align-top">
        <Link href={`/agents/${r.agent.id}`} className="font-semibold hover:underline">
          {r.agent.name}
        </Link>
      </td>
      <td className="align-top">
        <span className={cx("st", crit.st)}>{crit.label}</span>
      </td>
      <td className="align-top">
        <span className={cx("st", status.st)}>{status.label}</span>
      </td>
      <td
        className={cx(
          "align-top whitespace-nowrap font-mono text-xs",
          overdue && "font-semibold text-destructive-ink",
        )}
        title={fullDate(r.requested_at)}
      >
        {sentDate(r.requested_at)}
      </td>
      <td className="r align-top">{r.status === "open" && <EscalateButton />}</td>
    </tr>
  );
}

/** "18 Nov": the day the request went out. */
function sentDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** Escalate an open task. Placeholder for the demo: escalation is not built yet, so it does nothing. */
function EscalateButton() {
  return (
    <button
      type="button"
      className="inline-flex shrink-0 items-center rounded-full border border-border bg-card px-3 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      Escalate
    </button>
  );
}
