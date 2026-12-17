/** ADR 0020: what GET and POST /v1/directory answer. */
import type { DirectoryImportResult, DirectoryResponse } from "@trappetarn/controls";
import { parseDirectoryCsv } from "./directory";
import { agentList, directorySourceOf } from "./read-model";
import { directoryAvailable, insertDirectoryImport, isMissingMigration } from "./repository";

/** GET /v1/directory: the directories in force and which agent owners they don't cover. */
export async function directoryStatus(includeFixtures: boolean): Promise<DirectoryResponse> {
  const available = await directoryAvailable();
  const list = await agentList(includeFixtures);
  const loaded = new Set(list.directories.map((d) => d.source));
  const matched = new Set<string>();
  const unmatched = new Map<
    string,
    { owner_name: string; agents: number; source: "upload" | "fixture" }
  >();
  for (const a of list.agents) {
    const source = directorySourceOf(a);
    if (!a.owner_name || !loaded.has(source)) continue;
    if (a.owner_directory) {
      matched.add(`${source}:${a.owner_directory.full_name}`);
      continue;
    }
    const key = `${source}:${a.owner_name}`;
    const u = unmatched.get(key) ?? { owner_name: a.owner_name, agents: 0, source };
    u.agents += 1;
    unmatched.set(key, u);
  }
  return {
    available,
    imports: list.directories,
    unmatched_owners: [...unmatched.values()].sort(
      (a, b) => b.agents - a.agents || a.owner_name.localeCompare(b.owner_name),
    ),
    owners_matched: matched.size,
  };
}

export type ImportOutcome =
  { ok: true; result: DirectoryImportResult } | { ok: false; status: number; error: string };

/** POST /v1/directory (and the sample loader): parses the CSV and stores it as the directory in force. */
export async function importDirectory(
  csv: string,
  fileName: string | null,
  by: string,
  source: "upload" | "fixture",
): Promise<ImportOutcome> {
  const parsed = parseDirectoryCsv(csv);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  try {
    const imp = await insertDirectoryImport(source, fileName, by, parsed.people);
    return {
      ok: true,
      result: { import: imp, skipped: parsed.skipped, skipped_count: parsed.skippedCount },
    };
  } catch (err) {
    if (isMissingMigration(err))
      return {
        ok: false,
        status: 503,
        error:
          "This needs database migration 20261122130000_directory.sql. Ask your admin to apply it.",
      };
    throw err;
  }
}
