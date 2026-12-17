"use client";

import { useRef, useState } from "react";
import type { DirectoryImportResult, DirectoryResponse } from "@trappetarn/controls";
import { ApiError, getDirectory, uploadDirectory } from "@/lib/api-client";
import { DIRECTORY_TEMPLATE, MAX_DIRECTORY_BYTES } from "@/lib/directory";
import { fullDate } from "./format";
import { useChangedBy } from "./governance-controls";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CheckIcon, Eyebrow, PlannedBadge } from "./ui";
import { InfoNote, IntegrationTile, Modal } from "./modal";
import { usePolling } from "./use-polling";

// ---------- Employee directory (ADR 0017, ADR 0020) ----------
// Owner details (contact, department, team, manager, employment status) come from the customer's
// directory, never typed in at connect. A CSV upload is live; the directory and HR connectors are a
// design preview with a "Planned" badge and disabled actions.

type DirectoryId = "csv" | "entra" | "okta" | "google" | "hris";

type DirectoryProvider = {
  id: DirectoryId;
  name: string;
  /** Fits the picker tile without truncating. */
  short: string;
  /** Two-letter monogram for the picker tile (no vendor logos). */
  mark: string;
  live: boolean;
  kind: string;
  action: string;
  note: string;
};

const DIRECTORIES: DirectoryProvider[] = [
  {
    id: "csv",
    name: "a CSV file",
    short: "CSV file",
    mark: "CSV",
    live: true,
    kind: "Any HR or directory export",
    action: "Upload",
    note: "Export people from your HR system or directory, or fill in the template.",
  },
  {
    id: "entra",
    name: "Microsoft Entra ID",
    short: "Entra ID",
    mark: "EN",
    live: false,
    kind: "Identity directory",
    action: "Sign in with Microsoft",
    note: "A global admin grants Runa read-only consent (User.Read.All, GroupMember.Read.All). Runa never writes to your tenant.",
  },
  {
    id: "okta",
    name: "Okta",
    short: "Okta",
    mark: "OK",
    live: false,
    kind: "Identity directory",
    action: "Connect Okta",
    note: "Add Runa as an app in Okta with a read-only API scope (okta.users.read, okta.groups.read).",
  },
  {
    id: "google",
    name: "Google Workspace",
    short: "Google",
    mark: "GW",
    live: false,
    kind: "Identity directory",
    action: "Sign in with Google",
    note: "A Workspace admin approves read-only access to the Admin SDK directory (users and groups).",
  },
  {
    id: "hris",
    name: "HR system",
    short: "HR system",
    mark: "HR",
    live: false,
    kind: "Personio, HiBob, Workday, BambooHR",
    action: "Connect HR system",
    note: "Use your HR system when it, not the identity directory, is the source of truth for departments and leavers.",
  },
];

/** What Runa reads from the directory, and what each field is used for. Nothing else is read. */
const FIELD_MAP: { field: string; column: string; usedFor: string }[] = [
  {
    field: "Full name",
    column: "name (required)",
    usedFor: "Matched to the owner name typed at connect",
  },
  {
    field: "Work email and chat handle",
    column: "email, chat handle",
    usedFor: "Where Requests reach the owner (email, Slack or Teams)",
  },
  {
    field: "Department and team",
    column: "department, team",
    usedFor: "Shown on the agent page and in Requests",
  },
  {
    field: "Manager",
    column: "manager",
    usedFor: "Escalation when an owner doesn't respond, and reassignment",
  },
  {
    field: "Employment status",
    column: "status (active or left)",
    usedFor: "Leavers' agents flagged for reassignment or retirement",
  },
];

export function DirectoryConnect() {
  const [openId, setOpenId] = useState<DirectoryId | null>(null);
  const provider = DIRECTORIES.find((d) => d.id === openId) ?? null;
  // Every 15 s, not 2 s: the match count reads every agent, and a directory changes rarely.
  const status = usePolling<DirectoryResponse>(
    "directory",
    (signal) => getDirectory(true, signal),
    15_000,
  );

  return (
    <section id="directory" aria-labelledby="directory-title" className="block scroll-mt-24">
      <header className="bh">
        <h2 id="directory-title">Employee directory</h2>
        <InfoNote label="Employee directory">
          Load your employee directory once. Runa matches every agent owner to a person and shows
          their contact details, department and team, so nobody types them in at connect.
        </InfoNote>
      </header>

      {status.data && <DirectoryStatus data={status.data} />}

      <ul aria-label="Where does your employee directory come from?" className="plats">
        {DIRECTORIES.map((d) => (
          <IntegrationTile
            key={d.id}
            mark={d.mark}
            name={d.short}
            sub={d.kind}
            live={d.live}
            action={d.live ? "Upload" : "Connect"}
            onAction={() => setOpenId(d.id)}
          />
        ))}
      </ul>

      <Modal
        open={provider !== null}
        onClose={() => setOpenId(null)}
        kicker={provider?.live ? "Employee directory" : "Design preview"}
        badge={provider && !provider.live && <PlannedBadge />}
        title={provider ? (provider.live ? "Upload a CSV file" : `Connect ${provider.name}`) : ""}
      >
        {provider && (
          <>
            {provider.live ? (
              <CsvUpload available={status.data?.available ?? true} onImported={status.refresh} />
            ) : (
              <PlannedProvider provider={provider} />
            )}
            <FieldMap showColumns={provider.live} />
          </>
        )}
      </Modal>
    </section>
  );
}

function FieldMap({ showColumns }: { showColumns: boolean }) {
  return (
    <div className="mt-5 border-t border-border pt-4">
      <Eyebrow>What Runa reads, and why</Eyebrow>
      <dl className="mt-3 divide-y divide-border rounded-2xl border border-border">
        {FIELD_MAP.map((f) => (
          <div key={f.field} className="grid gap-1 px-3 py-2 sm:grid-cols-[13rem_1fr] sm:gap-3">
            <dt className="text-sm font-semibold text-foreground">
              {f.field}
              {showColumns && (
                <span className="block font-mono text-[11px] font-normal text-muted-foreground">
                  {f.column}
                </span>
              )}
            </dt>
            <dd className="text-sm text-muted-foreground">{f.usedFor}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        Runa keeps only these columns and ignores the rest, so salary, contracts, home address or
        any other HR field in an export is never stored. Owners Runa can&apos;t match show as
        &quot;Not matched&quot;.
      </p>
    </div>
  );
}

/** Which directory is in force, and which owners it doesn't cover. */
function DirectoryStatus({ data }: { data: DirectoryResponse }) {
  const upload = data.imports.find((i) => i.source === "upload");
  const sample = data.imports.find((i) => i.source === "fixture");
  if (!upload && !sample) return null;
  const unmatched = data.unmatched_owners;
  return (
    <div className="space-y-2 rounded-2xl border border-border bg-card p-4 text-sm">
      {upload && (
        <p className="text-foreground">
          <CheckIcon className="mr-1.5 inline size-4 text-primary" />
          <span className="font-semibold">
            {upload.people_count.toLocaleString("en-GB")} people
          </span>{" "}
          from {upload.file_name ?? "an upload"}, loaded by {upload.imported_by} on{" "}
          {fullDate(upload.imported_at)}.
        </p>
      )}
      <p className="text-muted-foreground">
        {data.owners_matched} owner{data.owners_matched === 1 ? "" : "s"} matched
        {unmatched.length > 0 ? ` · ${unmatched.length} not matched` : ""}.
      </p>
      {unmatched.length > 0 && (
        <details className="text-muted-foreground">
          <summary className="cursor-pointer font-semibold text-foreground">
            Owners not in the directory
          </summary>
          <p className="mt-1 text-xs">
            Check the spelling at connect, or add them to the file. Matching ignores case and
            accents.
          </p>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {unmatched.slice(0, 40).map((u) => (
              <li key={`${u.source}:${u.owner_name}`} className="truncate">
                {u.owner_name}{" "}
                <span className="text-xs">
                  ({u.agents} agent{u.agents === 1 ? "" : "s"})
                </span>
              </li>
            ))}
          </ul>
          {unmatched.length > 40 && (
            <p className="mt-1 text-xs">and {unmatched.length - 40} more.</p>
          )}
        </details>
      )}
    </div>
  );
}

function CsvUpload({ available, onImported }: { available: boolean; onImported: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DirectoryImportResult | null>(null);
  const changedBy = useChangedBy();

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([DIRECTORY_TEMPLATE], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "runa-employee-directory.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function upload() {
    setError(null);
    setResult(null);
    if (!file) {
      setError("Choose a CSV file first.");
      fileRef.current?.focus();
      return;
    }
    if (file.size > MAX_DIRECTORY_BYTES) {
      setError("The file is larger than 2 MB.");
      return;
    }
    const by = changedBy.require();
    if (!by) return;
    setBusy(true);
    try {
      const csv = await file.text();
      const r = await uploadDirectory({ csv, file_name: file.name, imported_by: by });
      setResult(r);
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      onImported();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The upload failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="text-sm text-muted-foreground">
        One row per person, with a header row. Only <span className="font-mono">name</span> is
        required. Each upload replaces the previous one; earlier uploads are kept as a record.
      </p>
      {!available && (
        <p className="mt-3 rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning-ink">
          Uploads need database migration 20261122130000_directory.sql. Ask your admin to apply it.
        </p>
      )}

      <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold text-muted-foreground">
          CSV file (up to 2 MB)
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setError(null);
            }}
            className="block w-full rounded-xl border border-border bg-background px-3 py-1.5 text-sm font-normal text-foreground file:mr-3 file:rounded-full file:border-0 file:bg-muted file:px-3 file:py-1 file:text-sm file:font-semibold file:text-foreground"
          />
        </label>
        {changedBy.field}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={upload}
          disabled={busy || !available}
          className={BUTTON_PRIMARY}
        >
          {busy ? "Uploading…" : "Upload directory"}
        </button>
        <button type="button" onClick={downloadTemplate} className={BUTTON_SECONDARY}>
          Download template
        </button>
      </div>

      <div aria-live="polite">
        {error && <p className="mt-3 text-sm text-destructive-ink">{error}</p>}
        {result && (
          <div className="mt-3 rounded-xl bg-success/10 px-3 py-2 text-sm text-foreground">
            <p>
              <CheckIcon className="mr-1.5 inline size-4 text-success-ink" />
              Loaded {result.import.people_count.toLocaleString("en-GB")} people. Departments now
              show on the Overview.
            </p>
            {result.skipped_count > 0 && (
              <details className="mt-1 text-muted-foreground">
                <summary className="cursor-pointer">
                  {result.skipped_count} row{result.skipped_count === 1 ? "" : "s"} left out
                </summary>
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {result.skipped.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function PlannedProvider({ provider }: { provider: DirectoryProvider }) {
  return (
    <>
      <p className="text-xs text-muted-foreground">{provider.kind}</p>
      <p className="mt-3 text-sm text-muted-foreground">{provider.note}</p>
      <button
        type="button"
        disabled
        title="Not connected to Runa yet"
        className="mt-3 inline-flex cursor-not-allowed items-center rounded-full border border-dashed border-muted-foreground/45 px-4 py-2 text-sm font-semibold text-muted-foreground"
      >
        {provider.action}
      </button>
      <p className="mt-3 text-xs text-muted-foreground">
        A preview of what we&apos;re building. Until then, upload a CSV export from it.
      </p>
    </>
  );
}
