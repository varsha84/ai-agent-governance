"use client";

import { Fragment, useState } from "react";
import { ApiError, listRiskLevels, updateRiskLevel } from "@/lib/api-client";
import {
  RISK_DIMENSIONS,
  RISK_LEVELS,
  riskItemViews,
  type RiskItem,
  type RiskItemView,
  type RiskLevel,
  type RiskLevelListResponse,
} from "@/lib/risk-levels";
import { CollapsibleSection } from "./collapsible-section";
import { fullDate, relativeTime } from "./format";
import { useChangedBy } from "./governance-controls";
import { BUTTON_SECONDARY, CheckIcon, Skeleton, cx } from "./ui";
import { usePolling } from "./use-polling";

const LEVEL_NAME = Object.fromEntries(RISK_LEVELS.map((l) => [l.level, l.name])) as Record<
  RiskLevel,
  string
>;

type Notice = { tone: "ok" | "error"; text: string };

/**
 * The Controls section of the Agent standards page (ADR 0043, risk levels from ADR 0027). One checklist:
 * each row is something an agent does or has, ticked under the level it puts the agent in. The governance
 * team can move a tick to match internal policy; every change is stored with who made it. The per-tool
 * group was removed (ADR 0048); action levels keep their API. The page owns the "Changes are recorded as" field and passes `changedBy` in.
 */
export function ControlsSection({ changedBy }: { changedBy: ReturnType<typeof useChangedBy> }) {
  const risk = usePolling<RiskLevelListResponse>(
    "risk-levels",
    (signal) => listRiskLevels(signal),
    10_000,
  );
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const { data, error, fetchedAt, loading } = risk;
  // If the company's changes can't be loaded, the defaults still show, marked as such.
  const views = data ? data.items : error ? riskItemViews([]) : null;
  const byKey = new Map((views ?? []).map((v) => [v.key, v]));
  const changed = data ? data.items.filter((i) => i.overridden).length : 0;
  const total = RISK_DIMENSIONS.reduce((n, d) => n + d.items.length, 0);
  const cols = RISK_LEVELS.length + 1;

  function failed(err: unknown) {
    setNotice({
      tone: "error",
      text:
        err instanceof ApiError && err.status !== 0
          ? `The change wasn't saved (${err.message}).`
          : "The change wasn't saved: the server didn't answer. Try again.",
    });
  }

  async function move(item: RiskItem, level: RiskLevel | "default") {
    const name = changedBy.require();
    if (!name) return;
    setSaving(item.key);
    setNotice(null);
    try {
      const res = await updateRiskLevel({ key: item.key, level, changed_by: name });
      setNotice({
        tone: "ok",
        text:
          level === "default"
            ? `“${item.label}” is back at ${LEVEL_NAME[res.item.level]}, its default. Recorded as evidence.`
            : `“${item.label}” is now ${LEVEL_NAME[res.item.level]}. Recorded as evidence.`,
      });
      risk.refresh();
    } catch (err) {
      failed(err);
    } finally {
      setSaving(null);
    }
  }

  return (
    <CollapsibleSection
      id="controls"
      title="Controls"
      note={`${total} checks${changed > 0 ? ` · ${changed} set by your company` : ""}`}
      action={
        <button
          type="button"
          className={BUTTON_SECONDARY}
          onClick={() => {
            setEditing(!editing);
            setNotice(null);
          }}
          disabled={!data}
          aria-pressed={editing}
        >
          {editing ? "Done" : "Edit levels"}
        </button>
      }
    >
      {editing && (
        <p className="fw-note">
          Click a cell to move a row&apos;s tick there. A dashed ring marks the default. Every
          change is kept with who made it and when.
        </p>
      )}
      {notice && (
        <p role="status" className={cx("gov-notice", notice.tone === "error" && "err")}>
          {notice.text}
        </p>
      )}
      {!data && error ? (
        <p role="status" className="gov-notice err">
          Your company&apos;s changes couldn&apos;t be loaded, so these are the defaults.
        </p>
      ) : null}
      {!views && loading ? (
        <Skeleton className="h-96" />
      ) : (
        <div className="rl-scroll">
          <table className={cx("htable rl-matrix", editing && "editing")}>
            <thead>
              <tr>
                <th scope="col">If the agent…</th>
                {RISK_LEVELS.map((l) => (
                  <th key={l.level} scope="col" className={cx("rl-col", `rl-${l.level}`)}>
                    {l.name}
                    <small>{l.handling}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {RISK_DIMENSIONS.map((d) => (
                <Fragment key={d.id}>
                  <tr className="rl-group">
                    <th scope="colgroup" colSpan={cols}>
                      {d.name}
                    </th>
                  </tr>
                  {d.items.map((item) => (
                    <RiskRow
                      key={item.key}
                      item={item}
                      view={byKey.get(item.key)}
                      now={fetchedAt}
                      editing={editing}
                      saving={saving === item.key}
                      busy={saving !== null}
                      onMove={(level) => move(item, level)}
                    />
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="rl-note">
        Hover a row to see the article behind its default. The AI Act classes agents by purpose;
        using the same names for actions, permissions and triggers is Runa&apos;s reading, not a
        legal classification.
      </p>
    </CollapsibleSection>
  );
}

/** One cell of the matrix: the tick, an empty-cell picker while editing, or nothing. */
function Cell({
  column,
  ticked,
  isDefault,
  editing,
  busy,
  label,
  onPick,
}: {
  column: RiskLevel;
  ticked: boolean;
  isDefault: boolean;
  editing: boolean;
  busy: boolean;
  label: string;
  onPick: () => void;
}) {
  const name = LEVEL_NAME[column];
  return (
    <td className={cx("rl-cell", `rl-${column}`, ticked && "on")}>
      {ticked ? (
        <>
          <CheckIcon className="size-4" />
          <span className="sr-only">{name}</span>
        </>
      ) : editing ? (
        <button
          type="button"
          className={cx("rl-pick", isDefault && "def")}
          disabled={busy}
          onClick={onPick}
          aria-label={`Set “${label}” to ${name}${isDefault ? " (its default)" : ""}`}
          title={`Set to ${name}${isDefault ? " (default)" : ""}`}
        />
      ) : null}
    </td>
  );
}

function RiskRow({
  item,
  view,
  now,
  editing,
  saving,
  busy,
  onMove,
}: {
  item: RiskItem;
  view: RiskItemView | undefined;
  now: number;
  editing: boolean;
  saving: boolean;
  busy: boolean;
  onMove: (level: RiskLevel | "default") => void;
}) {
  const level = view?.level ?? item.level;
  const overridden = view?.overridden ?? false;
  return (
    <tr className={cx(overridden && "rl-moved")}>
      <th scope="row">
        <span title={`Default ${LEVEL_NAME[item.level]}. Source: ${item.source}`}>
          {item.label}
        </span>
        {overridden && view && (
          <span className="rl-change">
            <span title={view.changed_at ? fullDate(view.changed_at) : undefined}>
              Set by {view.changed_by}
              {view.changed_at && ` ${relativeTime(view.changed_at, now).toLowerCase()}`} · default{" "}
              {LEVEL_NAME[item.level]}
            </span>
            {editing && (
              <button
                type="button"
                className="rl-reset"
                disabled={busy}
                onClick={() => onMove("default")}
              >
                Reset
              </button>
            )}
          </span>
        )}
        {saving && <span className="rl-change">Saving…</span>}
      </th>
      {RISK_LEVELS.map((l) => {
        const isDefault = item.level === l.level;
        return (
          <Cell
            key={l.level}
            column={l.level}
            ticked={level === l.level}
            isDefault={isDefault}
            editing={editing}
            busy={busy}
            label={item.label}
            onPick={() => onMove(isDefault ? "default" : l.level)}
          />
        );
      })}
    </tr>
  );
}
