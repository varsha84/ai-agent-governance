/** Scripts read `.env` from apps/web or the repo root (gitignored); variables already set win. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

for (const file of [path.resolve(__dirname, "../.env"), path.resolve(__dirname, "../../../.env")]) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || process.env[m[1]!] !== undefined) continue;
    process.env[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, "$2");
  }
}

// The seed replays all sample agents at once; give each its own connection.
process.env.DATABASE_POOL_MAX ??= "10";
