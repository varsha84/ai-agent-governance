"use client";

import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon, cx } from "./ui";

export function CopyButton({
  text,
  label = "Copy",
  className,
  variant = "subtle",
}: {
  text: string;
  label?: string;
  className?: string;
  variant?: "subtle" | "primary";
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard API unavailable (e.g. plain http): fall back to a hidden textarea.
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
  };

  return (
    <button
      type="button"
      onClick={copy}
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        variant === "primary"
          ? "bg-primary px-4 py-2 text-sm text-primary-foreground transition-transform hover:-translate-y-0.5"
          : "border border-border bg-card px-2.5 py-1 text-xs text-foreground transition-colors hover:bg-muted",
        className,
      )}
    >
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </button>
  );
}
