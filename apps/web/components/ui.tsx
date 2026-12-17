import type { ReactNode } from "react";
import type { AgentSource, AgentStatus, PolicyStatus, RiskTier } from "@trappetarn/controls";
import { AGENT_STATUS_LABEL, POLICY_STATUS_LABEL } from "./format";

export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

// ---------- Icons (inline, 16px, currentColor) ----------

type IconProps = { className?: string };
const icon = (path: ReactNode) =>
  function Icon({ className = "size-4" }: IconProps) {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden
      >
        {path}
      </svg>
    );
  };

export const CheckIcon = icon(<path d="M3.5 8.5l3 3 6-7" />);
export const CrossIcon = icon(<path d="M4.5 4.5l7 7m0-7l-7 7" />);
export const DashIcon = icon(<path d="M4.5 8h7" />);
export const DotsIcon = icon(
  <>
    <circle cx="4" cy="8" r="0.6" fill="currentColor" />
    <circle cx="8" cy="8" r="0.6" fill="currentColor" />
    <circle cx="12" cy="8" r="0.6" fill="currentColor" />
  </>,
);
export const CopyIcon = icon(
  <>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" />
  </>,
);
export const RefreshIcon = icon(
  <>
    <path d="M13 8a5 5 0 1 1-1.5-3.55" />
    <path d="M13 2.5v3h-3" />
  </>,
);
export const InfoIcon = icon(
  <>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.25v3.75" />
    <circle cx="8" cy="5" r="0.6" fill="currentColor" />
  </>,
);
export const ArrowRightIcon = icon(<path d="M3 8h10m-4-4l4 4-4 4" />);
export const ChevronLeftIcon = icon(<path d="M10 3.5L5.5 8l4.5 4.5" />);
export const PlugIcon = icon(
  <>
    <path d="M6 2.5v3m4-3v3M4.5 5.5h7v2.5a3.5 3.5 0 0 1-7 0z" />
    <path d="M8 11.5v2" />
  </>,
);
export const ClockIcon = icon(
  <>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3l2 1.5" />
  </>,
);
export const ShieldIcon = icon(
  <path d="M8 1.75l5 2v4c0 3-2.2 5.3-5 6.5-2.8-1.2-5-3.5-5-6.5v-4z" />,
);

// Sidebar icons, drawn on the same 16px grid.
export const GridIcon = icon(
  <>
    <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
    <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
    <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
    <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
  </>,
);
export const BotIcon = icon(
  <>
    <rect x="2.5" y="5" width="11" height="8" rx="2" />
    <path d="M8 5V2.5M6 9h.01M10 9h.01" />
  </>,
);
export const CycleIcon = icon(
  <>
    <path d="M13 6.5A5 5 0 0 0 3.6 5M3 9.5A5 5 0 0 0 12.4 11" />
    <path d="M3.5 2.5V5H6M12.5 13.5V11H10" />
  </>,
);
export const SlidersIcon = icon(
  <>
    <path d="M3 4.5h10M3 11.5h10" />
    <circle cx="6" cy="4.5" r="1.5" fill="var(--color-card)" />
    <circle cx="10" cy="11.5" r="1.5" fill="var(--color-card)" />
  </>,
);
/** A flask: the Testing tab. */
export const FlaskIcon = icon(
  <>
    <path d="M6.5 2.5v4L3 12.5a1 1 0 0 0 .9 1.5h8.2a1 1 0 0 0 .9-1.5L9.5 6.5v-4" />
    <path d="M5.5 2.5h5M4.6 10h6.8" />
  </>,
);
export const MessageIcon = icon(
  <path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5.5A1.5 1.5 0 0 1 12 11H6.5l-3 2.5V11H4a1.5 1.5 0 0 1-1.5-1.5z" />,
);
export const FileIcon = icon(
  <>
    <path d="M9.5 2H4.5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5z" />
    <path d="M9.5 2v3h3M6 8.5h4M6 11h4" />
  </>,
);

// ---------- Badges ----------

/** Badge shape without a weight: cx only joins classes, so a later font-* can't override one. */
const BADGE_SHAPE =
  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs whitespace-nowrap ring-1 ring-inset";
const BADGE = `${BADGE_SHAPE} font-semibold`;

/** Status tones. Text uses the *-ink shades so labels stay AA-readable on the tinted fill. */
export const TONE = {
  pass: "bg-success/12 text-success-ink ring-success/35",
  // Rose risk scale, as on the website: a light tint for failing, blush for "issues open".
  fail: "bg-risk-tint text-destructive-ink ring-risk-soft",
  warn: "bg-risk-soft/40 text-destructive-ink ring-risk-soft",
  neutral: "bg-muted text-muted-foreground ring-border",
  ink: "bg-ink/[0.06] text-foreground ring-ink/20",
} as const;

export const POLICY_TONE: Record<PolicyStatus, string> = {
  pass: TONE.pass,
  fail: TONE.fail,
  no_data: TONE.neutral,
  not_applicable: TONE.neutral,
};

const POLICY_ICON: Record<PolicyStatus, (p: IconProps) => ReactNode> = {
  pass: CheckIcon,
  fail: CrossIcon,
  no_data: DotsIcon,
  not_applicable: DashIcon,
};

const POLICY_STATUS_CLASS: Record<PolicyStatus, string> = {
  pass: "ok",
  fail: "bad",
  no_data: "mut",
  not_applicable: "mut",
};

export function PolicyStatusBadge({ status, label }: { status: PolicyStatus; label?: string }) {
  return (
    <span className={cx("st", POLICY_STATUS_CLASS[status])}>
      {label ?? POLICY_STATUS_LABEL[status]}
    </span>
  );
}

/** Round icon used at the start of policy rows. */
export function PolicyStatusDot({ status }: { status: PolicyStatus }) {
  const Icon = POLICY_ICON[status];
  return (
    <span
      className={cx(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-full ring-1 ring-inset",
        POLICY_TONE[status],
      )}
      title={POLICY_STATUS_LABEL[status]}
    >
      <Icon className="size-3.5" />
      <span className="sr-only">{POLICY_STATUS_LABEL[status]}</span>
    </span>
  );
}

/** Agent status, as in the product mockups: a coloured dot and a short label. */
const AGENT_STATUS_CLASS: Record<AgentStatus, string> = {
  approved: "ok",
  approved_with_issues: "wait",
  flagged: "bad",
  ready: "text-foreground",
  needs_fixes: "bad",
  waiting_for_data: "mut",
  retired: "mut",
};

export function AgentStatusBadge({ status }: { status: AgentStatus }) {
  return <span className={cx("st", AGENT_STATUS_CLASS[status])}>{AGENT_STATUS_LABEL[status]}</span>;
}

/**
 * The risk tier, labelled by what it measures (riskTier() in packages/controls): "Can write" when a
 * registered connector has a write tool, or the agent has run a write tool (external, or Bash/Write/Edit).
 */
export function RiskBadge({ tier }: { tier: RiskTier }) {
  return tier === "high" ? (
    <span
      className="font-mono text-[10.5px] tracking-[0.12em] whitespace-nowrap text-destructive-ink uppercase"
      title="Has a write tool registered, or has run one"
    >
      Can write
    </span>
  ) : (
    <span
      className="font-mono text-[10.5px] tracking-[0.12em] whitespace-nowrap text-muted-foreground uppercase"
      title="Only read tools registered and used"
    >
      Read only
    </span>
  );
}

const SOURCE_LABEL: Record<AgentSource, string> = {
  hooks: "Live · hooks",
  api: "Live · API",
  manual: "Manual",
  fixture: "",
};

/** ADR 0016: reported by the Runa plugin from a folder nobody registered with /runa:connect yet. */
export function DiscoveredBadge() {
  return (
    <span
      className={cx(
        BADGE,
        "border border-dashed border-warning/60 bg-warning/15 text-warning-ink ring-transparent",
      )}
      title="Found by the Runa plugin: this folder reports activity but hasn't been registered with /runa:connect"
    >
      Unregistered
    </span>
  );
}

export function SourceBadge({ source }: { source: AgentSource }) {
  if (source === "fixture") return null;
  const live = source === "hooks" || source === "api";
  return live ? (
    <span className="live-tag !ml-0">{SOURCE_LABEL[source]}</span>
  ) : (
    <span className="font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase">
      {SOURCE_LABEL[source]}
    </span>
  );
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(BADGE_SHAPE, "bg-muted font-normal text-foreground ring-border", className)}
    >
      {children}
    </span>
  );
}

/** Section label, as on the website: mono, uppercase, wide tracking. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("kicker", className)}>{children}</div>;
}

/** Marks a section that is designed but not built yet, so nobody mistakes it for live data. */
export function PlannedBadge({ feature }: { feature?: string }) {
  return (
    <span
      className={cx(
        BADGE_SHAPE,
        "border border-dashed border-muted-foreground/45 bg-card font-mono font-normal tracking-wide text-muted-foreground ring-transparent",
      )}
      title="Designed, not built yet"
    >
      Planned{feature ? ` · ${feature}` : ""}
    </span>
  );
}

// ---------- Buttons ----------

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export const BUTTON_PRIMARY = cx(
  "inline-flex items-center gap-1.5 rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground transition-transform hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-60",
  FOCUS,
);

export const BUTTON_SECONDARY = cx(
  "inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-60",
  FOCUS,
);

// ---------- Layout pieces ----------

/**
 * A section of a page, as in the product mockups: a serif heading over a dark hairline, then open
 * content. No box: sections are separated by air.
 */
export function Card({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cx("block", className)}>
      {(title || action) && (
        <header className="bh">
          <div className="min-w-0">
            {title && <h2>{title}</h2>}
            {description && (
              <p className="mt-0.5 text-[12px] text-muted-foreground">{description}</p>
            )}
          </div>
          {action && <div className="shrink-0 self-end">{action}</div>}
        </header>
      )}
      <div className={cx("min-w-0", bodyClassName ?? "")}>{children}</div>
    </section>
  );
}

/**
 * The head of a page, as in the product mockups: a mono kicker, a large serif lead (italic for the
 * emphasised words), a muted line under it, and the page's main action on the right.
 */
/** One figure in a row of figures: a big number, its label and a muted note. */
export function Fig({
  value,
  label,
  note,
  noteClassName,
  href,
}: {
  value: ReactNode;
  label: ReactNode;
  note?: ReactNode;
  noteClassName?: string;
  href?: string;
}) {
  return (
    <div className="fig">
      {href ? (
        <a href={href} className="v">
          {value}
        </a>
      ) : (
        <span className="v">{value}</span>
      )}
      <span className="l">{label}</span>
      {note && <span className={cx("s", noteClassName)}>{note}</span>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-md bg-secondary", className)} />;
}

export function LiveIndicator({ stale }: { stale?: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 font-mono text-[11px] tracking-widest text-muted-foreground uppercase"
      aria-live="polite"
      title="The page refreshes every 2 seconds while it is visible"
    >
      <span className="relative flex size-2">
        {!stale && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
        )}
        <span
          className={cx(
            "relative inline-flex size-2 rounded-full",
            stale ? "bg-warning" : "bg-primary",
          )}
        />
      </span>
      {stale ? "Reconnecting…" : "Live"}
    </span>
  );
}
