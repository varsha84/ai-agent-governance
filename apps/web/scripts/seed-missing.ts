/**
 * pnpm seed-missing: loads the sample agents in SEED_DATASETS that aren't loaded yet (matched by name), so it can
 * be re-run after an interruption and run as several parts side by side (SEED_PART of SEED_PARTS, 0-based).
 * Used by the reset-demo GitHub Action, whose runners are far from the database: one process takes ~2 hours for
 * the full portfolio, several parts in parallel a fraction of that. Never deletes anything.
 */
import "./load-env";
import { closeDb } from "../lib/db";
import { importDirectory } from "../lib/directory-api";
import sampleDirectory from "../../../fixtures/sample-directory/people.json";
import { seedMissingSampleAgents } from "../lib/seed";
import { loadDatasets } from "../lib/seed-files";

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const part = Number(process.env.SEED_PART ?? 0);
  const parts = Number(process.env.SEED_PARTS ?? 1);
  if (!(parts >= 1 && part >= 0 && part < parts)) throw new Error("Bad SEED_PART / SEED_PARTS");
  const started = Date.now();
  const result = await seedMissingSampleAgents(loadDatasets(process.env.SEED_DATASETS), {
    budgetMs: 6 * 60 * 60 * 1000,
    partition: { part, parts },
  });
  console.log(
    `Part ${part + 1} of ${parts}: seeded ${result.seeded}, already loaded ${result.alreadyLoaded}, ` +
      `remaining ${result.remaining}, in ${((Date.now() - started) / 1000).toFixed(0)} s`,
  );
  if (result.remaining > 0) process.exitCode = 1;
  if (part === 0) {
    // The sample owners' directory follows the agents (ADR 0020); the newest import is the one in use.
    const directory = await importDirectory(
      sampleDirectory.csv,
      "sample-directory/people.csv",
      "Sample data loader",
      "fixture",
    );
    console.log(
      directory.ok
        ? `Loaded the sample employee directory: ${directory.result.import.people_count} people.`
        : `Skipped the sample employee directory: ${directory.error}`,
    );
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
