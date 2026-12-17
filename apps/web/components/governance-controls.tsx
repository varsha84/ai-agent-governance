"use client";

/**
 * Used by the Frameworks page (policies, testing types, risk levels, action levels): every governance
 * change is evidence, so each one is signed with a name, and on/off changes use the same switch. The name is the username typed
 * at the dashboard's login prompt (ADR 0023); if that was left blank, it is asked for here and kept
 * in this browser.
 */
import { useEffect, useRef, useState } from "react";
import type { ActionLevel } from "@trappetarn/controls";
import { cx } from "./ui";

const NAME_KEY = "runa.changed_by";
const MAX_NAME = 80;

function readName(): string {
  try {
    return window.localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveName(name: string) {
  try {
    window.localStorage.setItem(NAME_KEY, name);
  } catch {
    // Private windows can refuse storage; the name then lasts for this page only.
  }
}

/** undefined while loading, null if nobody typed a username at sign-in. */
type SignedIn = string | null | undefined;

let signedInRequest: Promise<string | null> | null = null;

/** Asks the server once per page load who signed in (GET /v1/me). Failures mean "unknown". */
function fetchSignedIn(): Promise<string | null> {
  signedInRequest ??= fetch("/v1/me", { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((body: { name?: unknown } | null) =>
      typeof body?.name === "string" && body.name.trim() ? body.name.trim() : null,
    )
    .catch(() => null);
  return signedInRequest;
}

/** The name the person signed in to the dashboard with. */
export function useSignedInName(): SignedIn {
  const [name, setName] = useState<SignedIn>(undefined);
  useEffect(() => {
    let live = true;
    void fetchSignedIn().then((n) => {
      if (live) setName(n);
    });
    return () => {
      live = false;
    };
  }, []);
  return name;
}

const SIGN_IN_HINT = "Taken from the username you signed in with.";

/** The "Changes are recorded as" field. `require()` returns the name, or focuses the field and returns null. */
export function useChangedBy() {
  const signedIn = useSignedInName();
  const [missing, setMissing] = useState(false);
  // Uncontrolled: filled from this browser's storage on mount, read when a change is made.
  const ref = useRef<HTMLInputElement | null>(null);
  const attach = (el: HTMLInputElement | null) => {
    if (el && ref.current !== el) el.value = readName();
    ref.current = el;
  };
  const require = (): string | null => {
    if (signedIn) return signedIn;
    // Still asking the server (a fraction of a second after load): ignore the click.
    if (signedIn === undefined) return null;
    const name = ref.current?.value.trim() ?? "";
    if (!name) {
      setMissing(true);
      ref.current?.focus();
      return null;
    }
    return name;
  };
  if (signedIn !== null) {
    return {
      require,
      needsName: false,
      field: (
        <p className="shrink-0 text-[11.5px] text-muted-foreground" title={SIGN_IN_HINT}>
          Changes are recorded as{" "}
          <span className="font-semibold text-foreground">{signedIn ?? "…"}</span>
        </p>
      ),
    };
  }
  const field = (
    <label className="flex shrink-0 flex-col gap-1 text-[11.5px] text-muted-foreground">
      Your name (saved with every change)
      <input
        ref={attach}
        defaultValue=""
        maxLength={MAX_NAME}
        placeholder="Your name"
        onChange={(e) => {
          setMissing(false);
          saveName(e.target.value);
        }}
        aria-invalid={missing}
        aria-describedby={missing ? "name-missing" : undefined}
        className={cx(
          "w-full border-0 border-b bg-transparent px-0.5 py-1 text-sm font-normal text-foreground sm:w-56",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          missing ? "border-destructive" : "border-line",
        )}
      />
      <span className="font-normal">
        Tip: type your name as the username when you sign in and this is filled in for you.
      </span>
      {missing && (
        <span id="name-missing" className="font-normal text-destructive-ink">
          Add your name first: every change is evidence.
        </span>
      )}
    </label>
  );
  return { field, require, needsName: true };
}

/** The on/off switch from the product mockups (`.sw` in app/styles/setup.css). */
export function Switch({
  on,
  label,
  disabled,
  onClick,
}: {
  on: boolean;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="sw"
    />
  );
}

/** ADR 0043: the medium level shows as "Limited", the name of its column in Controls. */
export const LEVEL_LABEL: Record<ActionLevel, string> = {
  high: "High",
  medium: "Limited",
  low: "Low",
};

export const LEVEL_RULE: Record<ActionLevel, string> = {
  high: "A human approves each run beforehand",
  medium: "Runs on its own, reviewed afterwards",
  low: "Runs freely",
};

/** An action's level: high in the risk colour, medium in the warning colour, low muted. */
export function LevelBadge({ level, className }: { level: ActionLevel; className?: string }) {
  return (
    <span
      title={LEVEL_RULE[level]}
      className={cx(
        "st",
        level === "high" && "bad",
        level === "medium" && "wait",
        level === "low" && "mut",
        className,
      )}
    >
      {LEVEL_LABEL[level]}
    </span>
  );
}

/**
 * A button for a governance decision. Decisions are evidence, so they are signed with a name: asked
 * for inline the first time, then remembered in this browser. `confirm` adds an "Are you sure" step.
 */
export function SignedButton({
  label,
  busyLabel,
  confirm,
  onRun,
  className,
  disabled,
  title,
}: {
  label: string;
  busyLabel: string;
  /** Text of the confirmation step, for actions that are hard to undo. */
  confirm?: string;
  onRun: (name: string) => Promise<void>;
  className: string;
  disabled?: boolean;
  title?: string;
}) {
  const signedIn = useSignedInName();
  const [step, setStep] = useState<"idle" | "asking" | "busy">("idle");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const run = async (who: string) => {
    setStep("busy");
    setError(null);
    try {
      await onRun(who);
      setStep("idle");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setStep("asking");
    }
  };

  const start = () => {
    const stored = signedIn || readName().trim();
    setName(stored);
    setError(null);
    if (stored && !confirm) void run(stored);
    else setStep("asking");
  };

  if (step === "idle")
    return (
      <button type="button" onClick={start} disabled={disabled} title={title} className={className}>
        {label}
      </button>
    );

  return (
    <form
      className="flex flex-col items-stretch gap-1.5 text-left sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        const who = signedIn || name.trim();
        if (!who) {
          setError("Add your name: every decision is kept as evidence.");
          return;
        }
        if (!signedIn) saveName(who);
        void run(who);
      }}
    >
      {confirm && <p className="max-w-xs text-xs text-foreground sm:text-right">{confirm}</p>}
      <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
        {signedIn ? (
          <span className="text-xs text-muted-foreground" title={SIGN_IN_HINT}>
            as <span className="font-semibold text-foreground">{signedIn}</span>
          </span>
        ) : (
          <input
            aria-label="Your name"
            placeholder="Your name"
            value={name}
            maxLength={MAX_NAME}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            className="w-36 rounded-full border border-border bg-background px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          />
        )}
        <button type="submit" disabled={step === "busy"} className={className}>
          {step === "busy" ? busyLabel : label}
        </button>
        <button
          type="button"
          onClick={() => setStep("idle")}
          className="text-xs font-semibold text-muted-foreground hover:text-foreground"
        >
          Cancel
        </button>
      </div>
      {error && (
        <p
          role="alert"
          className="max-w-xs text-xs font-semibold text-destructive-ink sm:text-right"
        >
          {error}
        </p>
      )}
    </form>
  );
}
