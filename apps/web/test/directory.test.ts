/** ADR 0020: parsing a directory CSV and matching owners. Pure. */
import { describe, expect, it } from "vitest";
import {
  DIRECTORY_TEMPLATE,
  indexDirectory,
  matchOwner,
  nameKey,
  parseCsv,
  parseDirectoryCsv,
} from "@/lib/directory";
import { directorySourceOf } from "@/lib/read-model";
import sample from "../../../fixtures/sample-directory/people.json";

describe("parseCsv", () => {
  it("reads quoted fields, doubled quotes, CRLF and a byte-order mark", () => {
    expect(parseCsv('﻿name,note\r\n"Berg, Ida","said ""hi"""\r\n\r\nOla,\n')).toEqual([
      ["name", "note"],
      ["Berg, Ida", 'said "hi"'],
      ["Ola", ""],
    ]);
  });

  it("detects semicolon-separated files from European spreadsheets", () => {
    expect(parseCsv("name;department\nIda Berg;Finance")).toEqual([
      ["name", "department"],
      ["Ida Berg", "Finance"],
    ]);
  });

  it("keeps a newline inside quotes", () => {
    expect(parseCsv('name,address\nIda,"Street 1\nOslo"')[1]).toEqual(["Ida", "Street 1\nOslo"]);
  });
});

describe("parseDirectoryCsv", () => {
  it("maps common header names and keeps only the columns Runa uses", () => {
    const r = parseDirectoryCsv(
      "Display Name,Work Email,Slack handle,Dept,Team,Reports To,Employment Status,Salary,Home address\n" +
        "Ida Berg,IDA.BERG@acme.example,@ida,Finance,AP,Ola Hansen,Active,900000,Secret street 1\n" +
        "Ola Hansen,ola@acme.example,,Finance,,,terminated,1,x\n",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.people).toEqual([
      {
        full_name: "Ida Berg",
        email: "ida.berg@acme.example",
        chat_handle: "@ida",
        department: "Finance",
        team: "AP",
        manager_name: "Ola Hansen",
        employment_status: "active",
      },
      {
        full_name: "Ola Hansen",
        email: "ola@acme.example",
        chat_handle: null,
        department: "Finance",
        team: null,
        manager_name: null,
        employment_status: "left",
      },
    ]);
    // Salary and address never make it into what is stored.
    expect(JSON.stringify(r.people)).not.toMatch(/900000|Secret/);
  });

  it("skips rows without a name and repeated names, and says which", () => {
    const r = parseDirectoryCsv(
      "name,department\nIda Berg,Finance\n,Sales\nida  berg,IT\nOla,IT\n",
    );
    expect(r.ok && r.people.map((p) => p.full_name)).toEqual(["Ida Berg", "Ola"]);
    expect(r.ok && r.skipped).toEqual(["Row 3: no name", "Row 4: ida berg is already in the file"]);
    expect(r.ok && r.skippedCount).toBe(2);
  });

  it("drops an email that isn't one, and treats a missing status as active", () => {
    const r = parseDirectoryCsv("name,email\nIda,not an email\n");
    expect(r.ok && r.people[0]).toMatchObject({ email: null, employment_status: "active" });
  });

  it("refuses a file without a name column, or with no named rows", () => {
    expect(parseDirectoryCsv("email,department\na@b.example,IT")).toMatchObject({ ok: false });
    expect(parseDirectoryCsv("name,department\n,IT")).toMatchObject({
      ok: false,
      error: "No row in the file has a name.",
    });
    expect(parseDirectoryCsv("")).toMatchObject({ ok: false, error: "The file is empty." });
  });

  it("reads the template the Connect page offers, and the sample directory", () => {
    const t = parseDirectoryCsv(DIRECTORY_TEMPLATE);
    expect(t.ok && t.people[0]).toMatchObject({ department: "Finance", team: "Accounts Payable" });
    const s = parseDirectoryCsv(sample.csv);
    expect(s.ok && s.skippedCount).toBe(0);
    expect(s.ok && s.people.length).toBeGreaterThan(200);
    expect(s.ok && s.people.every((p) => p.email?.endsWith(".example"))).toBe(true);
  });
});

describe("matching owners", () => {
  const index = indexDirectory([
    {
      full_name: "Åse Sørensen",
      email: "ase@acme.example",
      chat_handle: null,
      department: "Legal",
      team: null,
      manager_name: null,
      employment_status: "active",
    },
  ]);

  it("ignores case, accents and extra spaces", () => {
    expect(nameKey("  ÅSE   Sørensen ")).toBe("ase sorensen");
    expect(matchOwner("ase sorensen", index)?.department).toBe("Legal");
  });

  it("matches an owner given as an email address", () => {
    expect(matchOwner("ASE@acme.example", index)?.full_name).toBe("Åse Sørensen");
  });

  it("is null for an unknown owner, no owner, or no directory", () => {
    expect(matchOwner("Somebody Else", index)).toBeNull();
    expect(matchOwner(null, index)).toBeNull();
    expect(matchOwner("Åse Sørensen", null)).toBeNull();
  });

  it("matches sample agents only against the sample directory", () => {
    expect(directorySourceOf({ source: "fixture" })).toBe("fixture");
    expect(directorySourceOf({ source: "hooks" })).toBe("upload");
    expect(directorySourceOf({ source: "api" })).toBe("upload");
  });
});
