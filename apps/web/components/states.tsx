"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ApiError } from "@/lib/api-client";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, PlugIcon, ShieldIcon } from "./ui";

export function StateBox({
  title,
  children,
  action,
  icon,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
      {icon && (
        <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-secondary text-primary">
          {icon}
        </div>
      )}
      <h2 className="text-base font-extrabold tracking-tight text-foreground">{title}</h2>
      {children && <div className="mt-1 max-w-md text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const status = error instanceof ApiError ? error.status : -1;
  if (status === 401 || status === 403) {
    return (
      <StateBox
        title="Sign in required"
        icon={<ShieldIcon className="size-5" />}
        action={
          <button type="button" onClick={() => window.location.reload()} className={BUTTON_PRIMARY}>
            Sign in
          </button>
        }
      >
        The dashboard is password-protected. Reload the page and enter the team password when your
        browser asks.
      </StateBox>
    );
  }
  if (status === 404) {
    return (
      <StateBox
        title="Agent not found"
        action={
          <Link href="/agents" className="text-sm font-semibold text-primary hover:underline">
            Back to all agents
          </Link>
        }
      >
        It may have been removed, or the link is wrong.
      </StateBox>
    );
  }
  return (
    <StateBox
      title="Couldn't reach Runa"
      action={
        onRetry && (
          <button type="button" onClick={onRetry} className={BUTTON_SECONDARY}>
            Try again
          </button>
        )
      }
    >
      {status > 0 ? `The server answered with ${status}.` : "The network request failed."} We keep
      retrying every few seconds.
    </StateBox>
  );
}

export function NoAgentsState() {
  return (
    <StateBox
      title="No agents connected yet"
      icon={<PlugIcon className="size-5" />}
      action={
        <Link href="/connect" className={BUTTON_PRIMARY}>
          Connect your first agent
        </Link>
      }
    >
      Paste one sentence into Claude Code in an agent&apos;s folder and it shows up here, screened
      against company policy.
    </StateBox>
  );
}
