/** Reads fixture datasets from disk (scripts and tests only; the deployed app bundles what it needs). */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { SampleDataset } from "./seed";

export const DEFAULT_DATASET = path.resolve(
  __dirname,
  "../../../fixtures/sample-company/agents.json",
);

export function loadDataset(file = DEFAULT_DATASET): SampleDataset {
  return JSON.parse(readFileSync(file, "utf8")) as SampleDataset;
}

/**
 * Datasets by folder name under fixtures/ (e.g. "sample-company,sample-enterprise"), as read from
 * SEED_DATASETS. Empty means the default sample company.
 */
export function loadDatasets(names = ""): SampleDataset[] {
  const list = names
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  if (list.length === 0) return [loadDataset()];
  return list.map((n) => {
    if (!/^[a-z0-9-]+$/.test(n)) throw new Error(`Bad dataset name: ${n}`);
    return loadDataset(path.resolve(__dirname, `../../../fixtures/${n}/agents.json`));
  });
}
