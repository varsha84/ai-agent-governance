"use client";

import Link from "next/link";
import { useState } from "react";
import {
  FRAMEWORK_REQUIREMENTS,
  POLICIES,
  frameworkScope,
  type FrameworkScopeView,
  type OrganisationProfile,
  type PolicyListResponse,
  type PolicyView,
  type TestingListResponse,
  type TestingType,
  type TestingView,
} from "@trappetarn/controls";
import { ApiError, listPolicies, listTesting, updatePolicy, updateTesting } from "@/lib/api-client";
import { Switch, useChangedBy } from "./governance-controls";
import { frameworkOn, frameworkPlan, linkedPolicies } from "@/lib/framework-switch";
import { frameworkLabel } from "./format";
import { CollapsibleSection, openSection } from "./collapsible-section";
import { ControlsSection } from "./controls-section";
import { InfoNote, Modal } from "./modal";
import { LiveIndicator, PlannedBadge, cx } from "./ui";
import { PageHead } from "./page-head";
import { usePolling } from "./use-polling";

/** Frameworks we hold requirement data for, or that a policy references. */
const MONITORED = [
  ...new Set([
    ...FRAMEWORK_REQUIREMENTS.map((r) => r.framework),
    ...POLICIES.flatMap((p) => p.supports.map((s) => s.framework)),
  ]),
];

/**
 * Frameworks in the product mockups that Runa holds no requirement data for yet. Shown greyed with a
 * quiet "Planned" label and a locked, off switch, so the direction is visible: nothing is checked against them.
 */
const CATALOGUE_PLANNED = ["ISO/IEC 42001", "SOC 2", "Your AI policy"];

/** Where a notice shows: next to the control that caused it. */
type Section = "frameworks" | "testing";
type Notice = { section: Section; tone: "ok" | "error"; text: string };

/**
 * The Testing section: one row per testing type (ADR 0010). The first two have a switch that turns every
 * policy of that type on or off; stress testing is not built yet, so it shows Planned like a framework.
 */
const TESTING_ROWS: { type: TestingType; title: string; planned?: boolean }[] = [
  { type: "static", title: "Static screening of instructions" },
  { type: "runtime", title: "Runtime monitoring" },
  { type: "active", title: "Stress testing in sandbox", planned: true },
];

const JUMP: { id: string; label: string }[] = [
  { id: "frameworks", label: "Frameworks" },
  { id: "testing", label: "Testing" },
  { id: "controls", label: "Controls" },
];

/**
 * The Frameworks page (F28, ADR 0032): everything the governance team sets up, on one page, in the order
 * they answer it. Which frameworks apply, which testing types run, and the controls: how risky each kind of agent is and how much oversight each tool needs
 * (ADR 0043). Each change is stored, recorded as evidence and re-screens every agent.
 */
export function PolicyManagerView({ profile }: { profile: OrganisationProfile }) {
  // ADR 0028: Runa's organisation profile decides which frameworks are required. Required ones first.
  const scopes = frameworkScope(profile);
  const scopeFor = (fw: string) => scopes.find((s) => s.framework === fw);
  const rank = (fw: string) => (scopeFor(fw)?.scope === "required" ? 0 : 1);
  const monitored = [...MONITORED].sort((a, b) => rank(a) - rank(b));
  const dora = scopeFor("dora");
  const { data, error, refresh } = usePolling<PolicyListResponse>("policies", (signal) =>
    listPolicies(true, signal),
  );
  const testing = usePolling<TestingListResponse>("testing", (signal) => listTesting(signal));
  const changedBy = useChangedBy();
  const [saving, setSaving] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  function failed(section: Section, err: unknown) {
    setNotice({
      section,
      tone: "error",
      text:
        err instanceof ApiError && err.status !== 0
          ? `The change wasn't saved (${err.message}).`
          : "The change wasn't saved: the server didn't answer. Try again.",
    });
  }

  /** Switch a whole testing type on or off: every policy in its group follows (ADR 0010). */
  async function toggleTesting(t: TestingView) {
    const name = changedBy.require();
    if (!name) return;
    setSaving(`test:${t.testing_type}`);
    setNotice(null);
    try {
      const res = await updateTesting({
        testing_type: t.testing_type,
        enabled: !t.enabled,
        changed_by: name,
      });
      setNotice({
        section: "testing",
        tone: "ok",
        text: `${t.title} switched ${res.testing.enabled ? "on" : "off"}. ${res.agents_rescreened} agent${
          res.agents_rescreened === 1 ? "" : "s"
        } re-screened, and the change is recorded as evidence.`,
      });
      testing.refresh();
      refresh();
    } catch (err) {
      failed("testing", err);
    } finally {
      setSaving(null);
    }
  }

  /**
   * Flip a framework's switch: switch its linked policies on or off, one PUT each, so every change
   * is re-screened and kept as evidence like a policy switch. Shared policies another switched-on
   * framework needs stay on.
   */
  async function toggleFramework(framework: string) {
    if (!data) return;
    const plan = frameworkPlan(framework, data.policies, MONITORED);
    if (plan.change.length === 0) return;
    const name = changedBy.require();
    if (!name) return;
    setSaving(`fw:${framework}`);
    setNotice(null);
    const done: string[] = [];
    try {
      for (const id of plan.change) {
        await updatePolicy(id, { enabled: plan.enable, changed_by: name });
        done.push(id);
      }
      const kept = plan.kept.map(
        (k) => ` ${k.id} stays on for ${k.for.map(frameworkLabel).join(" and ")}.`,
      );
      const unavailable =
        plan.unavailable.length > 0
          ? ` ${plan.unavailable.join(", ")} can't be switched on yet.`
          : "";
      setNotice({
        section: "frameworks",
        tone: "ok",
        text: `${frameworkLabel(framework)} switched ${plan.enable ? "on" : "off"}: ${done.join(", ")} ${
          plan.enable ? "on" : "off"
        }.${kept.join("")}${unavailable} Every agent re-screened, and the change is recorded as evidence.`,
      });
    } catch (err) {
      failed("frameworks", err);
      if (done.length > 0)
        setNotice({
          section: "frameworks",
          tone: "error",
          text: `${frameworkLabel(framework)} was only partly switched ${plan.enable ? "on" : "off"}: ${done.join(", ")} changed, the rest weren't saved. Try again.`,
        });
    } finally {
      setSaving(null);
      refresh();
    }
  }

  const noticeFor = (section: Section) =>
    notice?.section === section ? (
      <p role="status" className={cx("gov-notice", notice.tone === "error" && "err")}>
        {notice.text}
      </p>
    ) : null;

  return (
    <div className="view">
      <PageHead
        title="Agent standards"
        info="The laws and standards your agents are held to, which checks run on them, and how risky each kind of agent is. One check counts for every framework that asks for it."
        live={data && <LiveIndicator stale={Boolean(error)} />}
      >
        <nav aria-label="On this page" className="jump">
          {JUMP.map((j) => (
            <a key={j.id} href={`#${j.id}`} onClick={() => openSection(j.id)}>
              {j.label}
            </a>
          ))}
        </nav>
      </PageHead>

      {/* Only when nobody is signed in: changes need a name to be recorded as evidence. */}
      {changedBy.needsName && <div className="signbar">{changedBy.field}</div>}

      <CollapsibleSection
        id="frameworks"
        title="Frameworks"
        note={
          <>
            <InfoNote label="Frameworks">
              Required frameworks follow your organisation profile, which Runa sets, so their switch
              is locked on.{" "}
              <Link href="/settings" className="font-semibold text-primary hover:underline">
                Organisation profile
              </Link>
              <span className="mt-2 block">
                Click a framework to see its requirements and which policy covers each. Coverage
                shows which requirements we hold evidence for, not that you comply. Your auditor
                makes the final call.
              </span>
            </InfoNote>
          </>
        }
      >
        {noticeFor("frameworks")}
        <div className="fws">
          {monitored.map((fw) => (
            <FrameworkRow
              key={fw}
              framework={fw}
              scope={scopeFor(fw)}
              policies={data?.policies ?? null}
              saving={saving === `fw:${fw}`}
              busy={saving !== null}
              onToggle={() => toggleFramework(fw)}
            />
          ))}
          {dora && <PlannedFrameworkRow name="DORA" scope={dora} />}
          {CATALOGUE_PLANNED.map((name) => (
            <PlannedFrameworkRow key={name} name={name} />
          ))}
        </div>
      </CollapsibleSection>

      <CollapsibleSection id="testing" title="Testing">
        {noticeFor("testing")}
        <div className="fws">
          {TESTING_ROWS.map((r) => (
            <TestingRow
              key={r.type}
              row={r}
              testing={testing.data?.testing.find((t) => t.testing_type === r.type)}
              saving={saving === `test:${r.type}`}
              busy={saving !== null}
              onToggle={toggleTesting}
            />
          ))}
        </div>
      </CollapsibleSection>

      <ControlsSection changedBy={changedBy} />
    </div>
  );
}

/** One testing type: its name and the switch for every policy of that type, or Planned if not built. */
function TestingRow({
  row: r,
  testing: t,
  saving,
  busy,
  onToggle,
}: {
  row: (typeof TESTING_ROWS)[number];
  /** The live testing setting, or undefined while loading or if it couldn't be loaded. */
  testing: TestingView | undefined;
  saving: boolean;
  busy: boolean;
  onToggle: (t: TestingView) => void;
}) {
  const planned = r.planned || t?.available === false;
  return (
    <div className={cx("fw fwk", planned && "planned")}>
      <span className="nm">{r.title}</span>
      <span className="end">
        {saving && (
          <span className="text-xs text-muted-foreground" aria-live="polite">
            Re-screening…
          </span>
        )}
        {planned ? (
          <span className="fw-planned" title="Planned: not built yet">
            Planned
          </span>
        ) : (
          <Switch
            on={t?.enabled ?? false}
            label={r.title}
            disabled={busy || !t}
            onClick={() => t && onToggle(t)}
          />
        )}
      </span>
    </div>
  );
}

/**
 * One framework: its requirements, and how many a policy that is switched on gives evidence for.
 * Counted from FRAMEWORK_REQUIREMENTS and the live policy switches; nothing is estimated.
 */
function FrameworkRow({
  framework,
  scope,
  policies,
  saving,
  busy,
  onToggle,
}: {
  framework: string;
  /** From the organisation profile. Required frameworks have a locked switch: Runa set them. */
  scope: FrameworkScopeView | undefined;
  /** Live policy states, or null while loading. */
  policies: PolicyView[] | null;
  saving: boolean;
  busy: boolean;
  onToggle: () => void;
}) {
  const [open, setOpen] = useState(false);
  const onIds: string[] | null = policies
    ? policies.filter((p) => p.enabled).map((p) => p.control_id)
    : null;
  const reqs = FRAMEWORK_REQUIREMENTS.filter((r) => r.framework === framework);
  const isOn = (id: string) => (onIds ? onIds.includes(id) : true);
  const covered = reqs.filter((r) => r.linked_controls.some(isOn)).length;
  const gaps = reqs.length - covered;
  const linked = POLICIES.filter((p) => p.supports.some((s) => s.framework === framework));
  const linkedOn = linked.filter((p) => isOn(p.id)).length;
  const label = frameworkLabel(framework);
  const required = scope?.scope === "required";
  return (
    <div className="fw fwk">
      <button
        type="button"
        className="nm fw-open"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        title="See requirements"
      >
        {label}
      </button>
      <span className="end">
        {saving && (
          <span className="text-xs text-muted-foreground" aria-live="polite">
            Re-screening…
          </span>
        )}
        {required ? (
          <>
            <span className="fw-tag">Required</span>
            <span
              title="Required by your organisation profile, which Runa sets"
              className="inline-flex"
            >
              <Switch on label={`${label} (required)`} disabled onClick={() => {}} />
            </span>
          </>
        ) : (
          <FrameworkSwitch
            framework={framework}
            policies={policies}
            busy={busy}
            onToggle={onToggle}
          />
        )}
      </span>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        kicker="Framework"
        badge={required ? <span className="fw-tag">Required</span> : undefined}
        title={label}
      >
        {scope?.why && <p className="text-sm text-muted-foreground">{scope.why}</p>}
        {reqs.length > 0 ? (
          <div className="reqs mt-4">
            <p className="text-sm">
              <span className="font-semibold">
                {covered} of {reqs.length}
              </span>{" "}
              requirements covered by a policy you run
              {gaps > 0 && ` · ${gaps} gap${gaps === 1 ? "" : "s"}`}
            </p>
            <ul>
              {reqs.map((r) => {
                const on = r.linked_controls.filter(isOn);
                return (
                  <li key={r.ref}>
                    <span className="ref">{r.ref}</span>
                    <span>{r.title}</span>
                    {on.length > 0 ? (
                      <span className="st ok">{on.join(", ")}</span>
                    ) : r.linked_controls.length > 0 ? (
                      <span className="st mut">{r.linked_controls.join(", ")} off</span>
                    ) : (
                      <span className="st wait">No policy yet</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <p className="mt-4 text-sm">
            Runa holds no requirement list for {label} yet. {linkedOn} of {linked.length} linked
            polic{linked.length === 1 ? "y is" : "ies are"} on
            {linked.length > 0 && `: ${linked.map((p) => p.id).join(", ")}`}.
          </p>
        )}
        <p className="mt-4 text-xs text-muted-foreground">
          Shows which requirements we hold evidence for, not that you comply. Your auditor makes the
          final call.
        </p>
      </Modal>
    </div>
  );
}

/**
 * A framework Runa holds no requirement data for yet: a quiet "Planned" label and a locked, off
 * switch, so the direction is visible while nothing is checked against it. Clicking the name explains why.
 */
function PlannedFrameworkRow({ name, scope }: { name: string; scope?: FrameworkScopeView }) {
  const [open, setOpen] = useState(false);
  const required = scope?.scope === "required";
  return (
    <div className="fw fwk planned">
      <button
        type="button"
        className="nm fw-open"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        title="Planned: see details"
      >
        {name}
      </button>
      <span className="end">
        {required && <span className="fw-tag">Required</span>}
        <span className="fw-planned">Planned</span>
        {/* Off and locked: nothing is checked against it until its requirements are mapped. */}
        <span title="Planned: not built yet" className="inline-flex">
          <Switch on={false} label={`${name} (planned)`} disabled onClick={() => {}} />
        </span>
      </span>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        kicker="Framework"
        badge={<PlannedBadge />}
        title={name}
      >
        {scope && (
          <p className="text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">
              {required ? "Required" : "Not required"}.
            </span>{" "}
            {scope.why}
          </p>
        )}
        <p className="mt-4 text-sm">
          Runa holds no requirement data for {name} yet, so nothing is checked against it. The
          switch turns on once its requirements are mapped to policies.
        </p>
      </Modal>
    </div>
  );
}

/** The switch, disabled with a reason when flipping it can't change any policy. */
function FrameworkSwitch({
  framework,
  policies,
  busy,
  onToggle,
}: {
  framework: string;
  policies: PolicyView[] | null;
  busy: boolean;
  onToggle: () => void;
}) {
  const label = frameworkLabel(framework);
  if (!policies) return <Switch on={false} label={label} disabled onClick={() => {}} />;
  const on = frameworkOn(framework, policies);
  const plan = frameworkPlan(framework, policies, MONITORED);
  const linked = linkedPolicies(framework, policies).map((p) => p.control_id);
  const why =
    plan.change.length > 0
      ? `Switches ${plan.change.join(", ")} ${plan.enable ? "on" : "off"}`
      : plan.enable
        ? `${plan.unavailable.join(", ") || linked.join(", ")} can't be switched on yet`
        : `${plan.kept.map((k) => k.id).join(", ")} stay on for ${[
            ...new Set(plan.kept.flatMap((k) => k.for)),
          ]
            .map(frameworkLabel)
            .join(" and ")}`;
  return (
    <span title={why} className="inline-flex">
      <Switch
        on={on}
        label={label}
        disabled={busy || plan.change.length === 0}
        onClick={onToggle}
      />
    </span>
  );
}
