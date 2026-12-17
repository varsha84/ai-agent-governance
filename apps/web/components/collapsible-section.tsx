"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cx } from "./ui";

const KEY = (id: string) => `runa.section_closed.${id}`;
const OPEN_EVENT = "runa:open-section";

/** Opens a collapsed section, for an in-page link that points at it (the hash may not change). */
export function openSection(id: string) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: id }));
}

/**
 * A page section whose body folds away behind its heading (ADR 0032). Open by default; a folded section
 * stays folded in this browser. Arriving at `#id` (an in-page link or a redirect) opens it. `action` sits
 * in the heading and only shows while the section is open.
 */
export function CollapsibleSection({
  id,
  title,
  note,
  action,
  children,
}: {
  id: string;
  title: ReactNode;
  note?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let closed = false;
    try {
      closed = window.localStorage.getItem(KEY(id)) === "1";
    } catch {
      // Storage can be blocked: the section then starts open.
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
    if (closed && window.location.hash !== `#${id}`) setOpen(false);
    const onHash = () => {
      if (window.location.hash === `#${id}`) setOpen(true);
    };
    const onOpen = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) setOpen(true);
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, [id]);

  function toggle() {
    const next = !open;
    setOpen(next);
    try {
      if (next) window.localStorage.removeItem(KEY(id));
      else window.localStorage.setItem(KEY(id), "1");
    } catch {
      // ignore
    }
  }

  return (
    <section className={cx("block sec", !open && "closed")} id={id} aria-labelledby={`${id}-h`}>
      <header className="bh">
        <h2 id={`${id}-h`}>
          <button
            type="button"
            className="sec-toggle"
            aria-expanded={open}
            aria-controls={`${id}-body`}
            onClick={toggle}
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="m4 6 4 4 4-4" />
            </svg>
            {title}
          </button>
        </h2>
        {(note || (open && action)) && (
          <span className="bh-note flex items-center gap-3">
            {note}
            {open && action}
          </span>
        )}
      </header>
      <div id={`${id}-body`} className="block" hidden={!open}>
        {children}
      </div>
    </section>
  );
}
