/**
 * pnpm reset-demo: back to the demo's starting state (SC-D3) in one step.
 *   1. Deletes every sample agent (source = fixture) and, if asked, the agents of our own demo team
 *      (`--team <label>`, repeatable, or DEMO_TEAM_LABELS=a,b), with all their rows. Other teams'
 *      agents are never touched.
 *   2. Seeds the sample company again, or the fixture folders in SEED_DATASETS (as `pnpm seed` does),
 *      and loads the sample employee directory.
 * Needs DEMO_RESET_ALLOWED=1, plus DATABASE_MIGRATION_URL (the owner role: the app role can't delete
 * append-only rows) and DATABASE_URL. `--dry-run` only lists what would be deleted; `--delete-only` deletes
 * without seeding (then load with `pnpm seed-missing`).
 */
import "./load-env";
import { closeDb } from "../lib/db";
import { importDirectory } from "../lib/directory-api";
import sampleDirectory from "../../../fixtures/sample-directory/people.json";
import { deleteDemoAgents, seedSampleCompany } from "../lib/seed";
import { loadDatasets } from "../lib/seed-files";
import { printInventory } from "./print-inventory";

function teamLabels(argv: string[]): string[] {
  const labels: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--team" && argv[i + 1]) labels.push(argv[++i]!);
  }
  for (const l of (process.env.DEMO_TEAM_LABELS ?? "").split(",")) {
    if (l.trim()) labels.push(l.trim());
  }
  return labels;
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes("--dry-run");
  const ownerUrl = process.env.DATABASE_MIGRATION_URL;
  if (!ownerUrl || !process.env.DATABASE_URL) {
    throw new Error("DATABASE_MIGRATION_URL and DATABASE_URL must both be set");
  }
  const started = Date.now();
  const plan = await deleteDemoAgents(ownerUrl, teamLabels(argv), { dryRun });
  console.log(
    `${dryRun ? "Would delete" : "Deleted"} ${plan.sampleAgents} sample agents and ` +
      `${plan.demoTeamAgents.length} demo-team agents. Kept ${plan.keptAgents} other agents.`,
  );
  for (const a of plan.demoTeamAgents) console.log(`  - ${a.name} (team ${a.team_label})`);
  if (dryRun || argv.includes("--delete-only")) return;

  const seeded = await seedSampleCompany({ datasets: loadDatasets(process.env.SEED_DATASETS) });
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
  console.log(
    `Reset done in ${((Date.now() - started) / 1000).toFixed(1)} s: ${seeded.length} sample agents seeded.\n`,
  );
  await printInventory();
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
