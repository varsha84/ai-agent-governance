/**
 * ADR 0020: parsing an employee directory CSV and matching agent owners to people in it. Pure
 * functions only; storage is in repository.ts.
 */
import type { DirectoryPersonView, EmploymentStatus } from "@trappetarn/controls";

export const MAX_DIRECTORY_BYTES = 2 * 1024 * 1024;
export const MAX_DIRECTORY_ROWS = 20_000;
const MAX_FIELD = 200;
const MAX_SKIPPED_LISTED = 20;

/**
 * Lower-cases, removes accents and collapses spaces, so "Åse  Nordmann" matches "ase nordmann".
 * Owner names typed at connect are free text, so this is how loose matching gets.
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ø/gi, "o")
    .replace(/æ/gi, "ae")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}@.\-' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas or semicolons, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  // Spreadsheets in many European locales save with semicolons.
  const delimiter =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

type Column = keyof DirectoryPersonView;

/** Header names we recognise, after lower-casing and dropping spaces, dashes and underscores. */
const HEADERS: Record<string, Column> = {
  name: "full_name",
  fullname: "full_name",
  displayname: "full_name",
  employee: "full_name",
  employeename: "full_name",
  email: "email",
  workemail: "email",
  mail: "email",
  emailaddress: "email",
  userprincipalname: "email",
  upn: "email",
  chat: "chat_handle",
  chathandle: "chat_handle",
  slack: "chat_handle",
  slackhandle: "chat_handle",
  teams: "chat_handle",
  teamshandle: "chat_handle",
  department: "department",
  dept: "department",
  division: "department",
  team: "team",
  group: "team",
  manager: "manager_name",
  managername: "manager_name",
  reportsto: "manager_name",
  status: "employment_status",
  employmentstatus: "employment_status",
  accountenabled: "employment_status",
};

const LEFT = new Set([
  "left",
  "leaver",
  "terminated",
  "inactive",
  "disabled",
  "former",
  "offboarded",
  "false",
  "no",
]);

function employmentStatus(raw: string): EmploymentStatus {
  return LEFT.has(raw.trim().toLowerCase()) ? "left" : "active";
}

function clean(value: string | undefined): string | null {
  const v = (value ?? "").replace(/\s+/g, " ").trim();
  return v ? v.slice(0, MAX_FIELD) : null;
}

export type ParsedDirectory =
  | { ok: true; people: DirectoryPersonView[]; skipped: string[]; skippedCount: number }
  | { ok: false; error: string };

/**
 * Reads a directory CSV. A name column is required; every other column is optional and unknown
 * columns are ignored, so an HR export can be uploaded as it is without leaking extra fields: only
 * the recognised columns are kept. A name that appears twice keeps its first row.
 */
export function parseDirectoryCsv(text: string): ParsedDirectory {
  const rows = parseCsv(text);
  if (rows.length === 0) return { ok: false, error: "The file is empty." };
  const header = rows[0].map((h) => HEADERS[h.toLowerCase().replace(/[\s_\-]/g, "")]);
  if (!header.includes("full_name"))
    return {
      ok: false,
      error:
        'The first row must name the columns, and one must be "name" (or "full name" or "display name").',
    };
  if (rows.length - 1 > MAX_DIRECTORY_ROWS)
    return { ok: false, error: `The file has more than ${MAX_DIRECTORY_ROWS} people.` };

  const people: DirectoryPersonView[] = [];
  const seen = new Set<string>();
  const skipped: string[] = [];
  let skippedCount = 0;
  const skip = (reason: string) => {
    skippedCount += 1;
    if (skipped.length < MAX_SKIPPED_LISTED) skipped.push(reason);
  };

  for (let i = 1; i < rows.length; i++) {
    const get = (col: Column) => {
      const idx = header.indexOf(col);
      return idx < 0 ? undefined : rows[i][idx];
    };
    const fullName = clean(get("full_name"));
    const rowNo = i + 1;
    if (!fullName) {
      skip(`Row ${rowNo}: no name`);
      continue;
    }
    const key = nameKey(fullName);
    if (seen.has(key)) {
      skip(`Row ${rowNo}: ${fullName} is already in the file`);
      continue;
    }
    seen.add(key);
    const email = clean(get("email"));
    const status = get("employment_status");
    people.push({
      full_name: fullName,
      email: email && /^[^\s@]+@[^\s@]+$/.test(email) ? email.toLowerCase() : null,
      chat_handle: clean(get("chat_handle")),
      department: clean(get("department")),
      team: clean(get("team")),
      manager_name: clean(get("manager_name")),
      employment_status: status === undefined ? "active" : employmentStatus(status),
    });
  }
  if (people.length === 0) return { ok: false, error: "No row in the file has a name." };
  return { ok: true, people, skipped, skippedCount };
}

/**
 * Finds the directory person for an owner name typed at connect: by name, or by email when the
 * owner was given as an email address. Null when nobody matches ("Not matched").
 */
export function matchOwner(
  ownerName: string | null,
  index: DirectoryIndex | null,
): DirectoryPersonView | null {
  if (!ownerName || !index) return null;
  const trimmed = ownerName.trim();
  if (trimmed.includes("@")) return index.byEmail.get(trimmed.toLowerCase()) ?? null;
  return index.byName.get(nameKey(trimmed)) ?? null;
}

export type DirectoryIndex = {
  byName: Map<string, DirectoryPersonView>;
  byEmail: Map<string, DirectoryPersonView>;
};

export function indexDirectory(people: DirectoryPersonView[]): DirectoryIndex {
  const byName = new Map<string, DirectoryPersonView>();
  const byEmail = new Map<string, DirectoryPersonView>();
  for (const p of people) {
    const k = nameKey(p.full_name);
    if (!byName.has(k)) byName.set(k, p);
    if (p.email && !byEmail.has(p.email)) byEmail.set(p.email, p);
  }
  return { byName, byEmail };
}

/** The header row of the template the Connect page offers. */
export const DIRECTORY_TEMPLATE =
  "name,email,chat handle,department,team,manager,status\n" +
  "Kari Nordmann,kari.nordmann@yourcompany.example,@kari,Finance,Accounts Payable,Ola Hansen,active\n";
