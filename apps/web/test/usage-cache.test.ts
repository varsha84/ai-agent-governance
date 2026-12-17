import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ count: 0, fail: false }));

vi.mock("@/lib/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/repository")>()),
  usageSummaries: vi.fn(async (ids: string[]) => {
    calls.count += 1;
    await new Promise((r) => setTimeout(r, 20));
    if (calls.fail) throw new Error("database busy");
    return new Map(ids.map((id) => [id, { tools: [], connectors: [], sessions: [] }]));
  }),
}));

const { cachedUsageSummaries } = await import("@/lib/read-model");

describe("company-wide usage summaries", () => {
  let n = 0;
  /** A fresh company of 60 agents per test, so cache entries don't leak between tests. */
  const company = () => Array.from({ length: 60 }, (_, i) => `t${n}-agent-${i}`);
  beforeEach(() => {
    n += 1;
    calls.count = 0;
    calls.fail = false;
  });

  it("requests arriving together share one run (a cold page load asks for several lists at once)", async () => {
    const ids = company();
    const results = await Promise.all([1, 2, 3].map(() => cachedUsageSummaries(ids)));
    expect(calls.count).toBe(1);
    expect(results[0].size).toBe(60);
    expect(results[1]).toBe(results[0]);
    await cachedUsageSummaries([...ids].reverse());
    expect(calls.count).toBe(1);
  });

  it("a failed run isn't cached: the next request tries again", async () => {
    const ids = company();
    calls.fail = true;
    await expect(cachedUsageSummaries(ids)).rejects.toThrow("database busy");
    calls.fail = false;
    expect((await cachedUsageSummaries(ids)).size).toBe(60);
    expect(calls.count).toBe(2);
  });

  it("small lists (one agent's page) are never cached", async () => {
    const ids = ["one-agent"];
    await cachedUsageSummaries(ids);
    await cachedUsageSummaries(ids);
    expect(calls.count).toBe(2);
  });
});
