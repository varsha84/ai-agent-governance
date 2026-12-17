"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CrossIcon, Eyebrow, InfoIcon, PlannedBadge, cx } from "./ui";

/**
 * A centred popup built on the native <dialog>: Escape and the backdrop close it, focus is trapped
 * while it's open and returns to the button that opened it.
 */
export function Modal({
  open,
  onClose,
  kicker,
  title,
  badge,
  children,
}: {
  open: boolean;
  onClose: () => void;
  kicker?: ReactNode;
  title: ReactNode;
  /** Shown beside the kicker, e.g. a Live tag or a Planned badge. */
  badge?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        // Clicking the backdrop (the dialog element itself, outside the panel) closes it.
        if (e.target === e.currentTarget) onClose();
      }}
      aria-labelledby={titleId}
      className="m-auto max-h-[88vh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-3xl border border-border bg-card p-0 text-foreground shadow-soft backdrop:bg-black/40"
    >
      {open && (
        <div className="p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              {(kicker || badge) && (
                <div className="flex flex-wrap items-center gap-2">
                  {kicker && <Eyebrow>{kicker}</Eyebrow>}
                  {badge}
                </div>
              )}
              <h2 id={titleId} className="mt-2 font-serif text-2xl font-light tracking-tight">
                {title}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-full p-1.5 text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
            >
              <CrossIcon className="size-4" />
            </button>
          </div>
          <div className="mt-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}

/**
 * A tile in a row of integrations: monogram, name, one line, and an action. Live integrations get a
 * Connect button; planned ones get a Planned badge, which opens the design preview.
 */
export function IntegrationTile({
  mark,
  name,
  sub,
  live,
  action = "Connect",
  onAction,
}: {
  mark: string;
  name: string;
  sub: string;
  live: boolean;
  action?: string;
  onAction: () => void;
}) {
  return (
    <li className={live ? "plat live" : "plat"}>
      <span className="mk" aria-hidden>
        {mark}
      </span>
      <span className="min-w-0">
        <span className="pn block truncate">{name}</span>
        <span className="pt block truncate">{sub}</span>
      </span>
      {live ? (
        <button
          type="button"
          onClick={onAction}
          aria-haspopup="dialog"
          aria-label={`${action}: ${name}`}
          className="plat-btn rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {action}
        </button>
      ) : (
        <button
          type="button"
          onClick={onAction}
          aria-haspopup="dialog"
          aria-label={`Planned: ${name}. See the preview`}
          title="Planned: see a preview"
          className="plat-btn rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <PlannedBadge />
        </button>
      )}
    </li>
  );
}

/**
 * An "Info" button for a section header that shows a short note underneath it. Escape or a click
 * outside closes it.
 */
export function InfoNote({
  label,
  children,
  compact = false,
}: {
  label: string;
  children: ReactNode;
  /** Icon only, with the note opening to the right: for use beside a page title. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrap} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Info: ${label}`}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <InfoIcon className={compact ? "size-5" : "size-4"} />
        {!compact && "Info"}
      </button>
      {open && (
        <div
          id={panelId}
          role="note"
          className={cx(
            "absolute top-full z-20 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-card p-4 text-sm leading-relaxed text-muted-foreground shadow-soft",
            compact ? "left-0" : "right-0",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}
