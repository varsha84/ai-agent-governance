import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import type { FindingSeverity } from "@trappetarn/controls";
import { AiActLevelLabel } from "@/components/ai-act-level-label";
import { Wordmark } from "@/components/app-sidebar";
import { frameworkLabel } from "@/components/format";
import { PrintButton } from "@/components/print-button";
import { BUTTON_SECONDARY, ChevronLeftIcon, cx } from "@/components/ui";
import { DECOMMISSION_AFTER_DAYS } from "@/lib/lifecycle";
import { RECENT_DAYS, buildManagementReport, type ManagementReport } from "@/lib/management-report";

export const metadata: Metadata = { title: "Management report · Runa" };

const dateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Copenhagen",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});

/** GET /report/management, ?include_fixtures=0 (no sample data). One page for leadership. */
export default function ManagementReportPage(props: PageProps<"/report/management">) {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Building the report…</p>}>
      <Loader searchParams={props.searchParams} />
    </Suspense>
  );
}

async function Loader({
  searchParams,
}: {
  searchParams: PageProps<"/report/management">["searchParams"];
}) {
  await connection();
  const params = await searchParams;
  const report = await buildManagementReport(
    params.include_fixtures !== "0" && params.include_fixtures !== "false",
  );
  return <ManagementView report={report} />;
}

const pct = (n: number, of: number) => (of === 0 ? "—" : `${Math.round((n / of) * 100)}%`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const SEVERITY_LABEL: Record<FindingSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};
const SEVERITY_TONE: Record<FindingSeverity, string> = {
  critical: "text-destructive-ink font-semibold",
  high: "text-destructive-ink",
  medium: "text-warning-ink",
  low: "text-muted-foreground",
};

const TH =
  "py-2 pr-3 text-left font-mono text-[11px] font-normal tracking-wider text-muted-foreground uppercase";
const TD = "py-2 pr-3 align-top";
const TABLE_SCROLL = "overflow-x-auto print:overflow-visible";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10 break-inside-avoid">
      <h2 className="mb-3 border-b border-border pb-2 text-lg font-bold">{title}</h2>
      {children}
    </section>
  );
}

function Kpi({
  label,
  value,
  note,
  bad,
}: {
  label: string;
  value: ReactNode;
  note?: string;
  bad?: boolean;
}) {
  return (
    <div className="rounded-lg border border-border p-4 print:rounded-none">
      <div className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
        {label}
      </div>
      <div className={cx("mt-1 font-serif text-3xl font-light", bad && "text-destructive-ink")}>
        {value}
      </div>
      {note && <div className="mt-1 text-xs text-muted-foreground">{note}</div>}
    </div>
  );
}

/** The headline sentences, written from the numbers. */
function keyMessages(r: ManagementReport): string[] {
  const out: string[] = [];
  out.push(
    `Runa tracks ${plural(r.agents_total, "AI agent")} on ${plural(r.platforms, "platform")}` +
      (r.discovered > 0 ? `, ${r.discovered} of them found running but never registered.` : "."),
  );
  const serious = r.findings.critical + r.findings.high;
  out.push(
    serious === 0
      ? "No critical or high security issues are open."
      : `${plural(serious, "critical or high issue")} ${serious === 1 ? "is" : "are"} open on ${plural(r.agents_with_critical_or_high, "agent")}.`,
  );
  const unowned = r.no_owner + r.owner_left;
  if (unowned > 0)
    out.push(
      `${plural(unowned, "agent")} ${unowned === 1 ? "has" : "have"} no accountable owner` +
        (r.owner_left > 0 ? ` (${r.owner_left} because the owner left the company).` : "."),
    );
  if (r.requests)
    out.push(
      `${plural(r.requests.open, "fix")} ${r.requests.open === 1 ? "is" : "are"} with owners now; ${r.requests.resolved_recent} resolved in the last ${RECENT_DAYS} days.`,
    );
  const retire = r.lifecycle.find((l) => l.key === "decommission")?.n ?? 0;
  if (retire > 0)
    out.push(
      `${plural(retire, "agent")} ${retire === 1 ? "hasn't" : "haven't"} run in ${DECOMMISSION_AFTER_DAYS}+ days and can be retired.`,
    );
  return out;
}

function ManagementView({ report: r }: { report: ManagementReport }) {
  const serious = r.findings.critical + r.findings.high;
  const owned = r.agents_total - r.no_owner - r.owner_left;
  const confirmed = r.ai_act.reduce((n, l) => n + l.confirmed, 0);
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 text-sm sm:px-8 print:max-w-none print:px-0 print:py-0">
      <style>{`@page { size: A4; margin: 14mm 12mm; }`}</style>
      <div className="mb-8 flex flex-wrap items-center gap-3 print:hidden">
        <Link href="/" className={BUTTON_SECONDARY}>
          <ChevronLeftIcon />
          Back
        </Link>
        <PrintButton />
        <span className="text-xs text-muted-foreground">
          Use your browser&apos;s print dialog to save a PDF.
        </span>
      </div>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Wordmark />
          <h1 className="mt-4 font-serif text-3xl font-light tracking-tight">Management report</h1>
          <p className="mt-1 text-base">AI agents: exposure, accountability and compliance</p>
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Generated</dt>
          <dd className="font-semibold">{dateTime.format(new Date(r.generated_at))}</dd>
          <dt className="text-muted-foreground">Scope</dt>
          <dd>All active agents</dd>
          {r.includes_sample_data && (
            <>
              <dt className="text-muted-foreground">Data</dt>
              <dd className="text-warning-ink">Includes sample agents</dd>
            </>
          )}
        </dl>
      </header>

      <Section title="Summary">
        <ul className="list-disc space-y-1 pl-5 text-[15px]">
          {keyMessages(r).map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Kpi label="Agents" value={r.agents_total} note={`${r.can_write} can write or act`} />
          <Kpi
            label="Critical + high"
            value={serious}
            bad={serious > 0}
            note={`on ${plural(r.agents_with_critical_or_high, "agent")}`}
          />
          <Kpi
            label="Owned"
            value={pct(owned, r.agents_total)}
            bad={owned < r.agents_total}
            note={`${owned} of ${r.agents_total} have an active owner`}
          />
          <Kpi
            label="Open fixes"
            value={r.requests ? r.requests.open : "—"}
            note={
              r.requests
                ? `${r.requests.resolved_recent} resolved in ${RECENT_DAYS} days`
                : "Requests not set up yet"
            }
          />
        </div>
      </Section>

      <Section title="Compliance readiness">
        <div className={TABLE_SCROLL}>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className={TH}>Framework</th>
                <th className={TH}>Agents without failures</th>
                <th className={TH}>Requirements met</th>
                <th className={TH}>Failing</th>
                <th className={TH}>Not yet covered</th>
              </tr>
            </thead>
            <tbody>
              {r.frameworks.map((f) => (
                <tr key={f.framework} className="border-b border-border/60">
                  <td className={cx(TD, "font-semibold")}>{frameworkLabel(f.framework)}</td>
                  <td className={TD}>
                    {pct(f.agents_clean, f.agents_total)}{" "}
                    <span className="text-muted-foreground">
                      ({f.agents_clean} of {f.agents_total})
                    </span>
                  </td>
                  <td className={TD}>
                    {f.requirements_met} of {f.requirements_total}
                  </td>
                  <td
                    className={cx(
                      TD,
                      f.requirements_failing > 0 && "font-semibold text-destructive-ink",
                    )}
                  >
                    {f.requirements_failing}
                  </td>
                  <td className={TD}>{f.requirements_open}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          A requirement is met when every agent passes the policies linked to it, or they do not
          apply. &ldquo;Not yet covered&rdquo; means no policy checks it, its policies are switched
          off, or there is no data yet. Framework references show what a policy supports, not that a
          law requires it. The evidence report has the detail an auditor needs.
        </p>
      </Section>

      <Section title="Security exposure">
        <div className="grid gap-6 sm:grid-cols-[auto_1fr]">
          <dl className="grid grid-cols-[auto_auto] content-start gap-x-6 gap-y-1">
            {(Object.keys(SEVERITY_LABEL) as FindingSeverity[]).map((s) => (
              <div key={s} className="contents">
                <dt className={SEVERITY_TONE[s]}>{SEVERITY_LABEL[s]}</dt>
                <dd className="text-right font-mono">{r.findings[s]}</dd>
              </div>
            ))}
          </dl>
          <div className={TABLE_SCROLL}>
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-border">
                  <th className={TH}>Top issues</th>
                  <th className={TH}>Worst severity</th>
                  <th className={TH}>Agents</th>
                </tr>
              </thead>
              <tbody>
                {r.top_issues.length === 0 && (
                  <tr>
                    <td className={TD} colSpan={3}>
                      No open issues.
                    </td>
                  </tr>
                )}
                {r.top_issues.map((i) => (
                  <tr key={i.kind} className="border-b border-border/60">
                    <td className={TD}>{i.title}</td>
                    <td className={cx(TD, SEVERITY_TONE[i.severity])}>
                      {SEVERITY_LABEL[i.severity]}
                    </td>
                    <td className={TD}>{i.agents}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {r.top_agents.length > 0 && (
          <>
            <h3 className="mt-6 mb-2 font-semibold">Agents needing attention first</h3>
            <div className={TABLE_SCROLL}>
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-border">
                    <th className={TH}>Agent</th>
                    <th className={TH}>Owner</th>
                    <th className={TH}>Critical</th>
                    <th className={TH}>High</th>
                  </tr>
                </thead>
                <tbody>
                  {r.top_agents.map((a) => (
                    <tr key={a.id} className="border-b border-border/60">
                      <td className={cx(TD, "font-semibold")}>
                        <Link href={`/agents/${a.id}`} className="hover:underline">
                          {a.name}
                        </Link>
                      </td>
                      <td className={TD}>
                        {a.owner_name ?? <span className="text-destructive-ink">No owner</span>}
                      </td>
                      <td
                        className={cx(TD, a.critical > 0 && "font-semibold text-destructive-ink")}
                      >
                        {a.critical}
                      </td>
                      <td className={TD}>{a.high}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Section>

      <Section title="Risk profile">
        <div className="grid gap-8 sm:grid-cols-2">
          <div>
            <h3 className="mb-2 font-semibold">What agents can do</h3>
            <dl className="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1">
              <dt>Can write or act in other systems</dt>
              <dd className="text-right font-mono">{r.can_write}</dd>
              <dd className="text-right text-muted-foreground">
                {pct(r.can_write, r.agents_total)}
              </dd>
              <dt>Read only</dt>
              <dd className="text-right font-mono">{r.read_only}</dd>
              <dd className="text-right text-muted-foreground">
                {pct(r.read_only, r.agents_total)}
              </dd>
              <dt>Found running, not registered</dt>
              <dd className="text-right font-mono">{r.discovered}</dd>
              <dd className="text-right text-muted-foreground">
                {pct(r.discovered, r.agents_total)}
              </dd>
            </dl>
          </div>
          <div>
            <h3 className="mb-2 font-semibold">EU AI Act level</h3>
            <dl className="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1">
              {r.ai_act.map((l) => (
                <div key={l.level} className="contents">
                  <dt>
                    <AiActLevelLabel level={l.level} />
                  </dt>
                  <dd className="text-right font-mono">{l.agents}</dd>
                  <dd className="text-right text-muted-foreground">{l.confirmed} confirmed</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">
              {confirmed} of {r.agents_total} levels confirmed by a person; the rest are suggested
              by Runa.
              {r.ai_act_review > 0 &&
                ` ${plural(r.ai_act_review, "agent")} changed purpose since confirmation and need review.`}
            </p>
          </div>
        </div>
      </Section>

      <Section title="Accountability and lifecycle">
        <div className="grid gap-8 sm:grid-cols-2">
          <div>
            <h3 className="mb-2 font-semibold">Ownership</h3>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
              <dt>Active owner</dt>
              <dd className="text-right font-mono">{owned}</dd>
              <dt>No owner recorded</dt>
              <dd className={cx("text-right font-mono", r.no_owner > 0 && "text-destructive-ink")}>
                {r.no_owner}
              </dd>
              <dt>Owner has left the company</dt>
              <dd
                className={cx("text-right font-mono", r.owner_left > 0 && "text-destructive-ink")}
              >
                {r.owner_left}
              </dd>
            </dl>
            {r.requests && (
              <>
                <h3 className="mt-6 mb-2 font-semibold">Fixes asked of owners</h3>
                <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
                  <dt>Open</dt>
                  <dd className="text-right font-mono">{r.requests.open}</dd>
                  <dt>Open for more than a week</dt>
                  <dd className="text-right font-mono">{r.requests.open_over_week}</dd>
                  <dt>Resolved in the last {RECENT_DAYS} days</dt>
                  <dd className="text-right font-mono">{r.requests.resolved_recent}</dd>
                  <dt>Issues no owner has been asked about</dt>
                  <dd className="text-right font-mono">{r.requests.not_asked}</dd>
                </dl>
              </>
            )}
          </div>
          <div>
            <h3 className="mb-2 font-semibold">Recommended next step per agent</h3>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
              {r.lifecycle.map((l) => (
                <div key={l.key} className="contents">
                  <dt>{l.label}</dt>
                  <dd className="text-right font-mono">{l.n}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">
              Each agent counts once, in the first that applies: not run in{" "}
              {DECOMMISSION_AFTER_DAYS}+ days, no active owner, failing policies, too new to tell,
              or fine.
            </p>
          </div>
        </div>
      </Section>

      <footer className="mt-12 border-t border-border pt-4 text-xs text-muted-foreground">
        Generated by Runa on {dateTime.format(new Date(r.generated_at))}. Every figure is counted
        from the same records as the dashboard and the evidence report.
      </footer>
    </div>
  );
}
