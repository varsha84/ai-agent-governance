"use client";

import type { ReactNode } from "react";
import { InfoNote } from "./modal";

/**
 * The top of every dashboard page (ADR 0027): the page's name, an info bubble that says what the
 * page is for, and the page's controls on the right. No slogans, no paragraph under the title.
 */
export function PageHead({
  title,
  info,
  live,
  action,
  children,
}: {
  title: string;
  info?: ReactNode;
  /** A LiveIndicator, when the page polls. */
  live?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="phead">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="ptitle">{title}</h1>
          {info && (
            <InfoNote label={title} compact>
              {info}
            </InfoNote>
          )}
          {live}
        </div>
        {children}
      </div>
      {action && <div className="flex flex-wrap items-center gap-3">{action}</div>}
    </div>
  );
}
