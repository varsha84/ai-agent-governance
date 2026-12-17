/**
 * pnpm seed: loads the sample company (F9) into the database in DATABASE_URL (as the app role).
 * SEED_DATASETS=sample-company,sample-enterprise picks other fixture folders (default: sample-company).
 * Refuses if sample agents already exist; use `pnpm reset-demo` to start over.
 */
import "./load-env";
import { closeDb } from "../lib/db";
import { importDirectory } from "../lib/directory-api";
import sampleDirectory from "../../../fixtures/sample-directory/people.json";
import { seedSampleCompany } from "../lib/seed";
import { loadDatasets } from "../lib/seed-files";
import { printInventory } from "./print-inventory";

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const started = Date.now();
  const seeded = await seedSampleCompany({ datasets: loadDatasets(process.env.SEED_DATASETS) });
  const sessions = seeded.reduce((n, a) => n + a.sessions, 0);
  console.log(
    `Seeded ${seeded.length} sample agents, ${sessions} sessions, in ${((Date.now() - started) / 1000).toFixed(1)} s:\n`,
  );
  // ADR 0020: the sample owners' made-up directory, so departments show up (source = fixture).
  const directory = await importDirectory(
    sampleDirectory.csv,
    "sample-directory/people.csv",
    "Sample data loader",
    "fixture",
  );
  console.log(
    directory.ok
      ? `Loaded the sample employee directory: ${directory.result.import.people_count} people.\n`
      : `Skipped the sample employee directory: ${directory.error}\n`,
  );
  await printInventory();
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
