import { describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { insertEvent, insertEvents, knownActions, usageSummaries } from "@/lib/repository";
import { SharedResult } from "@/lib/shared-result";
import { closeDbAfterAll, describeDb } from "./helpers";

closeDbAfterAll();

type Ev = Parameters<typeof insertEvent>[0];

function ev(agent_id: string, session_id: string, type: Ev["type"], extra: Partial<Ev> = {}): Ev {
  return {
    agent_id,
    session_id,
    type,
    tool_name: null,
    connector: null,
    tool_class: null,
    approval: null,
    reported_by: "harness",
    programs: [],
    ...extra,
  };
}

async function newAgent(name: string): Promise<string> {
  const [row] = await sql()`insert into agents (name, team_label, source)
    values (${name}, 'usage-summary-test', 'fixture') returning id`;
  return row!.id as string;
}

describeDb("usage summaries kept by the events trigger (ADR 0030)", () => {
  it("summarises tools, connectors, programs and sessions across separate inserts", async () => {
    const id = await newAgent("usage-summary-a");
    const t0 = new Date("2026-11-01T10:00:00Z");
    const later = new Date("2026-11-01T11:00:00Z");
    // Session s1 arrives over three statements: a batch, then single events, then its end.
    await insertEvents([
      { event: ev(id, "s1", "session_start"), at: later },
      {
        event: ev(id, "s1", "tool_run", {
          tool_name: "mcp__mail__send_email",
          connector: "mail",
          tool_class: "external_write",
          approval: "autonomous",
        }),
        at: later,
      },
    ]);
    await insertEvent(
      ev(id, "s1", "tool_run", {
        tool_name: "Bash",
        tool_class: "local_write",
        approval: "human",
        programs: ["git", "curl"],
      }),
      later,
    );
    // An earlier session_start for the same session wins.
    await insertEvent(ev(id, "s1", "session_start"), t0);
    await insertEvent(
      ev(id, "s1", "tool_run", {
        tool_name: "mcp__crm__read",
        connector: "crm",
        tool_class: "external_read",
        approval: "autonomous",
      }),
      later,
    );
    await insertEvent(ev(id, "s1", "session_end"), later);
    // s2 never started (no session_start): left out of the sessions, like the event scan did.
    await insertEvent(
      ev(id, "s2", "tool_run", {
        tool_name: "mcp__mail__send_email",
        connector: "mail",
        tool_class: "external_write",
        approval: "autonomous",
      }),
      later,
    );

    const usage = (await usageSummaries([id])).get(id)!;
    expect(usage.tools).toEqual(["Bash", "mcp__crm__read", "mcp__mail__send_email"]);
    expect(usage.connectors).toEqual(["crm", "mail"]);
    expect(usage.sessions).toEqual([
      { start: t0.toISOString(), finished: true, connectors: ["crm", "mail"] },
    ]);

    const actions = (await knownActions([id])).sort((a, b) => a.name.localeCompare(b.name));
    expect(actions.map((a) => a.name)).toEqual([
      "Bash",
      "Bash:curl",
      "Bash:git",
      "mcp__crm__read",
      "mcp__mail__send_email",
    ]);
    expect(actions.every((a) => a.agents === 1)).toBe(true);
  });

  it("gives the same answer as summarising the events directly", async () => {
    const a = await newAgent("usage-summary-b");
    const b = await newAgent("usage-summary-c");
    const at = new Date("2026-11-02T09:00:00Z");
    await insertEvents(
      [a, b].flatMap((agent, i) => [
        { event: ev(agent, `x${i}`, "session_start"), at },
        {
          event: ev(agent, `x${i}`, "tool_run", {
            tool_name: `mcp__srv${i}__op`,
            connector: `srv${i}`,
            tool_class: "external_read",
            approval: "autonomous",
          }),
          at,
        },
      ]),
    );
    const ids = [a, b];
    const fromEvents = await sql()`
      select agent_id, session_id,
        min(occurred_at) filter (where type = 'session_start') as start,
        bool_or(type = 'session_end') as finished,
        coalesce(array_agg(distinct connector) filter (where type = 'tool_run' and connector is not null), '{}') as connectors
      from events where agent_id = any(${ids}::uuid[])
      group by agent_id, session_id having bool_or(type = 'session_start')`;
    const summaries = await usageSummaries(ids);
    for (const r of fromEvents) {
      expect(summaries.get(r.agent_id as string)!.sessions).toEqual([
        {
          start: (r.start as Date).toISOString(),
          finished: r.finished,
          connectors: r.connectors,
        },
      ]);
    }
    const shared = await knownActions(ids);
    expect(shared.map((s) => s.agents)).toEqual([1, 1]);
  });

  it("does not let the app role write the summaries", async () => {
    const id = await newAgent("usage-summary-d");
    await expect(
      sql()`insert into agent_usage_actions (agent_id, kind, name) values (${id}, 'tool', 'x')`,
    ).rejects.toThrow(/permission denied/);
    await expect(sql()`delete from agent_usage_sessions`).rejects.toThrow(/permission denied/);
  });
});

describe("SharedResult", () => {
  it("shares one computation between concurrent callers", async () => {
    const cache = new SharedResult<number>(10_000);
    const get = (k: string, f: () => Promise<number>) => cache.get([k], f);
    let release!: (n: number) => void;
    const compute = vi.fn(() => new Promise<number>((resolve) => (release = resolve)));
    const first = get("k", compute);
    const second = get("k", compute);
    release(7);
    expect(await Promise.all([first, second])).toEqual([7, 7]);
    expect(compute).toHaveBeenCalledTimes(1);
    expect(await get("k", compute)).toBe(7);
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("forgets a failure, and a value after the time limit", async () => {
    vi.useFakeTimers();
    try {
      const cache = new SharedResult<number>(1_000);
      const get = (k: string, f: () => Promise<number>) => cache.get([k], f);
      await expect(get("k", () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
      expect(await get("k", async () => 1)).toBe(1);
      vi.advanceTimersByTime(1_001);
      expect(await get("k", async () => 2)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
