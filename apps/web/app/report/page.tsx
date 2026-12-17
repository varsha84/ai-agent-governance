import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { FRAMEWORK_IDS, type FrameworkId, type PolicyStatus } from "@trappetarn/controls";
import { AiActLevelLabel } from "@/components/ai-act-level-label";
import { Wordmark } from "@/components/app-sidebar";
import { PLATFORM_LABEL, POLICY_STATUS_LABEL, frameworkLabel } from "@/components/format";
import { PrintButton } from "@/components/print-button";
import {
  AgentStatusBadge,
  BUTTON_SECONDARY,
  ChevronLeftIcon,
  PolicyStatusBadge,
  RiskBadge,
  SourceBadge,
  cx,
} from "@/components/ui";
import { buildReport, type Report, type ReportAgent } from "@/lib/report";

export const metadata: Metadata = { title: "Evidence report · Runa" };

/** Report times are shown in the event's time zone, and say so. */
const TIME_ZONE = "Europe/Copenhagen";
const dateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});
const fmt = (iso: string | null) => (iso ? dateTime.format(new Date(iso)) : "—");
const dateTimeSec = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
/** Evidence rows: seconds matter when a fix lands within the same minute. */
const fmtSec = (iso: string) => dateTimeSec.format(new Date(iso));

const TIME_ZONE_LABEL = "Copenhagen time";

/**
 * F10: GET /report (all agents), ?agent=<id> (one agent), ?include_fixtures=0 (no sample data),
 * ?framework=eu_ai_act|gdpr|nis2|iso_27001 (one framework's evidence pack, ADR 0029).
 */
export default function ReportPage(props: PageProps<"/report">) {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Building the report…</p>}>
      <ReportLoader searchParams={props.searchParams} />
    </Suspense>
  );
}

async function ReportLoader({
  searchParams,
}: {
  searchParams: PageProps<"/report">["searchParams"];
}) {
  await connection();
  const params = await searchParams;
  const agentId = typeof params.agent === "string" ? params.agent : null;
  const framework = FRAMEWORK_IDS.find((f) => f === params.framework) ?? null;
  const report = await buildReport({
    agentId,
    includeFixtures: params.include_fixtures !== "0" && params.include_fixtures !== "false",
    framework,
  });
  if (!report) {
    return (
      <p className="p-8 text-sm">
        This agent wasn&apos;t found, so there is no report for it.{" "}
        <a href="/report" className="font-semibold underline">
          Open the full report
        </a>
      </p>
    );
  }
  return <ReportView report={report} />;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-3 border-b border-border pb-2 text-lg font-bold">{title}</h2>
      {children}
    </section>
  );
}

const TH =
  "py-2 pr-3 text-left font-mono text-[11px] font-normal tracking-wider text-muted-foreground uppercase";
/**
 * On screen, a wide table scrolls sideways inside its own box, so the page itself never does on a phone.
 * Printing is unchanged: the box lets everything show.
 */
const TABLE_SCROLL = "overflow-x-auto print:overflow-visible";

const TD = "py-2 pr-3 align-top";

/** The frameworks a pack can be exported for. OWASP has no requirement data of its own yet. */
const PACKS: FrameworkId[] = FRAMEWORK_IDS.filter((f) => f !== "owasp_llm");

function packHref(report: Report, framework: FrameworkId | null): string {
  const q = new URLSearchParams();
  if (report.scope_agent_id) q.set("agent", report.scope_agent_id);
  if (framework) q.set("framework", framework);
  const s = q.toString();
  return s ? `/report?${s}` : "/report";
}

function ReportView({ report }: { report: Report }) {
  const single = report.scope_agent_id !== null;
  const aiAct = report.framework === null || report.framework === "eu_ai_act";
  // In a framework pack, only failures of the policies that count for it.
  const inPack = new Set<string>(report.policies.map((p) => p.id));
  const packFailing = (a: Report["inventory"][number]) =>
    a.failing_controls.filter((c) => inPack.has(c));
  const subject = single ? report.agents[0]!.detail.name : "All registered agents";
  const failing = report.inventory.filter((a) => a.failing_controls.length > 0).length;
  const platforms = new Set(report.inventory.map((a) => a.platform)).size;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 text-sm sm:px-8 print:max-w-none print:px-0 print:py-0">
      <style>{`@page { size: A4; margin: 14mm 12mm; }`}</style>
      <div className="mb-8 flex flex-wrap items-center gap-3 print:hidden">
        <Link href={single ? `/agents/${report.scope_agent_id}` : "/"} className={BUTTON_SECONDARY}>
          <ChevronLeftIcon />
          Back
        </Link>
        <PrintButton />
        <span className="text-xs text-muted-foreground">
          Use your browser&apos;s print dialog to save a PDF.
        </span>
        <nav
          aria-label="Evidence pack"
          className="flex w-full flex-wrap items-baseline gap-x-5 gap-y-1 border-t border-border pt-3 text-[13px] text-muted-foreground"
        >
          <span>Pack for</span>
          {[null, ...PACKS].map((f) => {
            const on = report.framework === f;
            return (
              <Link
                key={f ?? "all"}
                href={packHref(report, f)}
                aria-current={on ? "page" : undefined}
                className={cx(
                  "hover:text-foreground",
                  on &&
                    "font-semibold text-foreground underline decoration-primary decoration-2 underline-offset-8",
                )}
              >
                {f ? frameworkLabel(f) : "All frameworks"}
              </Link>
            );
          })}
        </nav>
      </div>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Wordmark />
          <h1 className="mt-4 font-serif text-3xl font-light tracking-tight">
            {report.framework
              ? `${frameworkLabel(report.framework)} evidence pack`
              : "Agent evidence report"}
          </h1>
          <p className="mt-1 text-base">{subject}</p>
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Generated</dt>
          <dd className="font-semibold">{fmt(report.generated_at)}</dd>
          <dt className="text-muted-foreground">Agents</dt>
          <dd>
            {report.inventory.length} on {platforms} {platforms === 1 ? "platform" : "platforms"}
          </dd>
          <dt className="text-muted-foreground">With failing policies</dt>
          <dd>{failing}</dd>
        </dl>
      </header>

      <Section title="1. Inventory">
        <div className={TABLE_SCROLL}>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className={TH}>Agent</th>
                <th className={TH}>Owner</th>
                <th className={TH}>Platform</th>
                <th className={TH}>Status</th>
                <th className={TH}>Write access</th>
                {aiAct && <th className={TH}>AI Act level</th>}
                <th className={TH}>Policies</th>
                <th className={TH}>Source</th>
              </tr>
            </thead>
            <tbody>
              {report.inventory.map((a) => (
                <tr key={a.id} className="border-b border-border/60 break-inside-avoid">
                  <td className={cx(TD, "font-semibold")}>{a.name}</td>
                  <td className={TD}>
                    {a.owner_name ?? <span className="text-destructive-ink">No owner</span>}
                  </td>
                  <td className={TD}>{PLATFORM_LABEL[a.platform]}</td>
                  <td className={TD}>
                    <AgentStatusBadge status={a.status} />
                  </td>
                  <td className={TD}>
                    <RiskBadge tier={a.risk_tier} />
                  </td>
                  {aiAct && (
                    <td className={TD}>
                      <AiActLevelLabel level={a.ai_act_level} />
                      <div className="text-[11px] text-muted-foreground">
                        {a.ai_act_confirmed
                          ? `Confirmed by ${a.ai_act_confirmed.decided_by}`
                          : "Suggested by Runa"}
                      </div>
                    </td>
                  )}
                  <td className={TD}>
                    {report.framework === null ? (
                      <>
                        {a.policies_passing}/{a.policies_total} passing
                        {a.policies_waiting > 0 && `, ${a.policies_waiting} waiting`}
                      </>
                    ) : packFailing(a).length === 0 ? (
                      "No failures"
                    ) : (
                      `${packFailing(a).length} failing`
                    )}
                    {packFailing(a).length > 0 && (
                      <div className="font-mono text-[11px] text-destructive-ink">
                        {packFailing(a).join(", ")}
                      </div>
                    )}
                  </td>
                  <td className={TD}>
                    <SourceBadge source={a.source} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="2. Policies and the requirements they support">
        <div className={TABLE_SCROLL}>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className={TH}>Policy</th>
                <th className={TH}>What it checks</th>
                <th className={TH}>Supports</th>
              </tr>
            </thead>
            <tbody>
              {report.policies.map((p) => (
                <tr key={p.id} className="border-b border-border/60 break-inside-avoid">
                  <td className={cx(TD, "w-56")}>
                    <span className="font-mono text-xs">{p.id}</span>{" "}
                    <span className="font-semibold">{p.title}</span>
                    {!p.enabled && (
                      <div className="text-xs text-muted-foreground">Switched off</div>
                    )}
                  </td>
                  <td className={TD}>{p.description}</td>
                  <td className={cx(TD, "whitespace-nowrap")}>
                    {p.supports.map((s) => (
                      <div key={`${s.framework}-${s.ref}`}>
                        {frameworkLabel(s.framework)} {s.ref}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className="mt-6 mb-2 font-semibold">Coverage by requirement</h3>
        <div className={TABLE_SCROLL}>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className={TH}>Requirement</th>
                <th className={TH}>Checked by</th>
                <th className={TH}>Agents passing</th>
                <th className={TH}>Failing</th>
                <th className={TH}>No data</th>
              </tr>
            </thead>
            <tbody>
              {report.coverage.map((r) => {
                const enabled = r.linked_controls.filter(
                  (c) => report.policies.find((p) => p.id === c)?.enabled,
                );
                const gap = r.linked_controls.length === 0;
                return (
                  <tr
                    key={`${r.framework}-${r.ref}`}
                    className="border-b border-border/60 break-inside-avoid"
                  >
                    <td className={TD}>
                      <span className="font-semibold">
                        {frameworkLabel(r.framework)} {r.ref}
                      </span>{" "}
                      {r.title}
                    </td>
                    <td className={cx(TD, "font-mono text-xs")}>
                      {gap ? (
                        <span className="font-sans text-muted-foreground">
                          Not covered by a policy
                        </span>
                      ) : enabled.length === 0 ? (
                        <span className="font-sans text-muted-foreground">
                          {r.linked_controls.join(", ")} (switched off)
                        </span>
                      ) : (
                        r.linked_controls.join(", ")
                      )}
                    </td>
                    <td className={TD}>{gap || enabled.length === 0 ? "—" : r.passing}</td>
                    <td className={cx(TD, r.failing > 0 && "font-semibold text-destructive-ink")}>
                      {gap || enabled.length === 0 ? "—" : r.failing}
                    </td>
                    <td className={TD}>{gap || enabled.length === 0 ? "—" : r.other}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Framework references show which requirements a policy supports, not that a law requires
          it. An agent passes a requirement when every linked policy passes or does not apply.
        </p>
      </Section>

      <Section title={`3. Evidence by agent`}>
        <p className="mb-4 text-xs text-muted-foreground">
          Evidence is append-only: a row is added when a policy&apos;s result changes, on every
          manual re-check and on every rule change, and no row is ever edited or deleted. Sources:{" "}
          <em>harness</em> (recorded by Claude Code itself), <em>self-reported</em> (registration
          answers or runs the platform sent), <em>grc</em> (governance decisions).
        </p>
        {report.omitted_details > 0 && (
          <p className="mb-4 rounded-lg border border-dashed border-border px-4 py-3 text-xs">
            Full histories are shown for {report.agents.length} real{" "}
            {report.agents.length === 1 ? "agent" : "agents"}. The other {report.omitted_details}{" "}
            agents are in the inventory above; each one&apos;s complete history is in its own report
            (Export report on the agent&apos;s page).
          </p>
        )}
        {report.agents.map((a) => (
          <AgentEvidence key={a.detail.id} agent={a} aiAct={aiAct} />
        ))}
      </Section>

      <footer className="mt-12 border-t border-border pt-4 text-xs text-muted-foreground">
        Generated by Runa on {fmt(report.generated_at)}. Runa keeps tool names, approvals and
        timestamps. The content of prompts, tool inputs and outputs travels with each event but is
        discarded on arrival and never stored.
      </footer>
    </div>
  );
}

function AgentEvidence({ agent, aiAct }: { agent: ReportAgent; aiAct: boolean }) {
  const a = agent.detail;
  return (
    <article className="mt-6 rounded-lg border border-border p-4 print:rounded-none">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-bold">{a.name}</h3>
        <SourceBadge source={a.source} />
        <AgentStatusBadge status={a.status} />
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Owner</dt>
          <dd>{a.owner_name ?? "None recorded"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Registered</dt>
          <dd>{fmt(a.registered_at)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Approved for production</dt>
          <dd>
            {a.approved_at
              ? `${fmt(a.approved_at)} by ${a.approved_by ?? "unknown"}`
              : "Not approved"}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Last seen</dt>
          <dd>{fmt(a.last_seen_at)}</dd>
        </div>
      </dl>
      {a.purpose && <p className="mt-2 text-xs">{a.purpose}</p>}

      {aiAct && (
        <>
          <h4 className="mt-4 mb-1 text-xs font-semibold tracking-wide uppercase">
            EU AI Act level
          </h4>
          <p className="text-xs">
            <AiActLevelLabel level={a.ai_act_level} />{" "}
            {a.ai_act_confirmed ? (
              <>
                confirmed by {a.ai_act_confirmed.decided_by} on {fmt(a.ai_act_confirmed.decided_at)}
                : {a.ai_act_confirmed.reason}
              </>
            ) : (
              <>suggested by Runa, not yet confirmed by a person: {a.ai_act_basis}</>
            )}
          </p>
          {a.ai_act_review && (
            <p className="text-xs font-semibold text-warning-ink">
              Runa&apos;s suggestion has changed since it was confirmed: {a.ai_act_basis}
            </p>
          )}
          {a.ai_act_history.length > 1 && (
            <ul className="mt-1 text-xs text-muted-foreground">
              {a.ai_act_history.slice(1).map((h) => (
                <li key={h.decided_at}>
                  {fmt(h.decided_at)}: {h.level} by {h.decided_by} (Runa suggested{" "}
                  {h.suggested_level}). {h.reason}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <h4 className="mt-4 mb-1 text-xs font-semibold tracking-wide uppercase">Current results</h4>
      <div className={TABLE_SCROLL}>
        <table className="w-full border-collapse">
          <tbody>
            {a.policies.map((p) => (
              <tr key={p.control_id} className="border-b border-border/60">
                <td className={cx(TD, "w-52")}>
                  <span className="font-mono text-xs">{p.control_id}</span> {p.title}
                </td>
                <td className={cx(TD, "w-32")}>
                  {p.enabled ? (
                    <PolicyStatusBadge status={p.status} />
                  ) : (
                    <PolicyStatusBadge status="not_applicable" label="Off" />
                  )}
                </td>
                <td className={TD}>{p.enabled ? p.reason : `${p.reason} (switched off)`}</td>
                <td className={cx(TD, "w-40 text-xs whitespace-nowrap text-muted-foreground")}>
                  {p.supports.map((s) => `${frameworkLabel(s.framework)} ${s.ref}`).join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {agent.exceptions.length > 0 && (
        <>
          <h4 className="mt-4 mb-1 text-xs font-semibold tracking-wide uppercase">
            Exceptions granted
          </h4>
          <ul className="text-xs">
            {agent.exceptions.map((x) => (
              <li key={`${x.tool_name}-${x.granted_at}`}>
                <span className="font-mono">{x.tool_name}</span> may act without per-call approval:{" "}
                {x.reason}{" "}
                <span className="text-muted-foreground">
                  ({x.granted_by}, {fmt(x.granted_at)})
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h4 className="mt-4 mb-1 text-xs font-semibold tracking-wide uppercase">
        Evidence history ({agent.evidence.length} records, oldest first, {TIME_ZONE_LABEL})
      </h4>
      <div className={TABLE_SCROLL}>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-border">
              <th className={TH}>Time</th>
              <th className={TH}>Policy</th>
              <th className={TH}>Result</th>
              <th className={TH}>Reason</th>
              <th className={TH}>Sources</th>
            </tr>
          </thead>
          <tbody>
            {agent.evidence.map((e) => (
              <tr key={e.id} className="border-b border-border/40 break-inside-avoid">
                <td className={cx(TD, "whitespace-nowrap")}>{fmtSec(e.evaluated_at)}</td>
                <td className={cx(TD, "font-mono")}>{e.control_id}</td>
                <td className={cx(TD, "whitespace-nowrap", RESULT_TONE[e.status])}>
                  {POLICY_STATUS_LABEL[e.status]}
                </td>
                <td className={TD}>{e.reason}</td>
                <td className={cx(TD, "whitespace-nowrap text-muted-foreground")}>
                  {e.sources.map((s) => s.replace("_", "-")).join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

const RESULT_TONE: Record<PolicyStatus, string> = {
  pass: "text-primary font-semibold",
  fail: "text-destructive-ink font-semibold",
  not_applicable: "text-muted-foreground",
  no_data: "text-muted-foreground",
};
