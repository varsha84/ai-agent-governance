"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";
import { USE_MOCKS } from "@/lib/api-client";
import { cx } from "./ui";

/** The Runa mark, as on the website: a single carved rune stroke (the permanent record). */
export function RuneMark({ className = "size-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M11 5v22" />
      <path d="M11 6l10 6-10 6" />
      <path d="M15 18l7 9" />
    </svg>
  );
}

/** The Runa wordmark, as on the website: the rune mark, then RUNA in a light, spaced serif. */
export function Wordmark({ size = "md" }: { size?: "sm" | "md" }) {
  const small = size === "sm";
  return (
    <span className="inline-flex items-center gap-2 text-foreground">
      <RuneMark className={cx("text-primary", small ? "size-4" : "size-5")} />
      <span
        className={cx(
          "font-serif font-light tracking-[0.28em]",
          small ? "text-sm" : "text-[1.35rem] leading-none",
        )}
      >
        RUNA
      </span>
    </span>
  );
}

// ---------- Nav icons (18px, as in the product mockup) ----------

const navIcon = (path: ReactNode) =>
  function NavIcon({ className = "size-[18px]" }: { className?: string }) {
    return (
      <svg
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden
      >
        {path}
      </svg>
    );
  };

const OverviewIcon = navIcon(
  <>
    <circle cx="9" cy="9" r="6.5" />
    <path d="M9 2.5V9l4.5 4.5" />
  </>,
);
const SecurityIcon = navIcon(
  <path d="M9 1.8 3 4v4.6c0 3.6 2.6 6.4 6 7.6 3.4-1.2 6-4 6-7.6V4L9 1.8Z" />,
);
const LifecycleIcon = navIcon(
  <>
    <path d="M14.5 6.5A6 6 0 0 0 3.6 6" />
    <path d="M3.5 11.5A6 6 0 0 0 14.4 12" />
    <path d="M14.8 3v3.6h-3.6M3.2 15v-3.6h3.6" />
  </>,
);
const AgentsIcon = navIcon(
  <>
    <circle cx="9" cy="6.5" r="3" />
    <path d="M3 16c.8-3 3.2-4.5 6-4.5s5.2 1.5 6 4.5" />
  </>,
);
const TasksIcon = navIcon(
  <>
    <path d="M3 7v4h2.5L11 14.5v-11L5.5 7H3Z" />
    <path d="M13.5 6.5a3.5 3.5 0 0 1 0 5" />
  </>,
);
const FrameworksIcon = navIcon(
  <>
    <path d="M2.5 6 9 2.5 15.5 6 9 9.5 2.5 6Z" />
    <path d="m2.5 9.5 6.5 3.5 6.5-3.5M2.5 13 9 16.5 15.5 13" />
  </>,
);
const IntegrationsIcon = navIcon(
  <>
    <rect x="2.5" y="2.5" width="5" height="5" rx="1" />
    <rect x="10.5" y="2.5" width="5" height="5" rx="1" />
    <rect x="2.5" y="10.5" width="5" height="5" rx="1" />
    <path d="M13 10.5v5M10.5 13h5" />
  </>,
);
const RoadmapIcon = navIcon(
  <>
    <path d="M2.5 4.5 7 2.5l4 2 4.5-2v11l-4.5 2-4-2-4.5 2z" />
    <path d="M7 2.5v11M11 4.5v11" />
  </>,
);
const SettingsIcon = navIcon(
  <>
    <path d="M3 5h6M13 5h2M3 13h2M9 13h6" />
    <circle cx="11" cy="5" r="2" />
    <circle cx="7" cy="13" r="2" />
  </>,
);
const EvidenceIcon = navIcon(
  <>
    <path d="M4 2.5h7l3 3v10H4z" />
    <path d="M7 9h5M7 12h5" />
  </>,
);
const ManagementIcon = navIcon(
  <>
    <rect x="2.5" y="2.5" width="13" height="13" rx="1.5" />
    <path d="M5.5 12.5v-2M9 12.5v-5M12.5 12.5v-3.5" />
  </>,
);

// ---------- Navigation ----------

type NavItem = {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  match: (pathname: string) => boolean;
};

/**
 * The tabs (ADR 0022, after the product mockups): the estate first, a single agent last.
 * Setup (shown first): frameworks (with checks and risk levels, ADR 0032), connections, admin settings
 * (ADR 0028). Monitor: overview, security, lifecycle, agents, open employee tasks (ADR 0042, renamed ADR 0052). Report (last):
 * the evidence report and the management report, both printable pages outside the app frame. The
 * roadmap (ADR 0025) is a "See our roadmap" link at the foot of the rail.
 */
export const SETUP_NAV: NavItem[] = [
  {
    href: "/policies",
    label: "Agent standards",
    icon: FrameworksIcon,
    match: (p) => p.startsWith("/policies"),
  },
  {
    href: "/connect",
    label: "Connections",
    icon: IntegrationsIcon,
    match: (p) => p.startsWith("/connect"),
  },
  {
    href: "/settings",
    label: "Admin settings",
    icon: SettingsIcon,
    match: (p) => p.startsWith("/settings"),
  },
];

/** Monitor: the day-to-day work (ADR 0042, order and names from ADR 0046). */
export const NAV: NavItem[] = [
  {
    href: "/",
    label: "Overview",
    icon: OverviewIcon,
    match: (p) => p === "/",
  },
  {
    href: "/compliance-check",
    label: "Compliance Check",
    icon: SecurityIcon,
    match: (p) => p.startsWith("/compliance-check"),
  },
  {
    href: "/agents",
    label: "Agent portfolio",
    icon: AgentsIcon,
    match: (p) => p.startsWith("/agents"),
  },
  {
    href: "/lifecycle",
    label: "Lifecycle manager",
    icon: LifecycleIcon,
    match: (p) => p.startsWith("/lifecycle"),
  },
  {
    href: "/requests",
    label: "Open employee tasks",
    icon: TasksIcon,
    match: (p) => p.startsWith("/requests"),
  },
];

/** Both reports open as their own printable pages, so neither is ever the current tab. */
export const REPORT_NAV: NavItem[] = [
  {
    href: "/report",
    label: "Evidence report",
    icon: EvidenceIcon,
    match: () => false,
  },
  {
    href: "/report/management",
    label: "Management report",
    icon: ManagementIcon,
    match: () => false,
  },
];

const OTHER_PAGES: { match: (p: string) => boolean; label: string }[] = [
  {
    match: (p) => p.startsWith("/roadmap"),
    label: "Roadmap",
  },
  {
    match: (p) => p.startsWith("/about"),
    label: "About Runa",
  },
];

function pageFor(pathname: string | null): { label: string } {
  if (!pathname) return { label: "Runa" };
  const item =
    [...NAV, ...SETUP_NAV].find((i) => i.match(pathname)) ??
    OTHER_PAGES.find((i) => i.match(pathname));
  return item ?? { label: "Page not found" };
}

// ---------- Crumb: a page can name itself (an agent page names the agent) ----------

let crumbName: string | null = null;
const crumbListeners = new Set<() => void>();
function setCrumbName(name: string | null) {
  crumbName = name;
  crumbListeners.forEach((l) => l());
}
function useCrumbName() {
  return useSyncExternalStore(
    (l) => {
      crumbListeners.add(l);
      return () => crumbListeners.delete(l);
    },
    () => crumbName,
    () => null,
  );
}

/** Rendered by a detail page to put its own name in the breadcrumb. */
export function PageCrumb({ name }: { name: string }) {
  useEffect(() => {
    setCrumbName(name);
    return () => setCrumbName(null);
  }, [name]);
  return null;
}

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const FOLD_KEY = "runa.rail_folded";

function useFolded(): [boolean, (v: boolean) => void] {
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
      if (window.localStorage.getItem(FOLD_KEY) === "1") setFolded(true);
    } catch {
      // Storage can be blocked: the rail then starts unfolded.
    }
  }, []);
  const set = (v: boolean) => {
    setFolded(v);
    try {
      window.localStorage.setItem(FOLD_KEY, v ? "1" : "0");
    } catch {
      // ignore
    }
  };
  return [folded, set];
}

function NavList({
  items,
  pathname,
  label,
}: {
  items: NavItem[];
  pathname: string | null;
  label: string;
}) {
  return (
    <nav aria-label={label} className="rail-nav">
      <ul>
        {items.map((item) => {
          const active = pathname !== null && item.match(pathname);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                title={item.label}
                className={FOCUS}
              >
                <Icon />
                <span className="rail-label">{item.label}</span>
                <span className="rail-ct n" />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Both nav lists. On phones they share one horizontally scrolling tab row, and the active tab is
 * scrolled into view so it is never cut off at the edge.
 */
function RailNavs({ pathname, children }: { pathname: string | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = ref.current;
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const active = row.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!active) return;
    const a = active.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (a.left < r.left || a.right > r.right)
      row.scrollLeft += a.left - r.left - (r.width - a.width) / 2;
  }, [pathname]);
  return (
    <div ref={ref} className="rail-navs">
      {children}
    </div>
  );
}

function Rail({
  pathname,
  folded,
  onFold,
}: {
  pathname: string | null;
  folded: boolean;
  onFold: () => void;
}) {
  const onRoadmap = pathname?.startsWith("/roadmap") ? "page" : undefined;
  return (
    <aside className="rail" aria-label="Main navigation">
      <div className="rail-top">
        <Link href="/" className={cx("rail-mark rounded-lg", FOCUS)} aria-label="Runa overview">
          <RuneMark className="size-[18px] text-primary" />
          <span>RUNA</span>
        </Link>
        {/* Phones only: the rail foot (with the roadmap) is hidden there. */}
        <Link href="/roadmap" className={cx("rail-report", FOCUS)} aria-current={onRoadmap}>
          <RoadmapIcon className="size-4" />
          Roadmap
        </Link>
        <button
          type="button"
          className={cx("rail-fold", FOCUS)}
          onClick={onFold}
          aria-expanded={!folded}
          aria-label={folded ? "Expand navigation" : "Collapse navigation"}
          title={folded ? "Expand navigation" : "Collapse navigation"}
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
            <path d="M10 3 5 8l5 5" />
          </svg>
        </button>
      </div>
      <RailNavs pathname={pathname}>
        <div className="rail-navlab">Setup</div>
        <NavList items={SETUP_NAV} pathname={pathname} label="Setup" />
        <div className="rail-navlab">Monitor</div>
        <NavList items={NAV} pathname={pathname} label="Monitor" />
        <div className="rail-navlab">Report</div>
        <NavList items={REPORT_NAV} pathname={pathname} label="Report" />
      </RailNavs>
      <div className="rail-foot">
        <Link
          href="/roadmap"
          className={cx("rail-foot-link", FOCUS)}
          title="See our roadmap"
          aria-current={onRoadmap}
        >
          <RoadmapIcon className="size-4" />
          <span className="rail-label">See our roadmap</span>
        </Link>
        {USE_MOCKS && (
          <span
            className="self-start font-mono text-[10px] tracking-[0.14em] text-warning-ink uppercase"
            title="NEXT_PUBLIC_USE_MOCKS=1: data comes from lib/mock-data.ts, not the API"
          >
            Mock API
          </span>
        )}
      </div>
    </aside>
  );
}

function TopBar({ pathname }: { pathname: string | null }) {
  const crumb = useCrumbName();
  const page = pageFor(pathname);
  const onAgent = pathname?.startsWith("/agents/");
  return (
    <div className="topbar">
      <div className="crumb">
        {onAgent ? (
          <>
            <Link href="/agents" className="hover:text-foreground">
              Agent portfolio
            </Link>{" "}
            / <b>{crumb ?? "Agent"}</b>
          </>
        ) : (
          <>
            Runa / <b>{page.label}</b>
          </>
        )}
      </div>
    </div>
  );
}

/** The pathname is request data under Cache Components, so it streams in behind Suspense. */
function PathReader({ render }: { render: (pathname: string | null) => ReactNode }) {
  return render(usePathname());
}
function WithPath({ render }: { render: (pathname: string | null) => ReactNode }) {
  return (
    <Suspense fallback={render(null)}>
      <PathReader render={render} />
    </Suspense>
  );
}

/**
 * The app frame from the product mockups: a folding left rail that names the area you're in, then a
 * breadcrumb over an open page. On phones the rail becomes a top bar with a tab row.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [folded, setFolded] = useFolded();
  return (
    <div className={cx("shell", folded && "folded")}>
      <WithPath
        render={(pathname) => (
          <Rail pathname={pathname} folded={folded} onFold={() => setFolded(!folded)} />
        )}
      />
      <div className="canvas">
        <WithPath render={(pathname) => <TopBar pathname={pathname} />} />
        {children}
      </div>
    </div>
  );
}
