import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

// API tests need a throwaway Postgres: `scripts/db-test.sh start` prints DATABASE_URL.
// Export it, or put it in .env.test (apps/web or repo root; gitignored). Never the deployed database.
// Variables already set in the environment win. Without DATABASE_URL, the DB tests are skipped.
for (const file of [
  path.join(import.meta.dirname, ".env.test"),
  path.join(import.meta.dirname, "../../.env.test"),
]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

if (!process.env.DATABASE_URL) {
  console.warn(
    "\n[apps/web] DATABASE_URL is not set: the API tests that need Postgres are SKIPPED.\n" +
      "  Run `scripts/db-test.sh start` and export the DATABASE_URL it prints (or put it in .env.test).\n",
  );
}

export default defineConfig({
  resolve: {
    alias: { "@": import.meta.dirname },
  },
  test: {
    include: ["test/**/*.test.ts"],
    // The API test files share one database and in-memory rate limiters.
    fileParallelism: false,
    env: {
      DASHBOARD_PASSWORD: "test-dashboard-password",
      PUBLIC_BASE_URL: "https://trappetarn.test",
      TRAPPETARN_QUIET_LOGS: "1",
    },
  },
});
